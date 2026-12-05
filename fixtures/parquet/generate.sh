#!/usr/bin/env bash
# Generate golden Parquet fixtures deterministically (ADR 0038).
#
# Requirements: DuckDB CLI on PATH (or set DUCKDB=/path/to/duckdb).
#   https://duckdb.org/docs/installation/
#
# Policy: small canonical fixtures are committed together with manifest.json.
# Regeneration changes checksums; commit the updated manifest deliberately.

set -euo pipefail

DUCKDB="${DUCKDB:-duckdb}"
command -v "$DUCKDB" >/dev/null 2>&1 || {
  echo "error: DuckDB CLI not found (tried: $DUCKDB)" >&2
  echo "       install: https://duckdb.org/docs/installation/ or set DUCKDB=/path/to/duckdb" >&2
  exit 1
}

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$here"

# All SQL is deterministic: no unseeded random(), no current-time functions.
"$DUCKDB" <<'SQL'
-- 1. Typed CSV import with a NULL income value (null-handling conformance).
COPY (
  SELECT * FROM read_csv('../csv/customers.csv', header = true)
) TO 'customers.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);

-- 2. Nested structures: structs-in-structs, lists, nullable inner fields.
COPY (
  SELECT
    i AS id,
    {
      'name': 'n' || i,
      'geo': {'lat': 1.0 + (i % 90), 'lon': 2.0 + (i % 80)},
      'tags': CASE WHEN i % 3 = 0 THEN ['x'] WHEN i % 3 = 1 THEN ['x', 'x'] ELSE ['x', 'x', 'x'] END,
      'scores': {'q1': ((i % 10)::DOUBLE / 10), 'q2': NULL}
    } AS payload
  FROM range(50) t(i)
) TO 'nested.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);

-- 3. LLM chat/eval records with list-of-structs (deliberately includes a
--    conversation missing a system turn).
COPY (
  SELECT * FROM read_json_auto('../llm/chat-eval.jsonl')
) TO 'llm.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);

-- 4. Multi-row-group file: 1000 rows in 10 row groups of 100, with nulls and
--    a dictionary-friendly low-cardinality column.
COPY (
  SELECT
    i AS id,
    'row_' || i AS label,
    (i * 7) % 100 AS bucket,
    CASE WHEN i % 3 = 0 THEN NULL ELSE i * 1.5 END AS value_maybe_null
  FROM range(1000) t(i)
) TO 'wide.parquet' (FORMAT PARQUET, ROW_GROUP_SIZE 100, COMPRESSION ZSTD);

-- 5. Temporal column families (wf-01 display conformance). A declared temporal
--    type only survives a Parquet round-trip, so this fixture is the only way
--    to open DATE / TIMESTAMP / TIMESTAMP_NS / TIME through the real engine.
--    Rows (deliberately ordered least→most degenerate):
--      0 leap day + microseconds (DATE, TIMESTAMP µs, TIME µs)
--      1 pre-1970 sub-millisecond instant (`-0.001` ms at the epoch)
--      2 midnight / whole second (DATE), and a millisecond-exact
--        TIMESTAMP_NS value — the fraction WIDTH follows the value there,
--        so it renders `.123Z` while row 0's ns payload stays raw
--      3 the all-NULL row
COPY (
  SELECT * FROM (
    VALUES
      (DATE '2024-02-29', TIMESTAMP '2024-02-29 13:45:12.123456',
       TIMESTAMP_NS '2024-02-29 13:45:12.123456789', TIME '13:45:12.123456'),
      (DATE '1969-12-31', TIMESTAMP '1969-12-31 23:59:59.999999',
       TIMESTAMP_NS '1969-12-31 23:59:59.999999999', TIME '23:59:59.999999'),
      (DATE '1970-01-01', TIMESTAMP '2024-02-29 00:00:00',
       TIMESTAMP_NS '2024-02-29 13:45:12.123', TIME '00:00:00'),
      (NULL, NULL, NULL, NULL)
  ) AS t(d, ts, ts_ns, t)
) TO 'temporal.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);

-- 6. DuckDB ±infinity TIMESTAMP sentinels (R2 projection-boundary guard, D6).
--    The sentinels are the two int64 extremes; Arrow's `get()` throws on them
--    for Timestamp<SECOND>/<MILLISECOND>/<MICROSECOND> before any formatter
--    runs, so the grid needs the projection guard under test here. Rows
--    (deliberately ordered: finite controls around the sentinels):
--      0 finite µs timestamp (year 2400) + finite ns value near the ns int64
--        maximum — the negative controls that must never read as infinity
--      1 TIMESTAMP 'infinity' (µs sentinel) + TIMESTAMP_NS 'infinity' — the
--        ns sentinel must NOT throw and must stay raw (WF-01 ns rule)
--      2 TIMESTAMP '-infinity' (negative sentinel) + finite pre-1970 ns
--      3 finite µs with fraction + finite ns with fraction
COPY (
  SELECT * FROM (
    VALUES
      (TIMESTAMP '2400-01-01 00:00:00', TIMESTAMP_NS '2262-04-10 00:00:00.123456789', 'finite-late'),
      (TIMESTAMP 'infinity', TIMESTAMP_NS 'infinity', 'infinity'),
      (TIMESTAMP '-infinity', TIMESTAMP_NS '1969-12-31 23:59:59.999999999', '-infinity'),
      (TIMESTAMP '2024-02-29 13:45:12.123456', TIMESTAMP_NS '2024-02-29 13:45:12.123456789', 'finite-early')
  ) AS t(ts, ts_ns, label)
) TO 'temporal-infinity.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);

-- 7. Declared temporal children (R-5 / WF-O2 contract §7.2). This is the only
--    committed fixture whose nested container columns declare temporal types,
--    so it is the e2e driver for "a declared child type decodes" at every
--    nested position the app renders:
--      s      STRUCT(t TIMESTAMP, ns TIMESTAMP_NS, tm TIME, d DATE,
--                    dec DECIMAL(10,2))        — all four scalar families plus
--                    a decimal INSIDE a struct
--      l      the same struct type, as list-of-struct elements
--      m      MAP(VARCHAR, TIMESTAMP)           — the §3.2 map value rule
--      nulls  STRUCT(t TIMESTAMP, arr TIMESTAMP[]) — a NULL child and a NULL
--                    list element, so "absent type" and "NULL value" stay
--                    distinguishable
--    Rows (deliberately ordered least→most degenerate):
--      0 leap day + microseconds, every leaf populated
--      1 pre-1970 sub-millisecond instant, negative decimal
--      2 every child NULL (the container is present, its children are not)
--      3 every container NULL (a NULL cell, not an empty one)
--    NOT INCLUDED: a UNION column. Parquet has no union type — a DuckDB union
--    written to Parquet is delivered back as STRUCT(utinyint, <members>)
--    (verified with `DESCRIBE SELECT * FROM '...parquet'` on v1.5.5), so a
--    committed Parquet fixture cannot declare one.
--    RETRACTED 2026-11-29 (review): this note used to claim union ownership was
--    "exercised where the probe measured it" via a SQL result whose Arrow type is
--    `Union<…>`. That unit test builds a SYNTHETIC Arrow shape, so it pins the
--    crosswalk's shape only. No committed test renders an ENGINE-PRODUCED union,
--    so union coverage is an open residual — see the R-5 contract §7.5. Do not
--    describe union parity as covered until such a test exists.
COPY (
  SELECT * FROM (
    VALUES
      (
        {'t': TIMESTAMP '2024-02-29 13:45:12.123456',
         'ns': TIMESTAMP_NS '2024-02-29 13:45:12.123456789',
         'tm': TIME '13:45:12.123456',
         'd': DATE '2024-02-29',
         'dec': CAST(1.25 AS DECIMAL(10,2))},
        [{'t': TIMESTAMP '2024-02-29 13:45:12.123456',
          'ns': TIMESTAMP_NS '2024-02-29 13:45:12.123456789',
          'tm': TIME '13:45:12.123456',
          'd': DATE '2024-02-29',
          'dec': CAST(1.25 AS DECIMAL(10,2))}],
        MAP {'shifted': TIMESTAMP '2024-02-29 13:45:12.123456',
             'leap': TIMESTAMP '2024-02-29 00:00:00'},
        {'t': TIMESTAMP '2024-02-29 13:45:12.123456',
         'arr': [TIMESTAMP '2024-02-29 13:45:12.123456', NULL]}
      ),
      (
        {'t': TIMESTAMP '1969-12-31 23:59:59.999999',
         'ns': TIMESTAMP_NS '1969-12-31 23:59:59.999999999',
         'tm': TIME '23:59:59.999999',
         'd': DATE '1969-12-31',
         'dec': CAST(-12345.67 AS DECIMAL(10,2))},
        [{'t': TIMESTAMP '1969-12-31 23:59:59.999999',
          'ns': TIMESTAMP_NS '1969-12-31 23:59:59.999999999',
          'tm': TIME '23:59:59.999999',
          'd': DATE '1969-12-31',
          'dec': CAST(-12345.67 AS DECIMAL(10,2))}],
        MAP {'epoch': TIMESTAMP '1970-01-01 00:00:00'},
        {'t': TIMESTAMP '1969-12-31 23:59:59.999999',
         'arr': []}
      ),
      (
        {'t': NULL, 'ns': NULL, 'tm': NULL, 'd': NULL, 'dec': NULL},
        [{'t': NULL, 'ns': NULL, 'tm': NULL, 'd': NULL, 'dec': NULL}],
        MAP {},
        {'t': NULL, 'arr': [NULL]}
      ),
      (NULL, NULL, NULL, NULL)
  ) AS t(s, l, m, nulls)
) TO 'nested-temporal.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);

-- 8. R-19 deterministic synthetic demo/study set (successor queue §15.4).
--    No unseeded randomness and no wall-clock values: every flaw is a
--    deterministic expression of the range index. The committed fact table is
--    a bounded study set, NOT the 1+ GB performance artefact in the demo
--    scenario (that is generated on demand and never committed).
--    Injected flaws: order_id collisions at i=5/6, 11/12 and 19/20; a broken
--    customer_id at the last row; a 2099 temporal outlier one row earlier;
--    discount_pct NULL for 90% of rows; three non-numeric external_ref values;
--    one out-of-vocabulary status sentinel.
CREATE OR REPLACE TEMP VIEW r19_orders AS
SELECT
  CASE WHEN i IN (6, 12, 20) THEN i::BIGINT ELSE (i + 1)::BIGINT END AS order_id,
  CASE WHEN i = 49999 THEN 99999::BIGINT ELSE (1 + (i % 12))::BIGINT END AS customer_id,
  CASE WHEN i = 49998 THEN DATE '2099-12-31'
       ELSE DATE '2024-01-01' + (i % 366)::INTEGER END AS order_date,
  CAST((i % 9000) + 10 AS DECIMAL(12,2)) AS amount,
  CASE WHEN i = 404 THEN 'pending-review'
       ELSE ['paid','pending','shipped','cancelled'][(i % 4) + 1] END AS status,
  CASE WHEN i % 10 = 0 THEN CAST((i % 25) AS DECIMAL(5,2))
       ELSE NULL END AS discount_pct,
  CASE WHEN i = 101 THEN 'N/A' WHEN i = 202 THEN 'unknown'
       WHEN i = 303 THEN 'n/a' ELSE CAST(100000 + i AS VARCHAR) END AS external_ref,
  {'channel': ['web','api','partner'][(i % 3) + 1],
   'warehouse': 'wh-' || ((i % 4) + 1)} AS payload,
  CASE WHEN i % 3 = 0 THEN ['new']
       WHEN i % 3 = 1 THEN ['new','priority']
       ELSE ['new','priority','audit'] END AS tags,
  CAST(i + 1 AS UHUGEINT) * CAST(1000000000000 AS UHUGEINT) AS account_ref,
  TIMESTAMP '2024-01-01 00:00:00' + (i % 86400)::INTEGER * INTERVAL 1 SECOND AS event_ts
FROM range(50000) t(i);

COPY (SELECT * FROM r19_orders)
  TO 'r19-orders.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);

-- Flat JSONL sibling: first 200 rows, no reader/extension dependency.
COPY (SELECT * FROM r19_orders LIMIT 200)
  TO 'r19-orders.jsonl' (FORMAT JSON);

-- 12-row dimension; customer_id 99999 above deliberately has no match.
COPY (
  SELECT i AS customer_id, ['SG','US','DE'][(i % 3) + 1] AS region,
         ['gold','silver','bronze'][(i % 3) + 1] AS tier
  FROM range(1, 13) t(i)
) TO 'r19-dim.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);

-- J2 study pair: dataset A with ONE failing scalar rule (negative amount).
COPY (
  SELECT * FROM (VALUES
    (1, 1, CAST(10.00 AS DECIMAL(12,2)), 'paid'),
    (2, 2, CAST(-5.00 AS DECIMAL(12,2)), 'paid'),
    (3, 3, CAST(7.50 AS DECIMAL(12,2)), 'paid'),
    (4, 4, CAST(12.25 AS DECIMAL(12,2)), 'cancelled')
  ) AS t(order_id, customer_id, amount, status)
) TO 'r19-j2-dataset.csv' (HEADER, DELIMITER ',');

-- J3 study pair: confirmed key order_id; one changed and one added row.
COPY (
  SELECT * FROM (VALUES
    (1, 1, CAST(12.00 AS DECIMAL(12,2)), 'paid'),
    (2, 2, CAST(8.00 AS DECIMAL(12,2)), 'paid'),
    (3, 3, CAST(5.00 AS DECIMAL(12,2)), 'cancelled')
  ) AS t(order_id, customer_id, amount, status)
) TO 'r19-j3-a.csv' (HEADER, DELIMITER ',');
COPY (
  SELECT * FROM (VALUES
    (1, 1, CAST(12.50 AS DECIMAL(12,2)), 'paid'),
    (3, 3, CAST(5.00 AS DECIMAL(12,2)), 'cancelled'),
    (4, 4, CAST(9.00 AS DECIMAL(12,2)), 'paid')
  ) AS t(order_id, customer_id, amount, status)
) TO 'r19-j3-b.csv' (HEADER, DELIMITER ',');
SQL

DUCKDB_VERSION="$("$DUCKDB" --version)"

DUCKDB_VERSION="$DUCKDB_VERSION" node --input-type=module <<'JS'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const duckdbVersion = process.env.DUCKDB_VERSION.trim().split(/\s+/)[0]

// J2's contract is a literal, so regeneration is byte-identical. One scalar
// rule fails on r19-j2-dataset.csv row 2 (amount = -5.00).
const r19J2Contract = `format: v1
name: r19-j2-amount-nonnegative
version: 1
columns:
  - name: amount
    min: 0
`
writeFileSync('r19-j2-contract.yaml', r19J2Contract)

const descriptions = {
  'customers.parquet': 'Typed CSV import incl. NULL income value',
  'nested.parquet': 'Nested structs/lists with nullable inner fields (50 rows)',
  'llm.parquet': 'LLM chat/eval records, list-of-structs, incl. missing system turn',
  'wide.parquet': 'Multi-row-group (10 x 100), nulls, low-cardinality bucket column',
  'temporal.parquet':
    'Temporal families: DATE, TIMESTAMP (microseconds), TIMESTAMP_NS (lossy delivery), TIME; NULL/pre-1970/leap-day rows (4 rows)',
  'temporal-infinity.parquet':
    'DuckDB ±infinity TIMESTAMP sentinels (the int64 extremes) with finite µs negative controls and a TIMESTAMP_NS raw-class column incl. ns infinity (4 rows)',
  'nested-temporal.parquet':
    'Declared temporal children: STRUCT(t TIMESTAMP, ns TIMESTAMP_NS, tm TIME, d DATE, dec DECIMAL(10,2)), its list-of-struct form, MAP(VARCHAR, TIMESTAMP), and a NULL-child/NULL-container struct (4 rows)',
  'r19-orders.parquet':
    'R-19 synthetic fact table: 50,000 deterministic rows; DATE/DECIMAL/STRUCT/LIST/TIMESTAMP/UHUGEINT (Parquet downcasts UHUGEINT to DOUBLE), with three duplicate keys, a broken dimension key, a temporal outlier, a 90%-NULL column, three non-numeric reference strings and one out-of-vocabulary status',
  'r19-dim.parquet':
    'R-19 12-row dimension (customer_id, region, tier); customer_id 99999 is deliberately absent',
}

// The bidirectional fixture test compares `files` against every *.parquet on
// disk, so non-Parquet sidecars get their own checksum array in the SAME
// manifest rather than being smuggled into `files`.
const sidecarDescriptions = {
  'r19-orders.jsonl':
    'R-19 flat JSONL sibling: the first 200 r19-orders rows, generated without a reader dependency',
  'r19-j2-dataset.csv':
    'R-21/J2 study dataset A: four rows, one failing scalar rule (negative amount on row 2)',
  'r19-j2-contract.yaml':
    'R-21/J2 native contract: one scalar rule, amount >= 0, failing only on dataset row 2',
  'r19-j3-a.csv':
    'R-21/J3 comparison side A: three rows with confirmed key order_id',
  'r19-j3-b.csv':
    'R-21/J3 comparison side B: one changed row, one removed row and one added row against side A',
}

const checksumEntries = (entries) =>
  Object.entries(entries)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, description]) => ({
      name,
      sha256: createHash('sha256').update(readFileSync(name)).digest('hex'),
      description,
    }))
const files = checksumEntries(descriptions)
const sidecarFiles = checksumEntries(sidecarDescriptions)

const manifest = {
  generator: 'fixtures/parquet/generate.sh (ADR 0038)',
  duckdb_version: duckdbVersion,
  policy: 'Small canonical fixtures are committed. Large performance fixtures are generated on demand and never committed. Regeneration changes checksums by design; commit the updated manifest deliberately.',
  files,
  sidecarFiles,
}
writeFileSync('manifest.json', JSON.stringify(manifest, null, 2) + '\n')
console.log(
  'manifest.json written for',
  files.length,
  'parquet fixtures and',
  sidecarFiles.length,
  'sidecars',
)
JS

echo "done: $(ls *.parquet | wc -l) parquet fixtures + manifest.json"
