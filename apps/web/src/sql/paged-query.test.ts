// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  SQL_PAGE_SIZE,
  composePageQuery,
  resultColumnNames,
  resultColumnTypes,
  resultDisplayType,
  stripTrailingStatementTerminator,
  summarizePage,
  unionMemberType,
} from './paged-query'
import type {
  ArrowFieldLike,
  ArrowTypeLike,
  PageSummary,
  QueryBatchLike,
  SqlPageSpec,
} from './paged-query'
import { formatCell } from '../grid/format'
import { parseDuckDbType } from '../schema/parseType'
import type { DuckDbType } from '../schema/parseType'

describe('stripTrailingStatementTerminator', () => {
  const rows: readonly (readonly [input: string, expected: string])[] = [
    // Statements without a trailing terminator are left alone.
    ['SELECT 1', 'SELECT 1'],
    ['', ''],
    // Only the trailing run of semicolons/whitespace is stripped.
    ['SELECT 1;', 'SELECT 1'],
    ['SELECT 1 ;  \n\t', 'SELECT 1'],
    ['SELECT 1;\n;\t', 'SELECT 1'],
    // Only trailing characters are touched, so a `;` inside a literal survives.
    ["SELECT ';'", "SELECT ';'"], // ends with the quote
    ["SELECT ';' ;", "SELECT ';'"], // real terminator
    // Whitespace-only input reduces to the empty string.
    ['  \n\t; ', ''],
  ]

  it.each(rows)(
    'strips only the trailing run of whitespace and semicolons: %s',
    (input, expected) => {
      expect(stripTrailingStatementTerminator(input)).toBe(expected)
    },
  )
})

describe('composePageQuery — web-side LIMIT/OFFSET wrap (the engine has no wire-level paging)', () => {
  const wrapRows: readonly {
    readonly name: string
    readonly userSql: string
    readonly page: SqlPageSpec
    readonly sql: string
  }[] = [
    {
      name: 'wraps the statement in the composer-owned outer LIMIT/OFFSET',
      userSql: 'SELECT 1',
      page: { limit: 50, offset: 0 },
      sql: 'SELECT * FROM (SELECT 1) AS _assay_page LIMIT 50 OFFSET 0',
    },
    {
      name: 'carries the offset math into the wrap',
      userSql: 'SELECT * FROM "t1"',
      page: { limit: 50, offset: 150 },
      sql: 'SELECT * FROM (SELECT * FROM "t1") AS _assay_page LIMIT 50 OFFSET 150',
    },
    {
      name: 'strips the trailing terminator before wrapping',
      userSql: 'SELECT 1;\n',
      page: { limit: 50, offset: 0 },
      sql: 'SELECT * FROM (SELECT 1) AS _assay_page LIMIT 50 OFFSET 0',
    },
  ]

  it.each(wrapRows)('$name', ({ userSql, page, sql }) => {
    expect(composePageQuery(userSql, page)).toEqual({ ok: true, sql })
  })

  it('composes multi-statement strings mechanically — the engine rejects them at run time', () => {
    // Documented limitation, not a composer error: DuckDB rejects the wrap
    // readably; the pane surfaces that error like any other engine error.
    const composed = composePageQuery('SELECT 1; SELECT 2', { limit: 50, offset: 0 })
    expect(composed.ok).toBe(true)
    if (composed.ok) expect(composed.sql).toContain('(SELECT 1; SELECT 2)')
  })

  it('rejects empty and whitespace-only input with a reason', () => {
    expect(composePageQuery('', { limit: 50, offset: 0 })).toEqual({
      ok: false,
      reason: 'Enter a SQL query to run.',
    })
    expect(composePageQuery('  ;\n ', { limit: 50, offset: 0 }).ok).toBe(false)
  })

  const malformedRows: readonly {
    readonly name: string
    readonly page: SqlPageSpec
    readonly reason: string
  }[] = [
    {
      name: 'limit 0',
      page: { limit: 0, offset: 0 },
      reason: 'page size must be a positive integer (got 0)',
    },
    {
      name: 'limit -1',
      page: { limit: -1, offset: 0 },
      reason: 'page size must be a positive integer (got -1)',
    },
    {
      name: 'limit 1.5',
      page: { limit: 1.5, offset: 0 },
      reason: 'page size must be a positive integer (got 1.5)',
    },
    {
      name: 'offset -1',
      page: { limit: 50, offset: -1 },
      reason: 'page offset must be a non-negative integer (got -1)',
    },
    {
      name: 'offset NaN',
      page: { limit: 50, offset: Number.NaN },
      reason: 'page offset must be a non-negative integer (got NaN)',
    },
  ]

  it.each(malformedRows)(
    'rejects a malformed page spec ($name) with the exact reason the pane shows',
    ({ page, reason }) => {
      // Defensive: specs are composer-owned, but the pane renders the reason
      // verbatim, so the exact wording is part of the contract.
      expect(composePageQuery('SELECT 1', page)).toEqual({ ok: false, reason })
    },
  )
})

describe('summarizePage — paging math', () => {
  const rows: readonly {
    readonly offset: number
    readonly pageSize: number
    readonly rowsInPage: number
    readonly expected: PageSummary
  }[] = [
    {
      offset: 0,
      pageSize: 50,
      rowsInPage: 50,
      expected: { hasPrev: false, isEmpty: false, isFinalPage: false, label: 'rows 1–50' },
    },
    {
      offset: 50,
      pageSize: 50,
      rowsInPage: 50,
      expected: { hasPrev: true, isEmpty: false, isFinalPage: false, label: 'rows 51–100' },
    },
    {
      // Fewer rows than the page size marks the final page (exhausted result set).
      offset: 50,
      pageSize: 50,
      rowsInPage: 10,
      expected: { hasPrev: true, isEmpty: false, isFinalPage: true, label: 'rows 51–60' },
    },
    {
      // An empty page (e.g. one step past a page-aligned end) is the final page.
      offset: 1000,
      pageSize: 50,
      rowsInPage: 0,
      expected: { hasPrev: true, isEmpty: true, isFinalPage: true, label: 'no rows' },
    },
    {
      // A non-50 page size: "full page" must mean full for THIS page size, and
      // "has previous" must be `offset > 0`, not a page-size comparison.
      offset: 10,
      pageSize: 25,
      rowsInPage: 25,
      expected: { hasPrev: true, isEmpty: false, isFinalPage: false, label: 'rows 11–35' },
    },
    {
      // A short page at a nonzero offset that is smaller than the page size.
      offset: 25,
      pageSize: 25,
      rowsInPage: 3,
      expected: { hasPrev: true, isEmpty: false, isFinalPage: true, label: 'rows 26–28' },
    },
  ]

  it.each(rows)(
    'summarizePage($offset, $pageSize, $rowsInPage) → $expected.label',
    ({ offset, pageSize, rowsInPage, expected }) => {
      expect(summarizePage(offset, pageSize, rowsInPage)).toEqual(expected)
    },
  )
})

describe('resultColumnNames — positional, total header names from the Arrow schema', () => {
  function fakeBatch(numCols: number, fieldNames: readonly string[]): QueryBatchLike {
    return {
      numRows: 0,
      numCols,
      schema: { fields: fieldNames.map((name) => ({ name })) },
      getChildAt: () => null,
    }
  }

  const rows: readonly {
    readonly numCols: number
    readonly fields: readonly string[]
    readonly expected: readonly string[]
  }[] = [
    { numCols: 2, fields: ['id', 'label'], expected: ['id', 'label'] },
    // Empty and missing field names fall back to positional names (never throws).
    { numCols: 3, fields: ['id', ''], expected: ['id', 'column_2', 'column_3'] },
    { numCols: 1, fields: [], expected: ['column_1'] },
  ]

  it.each(rows)(
    'names $numCols column(s) from the schema fields $fields',
    ({ numCols, fields, expected }) => {
      expect(resultColumnNames(fakeBatch(numCols, fields))).toEqual(expected)
    },
  )
})

describe('SQL_PAGE_SIZE', () => {
  it('fits inside one transported Arrow record batch (DuckDB streams ~2048-row batches)', () => {
    expect(SQL_PAGE_SIZE).toBeLessThanOrEqual(2048)
    expect(SQL_PAGE_SIZE).toBeGreaterThan(0)
  })
})

// ---- R-5 (WF-O2) §5: the typed sibling of `resultColumnNames` -------------
//
// The Arrow **field type** is the only authority (contract §5.4): never the
// base table, never a re-query, never the payload's bytes. The measured
// crosswalk (probe record §5) is exercised below field-by-field, plus the
// probe's decisive shapes: an alias over a computed expression, an unnamed
// function result, and the pane's own paged-wrap output are indistinguishable
// from a base column at the schema level.

function batchOf(fields: readonly ArrowFieldLike[], numCols = fields.length): QueryBatchLike {
  return {
    numRows: 0,
    numCols,
    schema: { fields },
    getChildAt: () => null,
  }
}

/** `Timestamp<unit>` / `Date32` / … as the real Arrow field type exposes it. */
const arrow = {
  date: (): ArrowTypeLike => ({ typeId: 8 }),
  time: (unit = 2): ArrowTypeLike => ({ typeId: 9, unit }),
  timestamp: (unit = 2, timezone?: string): ArrowTypeLike => ({
    typeId: 10,
    unit,
    ...(timezone === undefined ? {} : { timezone }),
  }),
  decimal: (precision: number, scale: number): ArrowTypeLike => ({
    typeId: 7,
    precision,
    scale,
  }),
  fixedSizeBinary: (stride: number): ArrowTypeLike => ({ typeId: 15, stride }),
  fixedSizeList: (element: ArrowTypeLike): ArrowTypeLike => ({
    typeId: 16,
    children: [{ name: 'item', type: element }],
  }),
  struct: (children: readonly ArrowFieldLike[]): ArrowTypeLike => ({ typeId: 13, children }),
  list: (element: ArrowTypeLike): ArrowTypeLike => ({
    typeId: 12,
    children: [{ name: 'item', type: element }],
  }),
  map: (key: ArrowTypeLike, value: ArrowTypeLike): ArrowTypeLike => ({
    typeId: 17,
    children: [
      {
        name: 'entries',
        type: {
          typeId: 13,
          children: [
            { name: 'key', type: key },
            { name: 'value', type: value },
          ],
        },
      },
    ],
  }),
  union: (members: readonly ArrowFieldLike[]): ArrowTypeLike => ({ typeId: 14, children: members }),
  utf8: (): ArrowTypeLike => ({ typeId: 5 }),
}

describe('resultColumnTypes — measured Arrow→DuckDB crosswalk (R-5)', () => {
  const rows: readonly {
    readonly name: string
    readonly type: ArrowTypeLike
    readonly expected: DuckDbType | null
  }[] = [
    { name: 'date → DATE', type: arrow.date(), expected: parseDuckDbType('DATE') },
    {
      name: 'timestamp(µs) → TIMESTAMP',
      type: arrow.timestamp(2),
      expected: parseDuckDbType('TIMESTAMP'),
    },
    {
      name: 'timestamp(s) → TIMESTAMP_S',
      type: arrow.timestamp(0),
      expected: parseDuckDbType('TIMESTAMP_S'),
    },
    {
      name: 'timestamp(ms) → TIMESTAMP_MS',
      type: arrow.timestamp(1),
      expected: parseDuckDbType('TIMESTAMP_MS'),
    },
    {
      name: 'timestamp(ns) → TIMESTAMP_NS',
      type: arrow.timestamp(3),
      expected: parseDuckDbType('TIMESTAMP_NS'),
    },
    {
      name: 'timestamp(µs, UTC) → TIMESTAMP WITH TIME ZONE',
      type: arrow.timestamp(2, 'UTC'),
      expected: parseDuckDbType('TIMESTAMP WITH TIME ZONE'),
    },
    {
      // An empty Arrow `timezone` means "no timezone" (not "zoned at UTC"):
      // dropping the `!== ''` half of `timestampLabel`'s check would label an
      // unzoned timestamp WITH TIME ZONE and render a bogus UTC instant.
      name: "timestamp(µs, timezone '') → TIMESTAMP (empty timezone is unzoned)",
      type: arrow.timestamp(2, ''),
      expected: parseDuckDbType('TIMESTAMP'),
    },
    { name: 'time(µs) → TIME', type: arrow.time(2), expected: parseDuckDbType('TIME') },
    {
      name: 'decimal(10,2) → DECIMAL(10,2)',
      type: arrow.decimal(10, 2),
      expected: parseDuckDbType('DECIMAL(10,2)'),
    },
    {
      // HUGEINT arrives as Decimal[38e0].
      name: 'decimal(38,0) → DECIMAL(38,0) (HUGEINT)',
      type: arrow.decimal(38, 0),
      expected: parseDuckDbType('DECIMAL(38,0)'),
    },
    {
      // Not a shape DuckDB can produce: emitting `DECIMAL(10.5,2)` would hand
      // the parser a fabricated precision rendered as if measured.
      name: 'decimal(10.5,2) → null (fractional precision is not a DuckDB type)',
      type: arrow.decimal(10.5, 2),
      expected: null,
    },
    {
      // Same guard, the zero end: DuckDB's precision floor is 1.
      name: 'decimal(0,0) → null (precision below DuckDB’s bound)',
      type: arrow.decimal(0, 0),
      expected: null,
    },
    {
      // FixedSizeList is `listLabel`'s other arm: the label is the element's.
      name: 'fixedSizeList(timestamp(µs)) → TIMESTAMP[]',
      type: arrow.fixedSizeList(arrow.timestamp(2)),
      expected: parseDuckDbType('TIMESTAMP[]'),
    },
    {
      // UHUGEINT arrives as FixedSizeBinary(16).
      name: 'fixedSizeBinary(16) → UHUGEINT',
      type: arrow.fixedSizeBinary(16),
      expected: parseDuckDbType('UHUGEINT'),
    },
    {
      // A different fixed size is not UHUGEINT: unmapped, so raw.
      name: 'fixedSizeBinary(8) → null (not UHUGEINT)',
      type: arrow.fixedSizeBinary(8),
      expected: null,
    },
    {
      // The probe measured µs UTC only, and `timestamp(µs, UTC)` above is that
      // row: a zoned timestamp in any other unit is unmapped rather than
      // guessed (review finding 2026-11-29), because the scalar renderer would
      // otherwise show a plausible but wrong instant.
      name: 'timestamp(s, UTC) → null (zoned but never measured ⇒ unmapped rather than guessed)',
      type: arrow.timestamp(0, 'UTC'),
      expected: null,
    },
    {
      name: 'timestamp(ns, UTC) → null (zoned but never measured ⇒ unmapped rather than guessed)',
      type: arrow.timestamp(3, 'UTC'),
      expected: null,
    },
  ]

  it.each(rows)(
    'Arrow type → DuckDB label, or null when the shape was never measured: $name',
    ({ type, expected }) => {
      expect(resultColumnTypes(batchOf([{ name: 'c', type }]))[0]).toEqual(expected)
    },
  )

  it('stops recursing past MAX_ARROW_TYPE_DEPTH instead of overflowing', () => {
    // The mapping is TOTAL: `duckDbLabelForArrowType` gives up beyond
    // MAX_ARROW_TYPE_DEPTH (8) rather than unwinding an arbitrarily deep type
    // tree. Built by folding `list` so the 12 levels are not hand-written;
    // deleting the `depth > MAX_ARROW_TYPE_DEPTH` disjunct makes this label
    // come back as a 12-deep `TIMESTAMP[]…[]` instead of null.
    const tooDeep = Array.from({ length: 12 }).reduce<ArrowTypeLike>(
      (element) => arrow.list(element),
      arrow.timestamp(2),
    )
    expect(resultColumnTypes(batchOf([{ name: 'deep', type: tooDeep }]))).toEqual([null])
  })

  it('never invents a MAP key type: an unmapped key makes the whole map raw', () => {
    // Review finding 2026-11-29: `?? 'VARCHAR'` used to fabricate a key label for
    // a map whose key type is unmapped, contradicting §5.4. A guessed label can
    // render a WRONG value; no label renders raw, which is the safe direction.
    const batch = batchOf([
      {
        name: 'guessed_key',
        // FixedSizeBinary(8) is not a mapped label (§5.3), so the KEY is unmapped.
        type: arrow.map(arrow.fixedSizeBinary(8), arrow.timestamp(2)),
      },
      {
        name: 'known_key',
        // A mapped key type: temporal keys are the only ones with a label here.
        type: arrow.map(arrow.date(), arrow.timestamp(2)),
      },
    ])
    const [guessed, known] = resultColumnTypes(batch)
    expect(guessed, 'an unmapped key must not be invented').toBeNull()
    expect(known).not.toBeNull()
  })

  it('refuses a decimal label outside DuckDB bounds instead of emitting it', () => {
    const batch = batchOf([
      { name: 'ok', type: arrow.decimal(10, 2) },
      { name: 'scale_gt_precision', type: arrow.decimal(4, 9) },
      { name: 'negative_scale', type: arrow.decimal(10, -1) },
      { name: 'too_wide', type: arrow.decimal(39, 2) },
    ])
    const [ok, badScale, negative, tooWide] = resultColumnTypes(batch)
    expect(ok).not.toBeNull()
    expect(badScale).toBeNull()
    expect(negative).toBeNull()
    expect(tooWide).toBeNull()
  })

  it('maps nested struct/list/map/union child types recursively', () => {
    const batch = batchOf([
      {
        name: 's',
        type: arrow.struct([
          { name: 'inner', type: arrow.timestamp(2) },
          { name: 'lit', type: arrow.date() },
        ]),
      },
      { name: 'l', type: arrow.list(arrow.timestamp(2)) },
      // Utf8 is unmapped by design (§5.3: Int64/Float64/Utf8/Bool are raw), so a
      // map keyed by it has NO label: the whole map falls back to raw. Until
      // 2026-11-29 this expectation read `MAP(VARCHAR, TIMESTAMP)` — produced by
      // the `?? 'VARCHAR'` fallback the review flagged, i.e. this test pinned the
      // invented key type rather than catching it.
      { name: 'm', type: arrow.map(arrow.utf8(), arrow.timestamp(2)) },
      { name: 'u', type: arrow.union([{ name: 'a', type: arrow.date() }]) },
      {
        name: 'los',
        type: arrow.list(arrow.struct([{ name: 'at', type: arrow.timestamp(2) }])),
      },
    ])
    expect(resultColumnTypes(batch)).toEqual([
      parseDuckDbType('STRUCT("inner" TIMESTAMP, "lit" DATE)'),
      parseDuckDbType('TIMESTAMP[]'),
      null,
      parseDuckDbType('UNION("a" DATE)'),
      parseDuckDbType('STRUCT("at" TIMESTAMP)[]'),
    ])
  })

  it('returns null for every unmapped Arrow type (raw, exactly as today)', () => {
    const batch = batchOf([
      { name: 'interval', type: { typeId: 11 } },
      { name: 'blob', type: { typeId: 4 } },
      { name: 'text', type: arrow.utf8() }, // also UUID's Arrow shape
      { name: 'big', type: { typeId: 2 } },
      { name: 'flag', type: { typeId: 6 } },
      { name: 'none' },
      { name: 'explicitNull', type: null },
      // Typed, but its unit was never measured: unmapped rather than guessed.
      { name: 'timeMs', type: arrow.time(1) },
      { name: 'tsUnknownUnit', type: { typeId: 10 } },
      { name: 'decimalNoParams', type: { typeId: 7 } },
    ])
    expect(resultColumnTypes(batch)).toEqual(new Array(10).fill(null))
  })

  it('omits an unmapped child from a container label instead of inventing one', () => {
    const batch = batchOf([
      {
        name: 'mixed',
        type: arrow.struct([
          { name: 't', type: arrow.timestamp(2) },
          { name: 'interval', type: { typeId: 11 } },
        ]),
      },
      // A container whose only child is unmapped is itself unlabelled.
      { name: 'onlyInterval', type: arrow.list({ typeId: 11 }) },
      { name: 'emptyStruct', type: arrow.struct([]) },
    ])
    const types = resultColumnTypes(batch)
    expect(types[0]).toEqual(parseDuckDbType('STRUCT("t" TIMESTAMP)'))
    expect(types[1]).toBeNull()
    expect(types[2]).toBeNull()
  })

  it('quotes hostile field names so the label parses back to the delivered key', () => {
    const batch = batchOf([
      {
        name: 's',
        type: arrow.struct([{ name: 'weird "quoted" key', type: arrow.timestamp(2) }]),
      },
    ])
    const [parsed] = resultColumnTypes(batch)
    expect(parsed?.kind).toBe('struct')
    if (parsed?.kind === 'struct') expect(parsed.fields[0]?.name).toBe('weird "quoted" key')
  })

  it('is total: missing fields, short schemas and hostile accessors are null, never throws', () => {
    // numCols larger than the delivered field list.
    expect(resultColumnTypes(batchOf([{ name: 'a', type: arrow.date() }], 3))).toEqual([
      parseDuckDbType('DATE'),
      null,
      null,
    ])
    // A field whose `type` getter throws (a hostile fake, not a real Table).
    const hostileField = {
      name: 'hostile',
      get type(): ArrowTypeLike {
        throw new Error('hostile getter')
      },
    }
    expect(resultColumnTypes(batchOf([hostileField]))).toEqual([null])
    // A type node whose `children` getter throws is equally "no declared type".
    const hostileType = {
      typeId: 13,
      get children(): readonly ArrowFieldLike[] {
        throw new Error('hostile children')
      },
    }
    expect(resultColumnTypes(batchOf([{ name: 's', type: hostileType }]))).toEqual([null])
  })

  it('the field type decides, never the column name', () => {
    // Probe record §3: a computed expression, an alias and an unnamed function
    // result are indistinguishable at the schema level, so the field type alone
    // drives the render — no name/positional guessing.
    expect(
      resultColumnTypes(
        batchOf([
          { name: 't', type: arrow.timestamp(2) },
          { name: 'renamed', type: arrow.timestamp(2) },
          { name: 'shifted', type: arrow.timestamp(2) },
          { name: "date_trunc('day', t)", type: arrow.date() },
          // The negative: a name that LOOKS temporal never supplies a type —
          // dropping the declared type is the only effect a name can have.
          { name: 'created_at', type: arrow.utf8() },
        ]),
      ),
    ).toEqual([
      parseDuckDbType('TIMESTAMP'),
      parseDuckDbType('TIMESTAMP'),
      parseDuckDbType('TIMESTAMP'),
      parseDuckDbType('DATE'),
      null,
    ])
    // The honest limits: a TIMESTAMP_NS field is labelled (so its precision is
    // never claimed) and an untyped field has no declared type — and the pair
    // (declared type from `resultColumnTypes` → raw render) holds for both.
    const types = resultColumnTypes(
      batchOf([
        { name: 'ns', type: arrow.timestamp(3) },
        { name: 'unmapped', type: arrow.utf8() },
      ]),
    )
    expect(types[0]).toEqual(parseDuckDbType('TIMESTAMP_NS'))
    expect(types[1]).toBeNull()
    expect(formatCell(1709214312123.4568, undefined, types[0] ?? null)).toBe('1709214312123.4568')
    expect(formatCell(1709214312123.4568, undefined, types[1] ?? null)).toBe('1709214312123.4568')
  })
})

// ---- R-5 (WF-O2) §7.5: union member-type ownership -------------------------
//
// SYNTHETIC, on purpose and in the title of every case below. No committed
// fixture can carry a union: Parquet has no union type, and the CLI v1.5.5
// flattens `UNION(a DATE, b TIMESTAMP)` to
// `STRUCT(utinyint, date, timestamp)` on the round trip (`fixtures/parquet/
// generate.sh` records that). So these cases build the Arrow union shape the
// engine delivers — `Union<…>`, arrowTypeId 14, children carrying the member
// types (probe record §5, case 12) — and prove that the DECLARED member type
// owns the value's render. They prove NOTHING about an engine-produced union
// payload, which remains the open residual in contract §7.5.
//
// The measured engine shape: `UNION(a DATE, b TIMESTAMP)` carrying a value in
// member `a` arrives declared as `UNION(a DATE)` with the member's bare
// payload (a number) — i.e. the engine NARROWS the union to its live member.
// That narrowing is the only evidence a union value can be decoded from, so a
// two-plus-member union stays raw: picking a member from the payload's shape
// would be the guess §3.3/§5.4 forbid.

/** One synthetic single-member union row: its member, payload and scalar rule. */
interface UnionMemberRow {
  readonly name: string
  readonly member: ArrowFieldLike
  readonly value: unknown
  /** The scalar DuckDB type the member must render by — the parity target. */
  readonly scalar: string
  /** The union label the declared member produces (resolved for DISPLAY only). */
  readonly unionLabel: string
  /** A verbatim render this row pins, where the decode itself is the point. */
  readonly rendersAs?: string
  /** Text the nested preview must contain (a decoded leaf, quoted — §4.5 framing). */
  readonly renderContains?: string
  /** The scalar rule leaves this payload raw — its precision is never claimed. */
  readonly raw?: true
}

describe('union member types — SYNTHETIC Arrow union shapes (R-5 §7.5)', () => {
  /** The member + display type of a one-field synthetic Arrow union result. */
  function syntheticUnion(members: readonly ArrowFieldLike[]): {
    union: DuckDbType | null
    display: DuckDbType | null
  } {
    const [union] = resultColumnTypes(batchOf([{ name: 'u', type: arrow.union(members) }]))
    return { union: union ?? null, display: resultDisplayType(union ?? null) }
  }

  const unscaledDecimal = new Uint8Array(16)
  unscaledDecimal[0] = 125 // 125 unscaled ⇒ 1.25

  const memberRows: readonly UnionMemberRow[] = [
    {
      // The measured engine shape: a DATE member narrowed to `UNION("a" DATE)`.
      name: 'DATE',
      member: { name: 'a', type: arrow.date() },
      value: 1709164800000, // the DATE payload the probe measured
      scalar: 'DATE',
      unionLabel: 'UNION("a" DATE)',
      rendersAs: '2024-02-29',
    },
    {
      name: 'TIMESTAMP at the delivered µs',
      member: { name: 'ts', type: arrow.timestamp(2) },
      value: 1709214312123.456,
      scalar: 'TIMESTAMP',
      unionLabel: 'UNION("ts" TIMESTAMP)',
    },
    {
      name: 'TIMESTAMP_S',
      member: { name: 'ts_s', type: arrow.timestamp(0) },
      value: 1709214312000,
      scalar: 'TIMESTAMP_S',
      unionLabel: 'UNION("ts_s" TIMESTAMP_S)',
    },
    {
      name: 'TIMESTAMP_MS',
      member: { name: 'ts_ms', type: arrow.timestamp(1) },
      value: 1709214312123,
      scalar: 'TIMESTAMP_MS',
      unionLabel: 'UNION("ts_ms" TIMESTAMP_MS)',
    },
    {
      name: 'TIMESTAMP WITH TIME ZONE',
      member: { name: 'tz', type: arrow.timestamp(2, 'UTC') },
      value: 1709214312123.456,
      scalar: 'TIMESTAMP WITH TIME ZONE',
      unionLabel: 'UNION("tz" TIMESTAMP WITH TIME ZONE)',
    },
    {
      name: 'TIME',
      member: { name: 'tm', type: arrow.time() },
      value: 49512123456n,
      scalar: 'TIME',
      unionLabel: 'UNION("tm" TIME)',
    },
    {
      // DECIMAL(10,2) arrives as a 16-byte little-endian unscaled payload.
      name: 'DECIMAL(10,2)',
      member: { name: 'dec', type: arrow.decimal(10, 2) },
      value: unscaledDecimal,
      scalar: 'DECIMAL(10,2)',
      unionLabel: 'UNION("dec" DECIMAL(10,2))',
      rendersAs: '1.25',
    },
    {
      // A STRUCT member keeps the member type as the column type, so its own
      // child types decode inside the nested preview (§3.1 child ownership).
      name: 'STRUCT("at" TIMESTAMP)',
      member: { name: 's', type: arrow.struct([{ name: 'at', type: arrow.timestamp(2) }]) },
      value: { at: 1709214312123.456 },
      scalar: 'STRUCT("at" TIMESTAMP)',
      unionLabel: 'UNION("s" STRUCT("at" TIMESTAMP))',
      // The preview quotes a decoded string leaf (§4.5 framing).
      renderContains: '"2024-02-29T13:45:12.123456Z"',
    },
    {
      // A TIMESTAMP_NS member keeps the raw payload: its precision is never
      // claimed by the union path either.
      name: 'TIMESTAMP_NS (raw)',
      member: { name: 'ns', type: arrow.timestamp(3) },
      value: 1709214312123.4568,
      scalar: 'TIMESTAMP_NS',
      unionLabel: 'UNION("ns" TIMESTAMP_NS)',
      raw: true,
    },
  ]

  it.each(memberRows)(
    'synthetic: a single-member union decodes by its declared member type, exactly like a scalar cell: $name',
    (row) => {
      const { union, display } = syntheticUnion([row.member])
      const scalarType = parseDuckDbType(row.scalar)
      const expected = formatCell(row.value, undefined, scalarType)
      // The label stays the truthful union label — the member is resolved for
      // DISPLAY only, so the union fact is never lost (§5.4's no-invention rule).
      expect(union).toEqual(parseDuckDbType(row.unionLabel))
      expect(unionMemberType(union)).toEqual(scalarType)
      expect(display).toEqual(scalarType)
      const rendered = formatCell(row.value, undefined, display)
      // Parity is with the scalar rule, not a second implementation.
      expect(rendered).toBe(expected)
      if (row.raw === true) expect(expected).toBe(String(row.value))
      else
        expect(expected, `${row.scalar} must render its display text`).not.toBe(String(row.value))
      if (row.rendersAs !== undefined) expect(rendered).toBe(row.rendersAs)
      if (row.renderContains !== undefined) expect(rendered).toContain(row.renderContains)
    },
  )

  it('synthetic: a two-member union keeps the raw payload — no member is guessed', () => {
    // Both members are temporal, so guessing the WRONG one would render a
    // plausible-but-wrong instant. The ns value under the TIMESTAMP member
    // would read `2024-02-29T13:45:12.123456Z`; the honest render is the raw
    // payload, because the delivered union carries no tag to choose with.
    const { union, display } = syntheticUnion([
      { name: 'a', type: arrow.timestamp(2) },
      { name: 'b', type: arrow.timestamp(3) },
    ])
    expect(union).toEqual(parseDuckDbType('UNION("a" TIMESTAMP, "b" TIMESTAMP_NS)'))
    expect(unionMemberType(union)).toBeNull()
    // Undecided ⇒ the field's own (union) type is the display type, so the cell
    // keeps the raw payload.
    expect(display).toEqual(union)
    const raw = formatCell(1709214312123.4568, undefined, display)
    expect(raw).toBe('1709214312123.4568')
    expect(raw).not.toContain('2024-02-29')
  })

  it('synthetic: an undecidable member never yields a member type', () => {
    // A union whose member types are ALL unmapped never gets a label, so the
    // column has no declared type at all and stays raw (no invented member).
    expect(syntheticUnion([{ name: 'x', type: arrow.utf8() }]).union).toBeNull()
    expect(syntheticUnion([]).union).toBeNull()
    // One level only: a member that is itself a union is equally untagged, so
    // it stays undecided rather than resolved from an assumption.
    const [nestedUnion] = resultColumnTypes(
      batchOf([
        {
          name: 'nested',
          type: arrow.union([
            { name: 'inner', type: arrow.union([{ name: 'd', type: arrow.date() }]) },
          ]),
        },
      ]),
    )
    // A real parsed union label (not a parse failure) whose member is withheld.
    expect(nestedUnion?.kind).toBe('union')
    expect(unionMemberType(nestedUnion)).toBeNull()
    // A map's value decides whether the map is typed at all: a mapped key with
    // an unmapped value must not produce a label (no guessed value type).
    expect(
      resultColumnTypes(batchOf([{ name: 'm', type: arrow.map(arrow.date(), arrow.utf8()) }])),
    ).toEqual([null])
  })

  it('synthetic: leaves every non-union result type exactly as declared', () => {
    // The display resolution is a union-only step: a capability/table column
    // keeps the field's own parsed type, byte for byte.
    for (const type of [
      parseDuckDbType('TIMESTAMP'),
      parseDuckDbType('STRUCT("at" TIMESTAMP)'),
      parseDuckDbType('MAP(VARCHAR, TIMESTAMP)'),
      null,
    ]) {
      expect(resultDisplayType(type)).toBe(type)
    }
  })
})
