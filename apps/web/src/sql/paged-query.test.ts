// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { viewNameForTableId } from '@assay/engine-duckdb'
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
import type { ArrowFieldLike, ArrowTypeLike, QueryBatchLike } from './paged-query'
import { formatCell } from '../grid/format'
import { parseDuckDbType } from '../schema/parseType'
import type { DuckDbType } from '../schema/parseType'

describe('stripTrailingStatementTerminator', () => {
  it('leaves statements without a trailing terminator untouched', () => {
    expect(stripTrailingStatementTerminator('SELECT 1')).toBe('SELECT 1')
    expect(stripTrailingStatementTerminator('')).toBe('')
  })

  it('strips one trailing semicolon and any trailing whitespace', () => {
    expect(stripTrailingStatementTerminator('SELECT 1;')).toBe('SELECT 1')
    expect(stripTrailingStatementTerminator('SELECT 1 ;  \n\t')).toBe('SELECT 1')
    expect(stripTrailingStatementTerminator('SELECT 1;\n;\t')).toBe('SELECT 1')
  })

  it('preserves semicolons inside string literals (only trailing ones are terminators)', () => {
    expect(stripTrailingStatementTerminator("SELECT ';'")).toBe("SELECT ';'") // ends with the quote
    expect(stripTrailingStatementTerminator("SELECT ';' ;")).toBe("SELECT ';'") // real terminator
  })

  it('reduces whitespace-only input to the empty string', () => {
    expect(stripTrailingStatementTerminator('  \n\t; ')).toBe('')
  })
})

describe('composePageQuery — web-side LIMIT/OFFSET wrap (the engine has no wire-level paging)', () => {
  it('wraps the statement in the composer-owned outer LIMIT/OFFSET', () => {
    expect(composePageQuery('SELECT 1', { limit: 50, offset: 0 })).toEqual({
      ok: true,
      sql: 'SELECT * FROM (SELECT 1) AS _assay_page LIMIT 50 OFFSET 0',
    })
  })

  it('carries the offset math into the wrap', () => {
    const composed = composePageQuery('SELECT * FROM "t1"', { limit: 50, offset: 150 })
    expect(composed.ok).toBe(true)
    if (composed.ok) expect(composed.sql).toContain('LIMIT 50 OFFSET 150')
  })

  it('strips the trailing terminator before wrapping', () => {
    const composed = composePageQuery('SELECT 1;\n', { limit: 50, offset: 0 })
    expect(composed.ok).toBe(true)
    if (composed.ok)
      expect(composed.sql).toBe('SELECT * FROM (SELECT 1) AS _assay_page LIMIT 50 OFFSET 0')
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

  it('rejects malformed page specs (defensive — specs are composer-owned)', () => {
    expect(composePageQuery('SELECT 1', { limit: 0, offset: 0 }).ok).toBe(false)
    expect(composePageQuery('SELECT 1', { limit: -1, offset: 0 }).ok).toBe(false)
    expect(composePageQuery('SELECT 1', { limit: 1.5, offset: 0 }).ok).toBe(false)
    expect(composePageQuery('SELECT 1', { limit: 50, offset: -1 }).ok).toBe(false)
    expect(composePageQuery('SELECT 1', { limit: 50, offset: Number.NaN }).ok).toBe(false)
  })
})

describe('summarizePage — paging math', () => {
  it('first full page: no previous, not final', () => {
    expect(summarizePage(0, 50, 50)).toEqual({
      hasPrev: false,
      isEmpty: false,
      isFinalPage: false,
      label: 'rows 1–50',
    })
  })

  it('a later full page: has previous', () => {
    expect(summarizePage(50, 50, 50)).toEqual({
      hasPrev: true,
      isEmpty: false,
      isFinalPage: false,
      label: 'rows 51–100',
    })
  })

  it('fewer rows than the page size marks the final page (exhausted result set)', () => {
    expect(summarizePage(50, 50, 10)).toEqual({
      hasPrev: true,
      isEmpty: false,
      isFinalPage: true,
      label: 'rows 51–60',
    })
  })

  it('an empty page (e.g. one step past a page-aligned end) is the final page with no rows', () => {
    expect(summarizePage(1000, 50, 0)).toEqual({
      hasPrev: true,
      isEmpty: true,
      isFinalPage: true,
      label: 'no rows',
    })
  })
})

describe('viewNameForTableId — the engine export the SQL pane addresses views with', () => {
  it('derives the assay_tN view names the pane and the sql-editor e2e pin', () => {
    // Re-pointed pin (m3-0): SqlPanel consumes the engine export directly,
    // and this suite imports the same `viewNameForTableId` symbol from
    // `@assay/engine-duckdb`, so the web-used symbol IS the engine export —
    // there is no local mirror left to drift. What stays pinned is the
    // derivation itself: raw SQL must address the engine's `assay_tN` views
    // (the sql-editor e2e asserts that name verbatim); if the engine ever
    // renames its views, this fails loudly — the app must never silently
    // rewrite user SQL instead.
    expect(viewNameForTableId('t1')).toBe('assay_t1')
    expect(viewNameForTableId('t42')).toBe('assay_t42')
  })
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

  it('uses the schema field names in order', () => {
    expect(resultColumnNames(fakeBatch(2, ['id', 'label']))).toEqual(['id', 'label'])
  })

  it('falls back to positional names for empty/missing fields (never throws)', () => {
    expect(resultColumnNames(fakeBatch(3, ['id', '']))).toEqual(['id', 'column_2', 'column_3'])
    expect(resultColumnNames(fakeBatch(1, []))).toEqual(['column_1'])
  })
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
  it('maps the temporal families to the labels the scalar contract classifies', () => {
    const batch = batchOf([
      { name: 'd', type: arrow.date() },
      { name: 'ts', type: arrow.timestamp(2) },
      { name: 'ts_s', type: arrow.timestamp(0) },
      { name: 'ts_ms', type: arrow.timestamp(1) },
      { name: 'ts_ns', type: arrow.timestamp(3) },
      { name: 'tz', type: arrow.timestamp(2, 'UTC') },
      { name: 'tm', type: arrow.time() },
    ])
    expect(resultColumnTypes(batch)).toEqual([
      parseDuckDbType('DATE'),
      parseDuckDbType('TIMESTAMP'),
      parseDuckDbType('TIMESTAMP_S'),
      parseDuckDbType('TIMESTAMP_MS'),
      parseDuckDbType('TIMESTAMP_NS'),
      parseDuckDbType('TIMESTAMP WITH TIME ZONE'),
      parseDuckDbType('TIME'),
    ])
  })

  it('maps decimal / HUGEINT / UHUGEINT payload shapes without guessing', () => {
    const batch = batchOf([
      { name: 'dec', type: arrow.decimal(10, 2) },
      // HUGEINT arrives as Decimal[38e0].
      { name: 'huge', type: arrow.decimal(38, 0) },
      // UHUGEINT arrives as FixedSizeBinary(16).
      { name: 'uhuge', type: arrow.fixedSizeBinary(16) },
      // A different fixed size is not UHUGEINT: unmapped, so raw.
      { name: 'bytes', type: arrow.fixedSizeBinary(8) },
    ])
    expect(resultColumnTypes(batch)).toEqual([
      parseDuckDbType('DECIMAL(10,2)'),
      parseDuckDbType('DECIMAL(38,0)'),
      parseDuckDbType('UHUGEINT'),
      null,
    ])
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

  it('leaves a zoned timestamp unmapped unless it is the measured microsecond shape', () => {
    // The probe measured µs UTC only. Any other zoned unit is unmapped rather
    // than labelled from a unit we never observed (review finding 2026-11-29).
    const batch = batchOf([
      { name: 'tz_us', type: arrow.timestamp(2, 'UTC') },
      { name: 'tz_s', type: arrow.timestamp(0, 'UTC') },
      { name: 'tz_ns', type: arrow.timestamp(3, 'UTC') },
    ])
    expect(resultColumnTypes(batch)).toEqual([
      parseDuckDbType('TIMESTAMP WITH TIME ZONE'),
      null,
      null,
    ])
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

  it('types a computed expression, an alias and an unnamed function result identically to a base column', () => {
    // Probe record §3: these are indistinguishable at the schema level, so the
    // field type alone drives the render — no name/positional guessing.
    const batch = batchOf([
      { name: 't', type: arrow.timestamp(2) },
      { name: 'renamed', type: arrow.timestamp(2) },
      { name: 'shifted', type: arrow.timestamp(2) },
      { name: "date_trunc('day', t)", type: arrow.date() },
    ])
    const types = resultColumnTypes(batch)
    const values = [1709214312123.456, 1709214312123.456, 1709214312123.456, 1709164800000]
    expect(
      values.map((value, index) => formatCell(value, undefined, types[index] ?? null)),
    ).toEqual([
      '2024-02-29T13:45:12.123456Z',
      '2024-02-29T13:45:12.123456Z',
      '2024-02-29T13:45:12.123456Z',
      '2024-02-29',
    ])
  })

  it('keeps TIMESTAMP_NS raw and an untyped result raw (the honest limits)', () => {
    const types = resultColumnTypes(
      batchOf([
        { name: 'ns', type: arrow.timestamp(3) },
        { name: 'unmapped', type: arrow.utf8() },
      ]),
    )
    expect(formatCell(1709214312123.4568, undefined, types[0] ?? null)).toBe('1709214312123.4568')
    expect(formatCell(1709214312123.4568, undefined, types[1] ?? null)).toBe('1709214312123.4568')
  })

  it('parses once per field, not per cell: the same parsed object is reused by every cell', () => {
    // `parseDuckDbType` memoizes by label (q-1), so two batches with equal field
    // types yield the SAME parsed object — the pane can hold it for the page.
    const first = resultColumnTypes(batchOf([{ name: 'ts', type: arrow.timestamp(2) }]))[0]
    const second = resultColumnTypes(batchOf([{ name: 'shifted', type: arrow.timestamp(2) }]))[0]
    expect(first).toBe(second)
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
describe('union member types — SYNTHETIC Arrow union shapes (R-5 §7.5)', () => {
  /** The member + display type of a one-field synthetic Arrow union result. */
  function syntheticUnion(members: readonly ArrowFieldLike[]): {
    union: DuckDbType | null
    display: DuckDbType | null
  } {
    const [union] = resultColumnTypes(batchOf([{ name: 'u', type: arrow.union(members) }]))
    return { union: union ?? null, display: resultDisplayType(union ?? null) }
  }

  it('synthetic: decodes a single-member union value by its member type, exactly like a scalar cell', () => {
    // The measured engine shape: a DATE member narrowed to `UNION("a" DATE)`.
    const { union, display } = syntheticUnion([{ name: 'a', type: arrow.date() }])
    // The label stays the truthful union label — the member is resolved for
    // DISPLAY only, so the union fact is never lost (§5.4's no-invention rule).
    expect(union).toEqual(parseDuckDbType('UNION("a" DATE)'))
    expect(unionMemberType(union)).toEqual(parseDuckDbType('DATE'))
    expect(display).toEqual(parseDuckDbType('DATE'))
    const value = 1709164800000 // the DATE payload the probe measured
    expect(formatCell(value, undefined, display)).toBe('2024-02-29')
    // Parity is with the scalar rule, not a second implementation.
    expect(formatCell(value, undefined, display)).toBe(
      formatCell(value, undefined, parseDuckDbType('DATE')),
    )
  })

  it('synthetic: decodes every temporal member family at the delivered precision', () => {
    const cases: readonly {
      readonly member: ArrowFieldLike
      readonly value: unknown
      readonly scalar: string
    }[] = [
      {
        member: { name: 'ts', type: arrow.timestamp(2) },
        value: 1709214312123.456,
        scalar: 'TIMESTAMP',
      },
      {
        member: { name: 'ts_s', type: arrow.timestamp(0) },
        value: 1709214312000,
        scalar: 'TIMESTAMP_S',
      },
      {
        member: { name: 'ts_ms', type: arrow.timestamp(1) },
        value: 1709214312123,
        scalar: 'TIMESTAMP_MS',
      },
      {
        member: { name: 'tz', type: arrow.timestamp(2, 'UTC') },
        value: 1709214312123.456,
        scalar: 'TIMESTAMP WITH TIME ZONE',
      },
      { member: { name: 'tm', type: arrow.time() }, value: 49512123456n, scalar: 'TIME' },
    ]
    for (const { member, value, scalar } of cases) {
      const { display } = syntheticUnion([member])
      const expected = formatCell(value, undefined, parseDuckDbType(scalar))
      expect(expected, `${scalar} must render its display text`).not.toBe(String(value))
      expect(formatCell(value, undefined, display)).toBe(expected)
    }
  })

  it('synthetic: decodes a decimal member (and a nested member) by the same scalar rules', () => {
    // DECIMAL(10,2) arrives as a 16-byte little-endian unscaled payload.
    const unscaled = new Uint8Array(16)
    unscaled[0] = 125 // 125 unscaled ⇒ 1.25
    const decimal = syntheticUnion([{ name: 'dec', type: arrow.decimal(10, 2) }])
    expect(formatCell(unscaled, undefined, decimal.display)).toBe('1.25')
    expect(formatCell(unscaled, undefined, decimal.display)).toBe(
      formatCell(unscaled, undefined, parseDuckDbType('DECIMAL(10,2)')),
    )
    // A STRUCT member keeps the member type as the column type, so its own
    // child types decode inside the nested preview (§3.1 child ownership).
    const nested = syntheticUnion([
      { name: 's', type: arrow.struct([{ name: 'at', type: arrow.timestamp(2) }]) },
    ])
    const cell = { at: 1709214312123.456 }
    expect(formatCell(cell, undefined, nested.display)).toBe(
      formatCell(cell, undefined, parseDuckDbType('STRUCT("at" TIMESTAMP)')),
    )
    // The preview quotes a decoded string leaf (§4.5 framing).
    expect(formatCell(cell, undefined, nested.display)).toContain('"2024-02-29T13:45:12.123456Z"')
  })

  it('synthetic: keeps a TIMESTAMP_NS member raw — its precision is never claimed', () => {
    const { display } = syntheticUnion([{ name: 'ns', type: arrow.timestamp(3) }])
    expect(display).toEqual(parseDuckDbType('TIMESTAMP_NS'))
    expect(formatCell(1709214312123.4568, undefined, display)).toBe('1709214312123.4568')
  })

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
    // Undecided ⇒ the field's own (union) type is passed through unchanged, so
    // the cell keeps the raw payload.
    expect(display).toBe(union)
    const raw = formatCell(1709214312123.4568, undefined, display)
    expect(raw).toBe('1709214312123.4568')
    expect(raw).not.toContain('2024-02-29')
  })

  it('synthetic: an undecidable member falls back to raw — a wrong member type is never rendered', () => {
    // A DATE member that receives a non-DATE payload (a string, a fractional
    // ms) is a contradiction: the scalar decoder refuses it, so the raw
    // payload stands rather than a plausible fabricated day.
    const { display } = syntheticUnion([{ name: 'd', type: arrow.date() }])
    expect(formatCell('not a date', undefined, display)).toBe('not a date')
    expect(formatCell(1709164800000.5, undefined, display)).toBe('1709164800000.5')
    // A union whose member types are ALL unmapped never gets a label, so the
    // column has no declared type at all and stays raw (no invented member).
    expect(syntheticUnion([{ name: 'x', type: arrow.utf8() }]).union).toBeNull()
    expect(syntheticUnion([]).union).toBeNull()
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
