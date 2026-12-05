# Parquet fixtures — generated, small ones committed

Golden Parquet fixtures are produced by **`generate.sh`** using the DuckDB CLI
(ADR 0038). The SQL is fully deterministic — no unseeded randomness, no
current-time functions.

## Regenerate

```bash
bash fixtures/parquet/generate.sh          # duckdb on PATH
DUCKDB=/path/to/duckdb bash fixtures/parquet/generate.sh
```

This produces:

| File | Purpose |
| --- | --- |
| `customers.parquet` | typed CSV import incl. NULL income value |
| `nested.parquet` | nested structs/lists with nullable inner fields |
| `llm.parquet` | LLM chat/eval records (list-of-structs), incl. a conversation missing a system turn |
| `wide.parquet` | multi-row-group (10 x 100 rows), nulls, low-cardinality column |
| `r19-orders.parquet` | R-19 synthetic fact table (50,000 deterministic rows) with deliberately injected flaws |
| `r19-orders.jsonl` | flat JSONL sibling (first 200 orders) |
| `r19-dim.parquet` | 12-row dimension; the broken order's `customer_id` is deliberately absent |
| `r19-j2-dataset.csv` + `r19-j2-contract.yaml` | R-21/J2 study pair with one failing scalar rule |
| `r19-j3-a.csv` + `r19-j3-b.csv` | R-21/J3 comparison pair with confirmed key `order_id` |

plus `manifest.json` with SHA-256 checksums, the DuckDB version used, and the
policy. Tests (`packages/testing/src/fixtures.test.ts`) verify the manifest
**bidirectionally** — every manifest-listed file exists with a matching
checksum, and every generated Parquet file in the directory is listed — so
regeneration is always a deliberate, reviewed change that updates the
manifest in the same commit.

## R-19 demo/study set (synthetic only)

This is the authorised **generate, do not source** lane: no licence, provenance
or PII surface, and no app demo or built-in example ships from it. The generator
uses range-index arithmetic only (no `random()`, no current-time functions), so
two consecutive runs on the pinned DuckDB CLI produce byte-identical files and
the same manifest. `manifest.json.files` is the bidirectional Parquet set;
`manifest.json.sidecarFiles` carries the CSV, JSONL and contract checksums.
The Vitest fixture test verifies `files` bidirectionally and does **not** check
sidecars; run `node fixtures/parquet/check-sidecars.mjs` for those. CI also
regenerates the whole directory and requires zero `git diff` drift, which
catches a byte edit to any committed artefact.

Injected faults in `r19-orders.parquet`: three duplicate `order_id` values
(rows 6/7, 12/13 and 20/21), one `customer_id` absent from the dimension table,
one 2099 temporal outlier, `discount_pct` NULL on 90% of rows, three
non-numeric strings in `external_ref`, and one out-of-vocabulary `status`
sentinel. The 50,000-row table is a **bounded study set**
(about 0.6 MB), not the 1+ GB performance artefact in the demo scenario; large
performance inputs are still generated on demand and never committed.

`account_ref` is declared `UHUGEINT` in the generator, but DuckDB's Parquet
writer downcasts that column to `DOUBLE` (verified with `DESCRIBE` on the emitted
file). The JSONL and CSV siblings are intentionally small, flat and free of the
WASM reader dependency; they do not imply offline support for Parquet input.

J2 is dataset A plus a native contract with exactly one failing scalar rule
(`amount >= 0`, failing on row 2). J3 is a before/after pair with a nonempty
confirmed key and one changed, one removed and one added row. Both are ready
for the human RD-T07/R-21 session; no usability result is claimed here.

## Policy

- Small canonical fixtures are committed (they must stay small).
- Large performance fixtures (multi-GB, M1 benchmarks) are generated **on
  demand** and never committed.
- Never commit real or sensitive data — synthetic data only.
