// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterAll, describe, expect, it } from 'vitest'
import { parseDuckDbType } from '../schema/parseType'
import { formatCell } from './format'
import { formatTemporalForParsedType, temporalDisplayFamily } from './temporal-display'

/**
 * wf-01 (WFD-06 = B) unit matrix for exact-precision temporal display.
 *
 * Every literal below is the **observed** delivery shape from the read-only
 * WF-01P probe of the real engine (DuckDB-WASM → Arrow 17,
 * `docs/reviews/2026-11-10-wf01p-temporal-matrix.md` §2): `DATE`/`TIMESTAMP*`
 * cross as epoch **millisecond** numbers (fractional when the column carries
 * µs), `TIME` crosses as a **bigint of microseconds since midnight**, and no
 * payload is ever a `Date`. The expected strings are the approved approval
 * record §9 contract, not whatever the implementation happens to produce.
 *
 * The two rules that are easy to get wrong and are pinned hardest here:
 * 1. the fraction **width** follows the value (`.123Z` vs `.123456Z`), and
 * 2. a fractional millisecond is **never** handed to `new Date(...)` — the
 *    pre-1970 `-0.001` case proves the floor-plus-remainder split.
 */

const date = (label: string) => parseDuckDbType(label)
const formatted = (value: unknown, label: string) => formatTemporalForParsedType(value, date(label))

describe('temporalDisplayFamily — which declared labels map to which family', () => {
  it.each<{ name: string; label: string | null; expected: 'date' | 'timestamp' | 'time' | null }>([
    { name: 'DATE', label: 'DATE', expected: 'date' },
    { name: 'TIMESTAMP', label: 'TIMESTAMP', expected: 'timestamp' },
    { name: 'TIMESTAMP_S', label: 'TIMESTAMP_S', expected: 'timestamp' },
    { name: 'TIMESTAMP_MS', label: 'TIMESTAMP_MS', expected: 'timestamp' },
    {
      name: 'TIMESTAMP WITH TIME ZONE',
      label: 'TIMESTAMP WITH TIME ZONE',
      expected: 'timestamp',
    },
    { name: 'TIMESTAMPTZ', label: 'TIMESTAMPTZ', expected: 'timestamp' },
    { name: 'DATETIME', label: 'DATETIME', expected: 'timestamp' },
    {
      name: 'lower-case timestamp with time zone',
      label: 'timestamp with time zone',
      expected: 'timestamp',
    },
    { name: 'DATETIME(6)', label: 'DATETIME(6)', expected: 'timestamp' },
    { name: 'TIME', label: 'TIME', expected: 'time' },
    { name: 'TIME WITH TIME ZONE', label: 'TIME WITH TIME ZONE', expected: 'time' },
    { name: 'TIMETZ', label: 'TIMETZ', expected: 'time' },
    // Provenance, not payload: ns are folded into a float ms by the Arrow→rows
    // projection, so an ns column must never reach the timestamp formatter —
    // even when the delivered float looks exactly recoverable.
    { name: 'TIMESTAMP_NS unclaimed', label: 'TIMESTAMP_NS', expected: null },
    { name: 'lower-case timestamp_ns unclaimed', label: 'timestamp_ns', expected: null },
    { name: 'non-temporal BIGINT', label: 'BIGINT', expected: null },
    { name: 'non-temporal UBIGINT', label: 'UBIGINT', expected: null },
    { name: 'non-temporal HUGEINT', label: 'HUGEINT', expected: null },
    { name: 'non-temporal DECIMAL(18,6)', label: 'DECIMAL(18,6)', expected: null },
    { name: 'non-temporal DOUBLE', label: 'DOUBLE', expected: null },
    { name: 'non-temporal INTEGER', label: 'INTEGER', expected: null },
    { name: 'non-temporal VARCHAR', label: 'VARCHAR', expected: null },
    { name: 'non-temporal BOOLEAN', label: 'BOOLEAN', expected: null },
    { name: 'non-temporal INTERVAL', label: 'INTERVAL', expected: null },
    { name: 'non-temporal BLOB', label: 'BLOB', expected: null },
    { name: 'non-temporal UUID', label: 'UUID', expected: null },
    {
      name: 'composite STRUCT holding a timestamp',
      label: 'STRUCT("ts" TIMESTAMP)',
      expected: null,
    },
    { name: 'composite TIMESTAMP[]', label: 'TIMESTAMP[]', expected: null },
    { name: 'composite MAP(VARCHAR, DATE)', label: 'MAP(VARCHAR, DATE)', expected: null },
    { name: 'null parsed type', label: null, expected: null },
  ])('classifies declared labels into temporal families — $name', ({ label, expected }) => {
    const parsed = label === null ? null : date(label)
    expect(temporalDisplayFamily(parsed), label ?? 'null').toBe(expected)
  })
})

describe('DATE — YYYY-MM-DD in UTC', () => {
  it.each<{ name: string; value: number; expected: string | null }>([
    { name: 'leap day', value: 1709164800000, expected: '2024-02-29' },
    { name: 'epoch', value: 0, expected: '1970-01-01' },
    { name: 'pre-1970', value: -86400000, expected: '1969-12-31' },
    { name: 'last 4-digit year', value: 253402214400000, expected: '9999-12-31' },
    // Beyond JS `Date`'s ±8.64e15 ms range (DuckDB `DATE '275761-01-01'`).
    { name: 'beyond JS Date range (positive)', value: 8640009504000000, expected: null },
    { name: 'unsafe/infinity-ish positive', value: 185542587100800000, expected: null },
    { name: 'unsafe/infinity-ish negative', value: -185542587100800000, expected: null },
    // A day is never fractional.
    { name: 'fractional day', value: 86400000.5, expected: null },
    { name: 'NaN', value: Number.NaN, expected: null },
    { name: 'Infinity', value: Number.POSITIVE_INFINITY, expected: null },
  ])('renders the calendar day or keeps the raw number — $name', ({ value, expected }) => {
    expect(formatted(value, 'DATE')).toBe(expected)
  })
})

describe('TIMESTAMP — UTC ISO-like at the exactly delivered precision', () => {
  it.each<{ name: string; value: unknown; label: string; expected: string | null }>([
    // Whole second: no fraction at all (`TIMESTAMP_S` and any µs-free value).
    {
      name: 'TIMESTAMP_S whole second',
      value: 1709214312000,
      label: 'TIMESTAMP_S',
      expected: '2024-02-29T13:45:12Z',
    },
    {
      name: 'TIMESTAMP whole second',
      value: 1709214312000,
      label: 'TIMESTAMP',
      expected: '2024-02-29T13:45:12Z',
    },
    // Milliseconds only: three digits.
    {
      name: 'TIMESTAMP_MS milliseconds',
      value: 1709214312123,
      label: 'TIMESTAMP_MS',
      expected: '2024-02-29T13:45:12.123Z',
    },
    // Microseconds: six digits (the observed `TIMESTAMP` delivery).
    {
      name: 'TIMESTAMP microseconds',
      value: 1709214312123.456,
      label: 'TIMESTAMP',
      expected: '2024-02-29T13:45:12.123456Z',
    },
    // The width is a property of the VALUE in one and the same column type.
    {
      name: 'TIMESTAMP milliseconds via value width',
      value: 1709214312123,
      label: 'TIMESTAMP',
      expected: '2024-02-29T13:45:12.123Z',
    },
    {
      name: 'TIMESTAMP whole second via value width',
      value: 1709214312000,
      label: 'TIMESTAMP',
      expected: '2024-02-29T13:45:12Z',
    },
    // A trailing-zero microsecond part is NOT shown as six digits.
    {
      name: 'TIMESTAMP trailing-zero fraction',
      value: 1709214312123.5,
      label: 'TIMESTAMP',
      expected: '2024-02-29T13:45:12.123500Z',
    },
    {
      name: 'leap-day midnight',
      value: 1709164800000,
      label: 'TIMESTAMP',
      expected: '2024-02-29T00:00:00Z',
    },
    {
      name: 'midnight with milliseconds',
      value: 1709164800123,
      label: 'TIMESTAMP',
      expected: '2024-02-29T00:00:00.123Z',
    },
    // `2024-02-29 13:45:12.123456+05:30` → the engine delivers the UTC instant.
    {
      name: 'TIMESTAMP WITH TIME ZONE UTC instant',
      value: 1709194512123.456,
      label: 'TIMESTAMP WITH TIME ZONE',
      expected: '2024-02-29T08:15:12.123456Z',
    },
    {
      name: 'TIMESTAMPTZ UTC instant',
      value: 1709194512123.456,
      label: 'TIMESTAMPTZ',
      expected: '2024-02-29T08:15:12.123456Z',
    },
    // The rejected `new Date(ms)` decode renders `1970-01-01T00:00:00.000Z`
    // here; the approved contract is the exact instant (approval record §9).
    {
      name: 'pre-1970 sub-millisecond does not snap to epoch',
      value: -0.001,
      label: 'TIMESTAMP',
      expected: '1969-12-31T23:59:59.999999Z',
    },
    {
      name: 'pre-1970 whole millisecond',
      value: -1,
      label: 'TIMESTAMP',
      expected: '1969-12-31T23:59:59.999Z',
    },
    {
      name: 'pre-1970 fractional instant',
      value: -1709214312123.456,
      label: 'TIMESTAMP',
      expected: '1915-11-03T10:14:47.876544Z',
    },
    // `ms * 1000` non-integral in a timestamp family: the delivered value is
    // genuinely lossy, so the approved fallback is the raw delivered number.
    {
      name: 'lossy sub-µs delivery stays raw',
      value: 1709214312123.4568,
      label: 'TIMESTAMP',
      expected: null,
    },
    // The accepted narrow false negative: a sub-µs value within a few ms of the
    // epoch scales to a non-integral µs count and stays raw. A tolerance here
    // would also admit genuinely lossy payloads, so none is applied.
    { name: 'near-epoch sub-µs stays raw', value: -0.000001, label: 'TIMESTAMP', expected: null },
    { name: 'NaN', value: Number.NaN, label: 'TIMESTAMP', expected: null },
    { name: 'Infinity', value: Number.POSITIVE_INFINITY, label: 'TIMESTAMP', expected: null },
    { name: 'beyond Date range', value: 8640009504000000, label: 'TIMESTAMP', expected: null },
    // A shape mismatch (a bigint in a timestamp column) is not recovered.
    { name: 'bigint payload mismatch', value: 1709214312123n, label: 'TIMESTAMP', expected: null },
    {
      name: 'string payload mismatch',
      value: '2024-02-29T13:45:12Z',
      label: 'TIMESTAMP',
      expected: null,
    },
  ])(
    'renders UTC ISO-like text at the delivered precision — $name',
    ({ value, label, expected }) => {
      expect(formatted(value, label)).toBe(expected)
    },
  )
})

describe('TIMESTAMP_NS — always raw: the transport cannot carry nanoseconds', () => {
  it.each<{ name: string; mode: 'temporal' | 'cell'; value: number; expected: string | null }>([
    // The reviewer's exact reproduction. A source `TIMESTAMP_NS` of
    // `1709214312123456001n` arrives as `1709214312123.456` ms, and the
    // multiplication itself rounds: `× 1000` is *exactly* `1709214312123456`.
    // So an integrality guard would pass and the cell would render
    // `…12.123456Z`, silently dropping the trailing `001` ns and implying a µs
    // precision the transport discarded. Provenance decides instead: the
    // declared label says ns, the delivery says float ms — raw text stands.
    {
      name: 'formatter refuses ns even when ms * 1000 is integral',
      mode: 'temporal',
      value: 1709214312123.456,
      expected: null,
    },
    {
      name: 'cell keeps ms-exact float raw',
      mode: 'cell',
      value: 1709214312123.456,
      expected: '1709214312123.456',
    },
    // The observed lossy delivery (`…12.123456789` ns → `1709214312123.4568`).
    {
      name: 'cell keeps observed lossy delivery raw',
      mode: 'cell',
      value: 1709214312123.4568,
      expected: '1709214312123.4568',
    },
    // A millisecond-exact ns value (`…12.123` → `1709214312123`) is still not
    // formatted: nothing in the delivery proves the dropped ns digits were 0.
    {
      name: 'cell keeps millisecond-exact ns value raw',
      mode: 'cell',
      value: 1709214312123,
      expected: '1709214312123',
    },
    // `1969-12-31 23:59:59.999999999` → `-0.000001` ms, equally unreadable.
    {
      name: 'cell keeps pre-1970 ns payload raw',
      mode: 'cell',
      value: -0.000001,
      expected: '-0.000001',
    },
  ])('keeps every delivered ns payload raw — $name', ({ mode, value, expected }) => {
    const actual =
      mode === 'temporal' ? formatted(value, 'TIMESTAMP_NS') : formatCell(value, 'TIMESTAMP_NS')
    expect(actual).toBe(expected)
  })
})

describe('TIME — HH:mm:ss[.SSSSSS] from microseconds since midnight', () => {
  it.each<{ name: string; value: unknown; label: string; expected: string | null }>([
    { name: 'µs payload', value: 49512123456n, label: 'TIME', expected: '13:45:12.123456' },
    { name: 'midnight', value: 0n, label: 'TIME', expected: '00:00:00' },
    { name: 'half second', value: 500000n, label: 'TIME', expected: '00:00:00.500000' },
    { name: 'last µs of day', value: 86399999999n, label: 'TIME', expected: '23:59:59.999999' },
    { name: 'whole second', value: 45296000000n, label: 'TIME', expected: '12:34:56' },
    // The zoned spelling carries the same µs payload (the offset is not in it).
    {
      name: 'TIME WITH TIME ZONE',
      value: 49512123456n,
      label: 'TIME WITH TIME ZONE',
      expected: '13:45:12.123456',
    },
    { name: 'TIMETZ', value: 49512123456n, label: 'TIMETZ', expected: '13:45:12.123456' },
    // A number µs payload (a defensive shape) reads the same.
    { name: 'number µs payload', value: 49512123456, label: 'TIME', expected: '13:45:12.123456' },
    { name: 'negative payload stays raw', value: -1n, label: 'TIME', expected: null },
    { name: 'exactly one day stays raw', value: 86400000000n, label: 'TIME', expected: null },
    {
      name: 'number payload at one day stays raw',
      value: 86400000000,
      label: 'TIME',
      expected: null,
    },
    { name: 'non-integral payload stays raw', value: 1.5, label: 'TIME', expected: null },
    { name: 'string payload stays raw', value: '13:45:12', label: 'TIME', expected: null },
    {
      name: 'Date payload stays raw',
      value: new Date('2026-01-02T03:04:05Z'),
      label: 'TIME',
      expected: null,
    },
  ])('renders the wall clock or keeps the raw value — $name', ({ value, label, expected }) => {
    expect(formatted(value, label)).toBe(expected)
  })
})

describe('non-temporal and edge families stay exactly where they were', () => {
  it.each<{ name: string; value: unknown; type?: string; expected: string }>([
    // A BIGINT that *looks* like epoch ms is an ordinary integer.
    {
      name: 'BIGINT epoch-ms-looking value',
      value: 1700000000000n,
      type: 'BIGINT',
      expected: '1700000000000',
    },
    {
      name: 'BIGINT above 2^53',
      value: 9007199254740993n,
      type: 'BIGINT',
      expected: '9007199254740993',
    },
    { name: 'DOUBLE', value: 1709251200.5, type: 'DOUBLE', expected: '1709251200.5' },
    {
      name: 'VARCHAR',
      value: '2024-02-29 13:45:12',
      type: 'VARCHAR',
      expected: '2024-02-29 13:45:12',
    },
    { name: 'BOOLEAN', value: true, type: 'BOOLEAN', expected: 'true' },
    {
      name: 'untyped timestamp-like number stays raw',
      value: 1709214312123.456,
      expected: '1709214312123.456',
    },
    { name: 'untyped bigint stays raw', value: 49512123456n, expected: '49512123456' },
    { name: 'untyped negative number stays raw', value: -0.001, expected: '-0.001' },
    // INTERVAL stays on its binary summary path.
    { name: 'INTERVAL summary', value: new Uint8Array(8), type: 'INTERVAL', expected: '<8 bytes>' },
    // Typed Date fallback for a non-engine caller.
    {
      name: 'Date input on TIMESTAMP keeps ISO text',
      value: new Date('2026-01-02T03:04:05.000Z'),
      type: 'TIMESTAMP',
      expected: '2026-01-02T03:04:05.000Z',
    },
  ])('keeps non-temporal renders unchanged — $name', ({ value, type, expected }) => {
    expect(formatCell(value, type)).toBe(expected)
  })

  it('renders temporal leaves inside a structure with the scalar display text (R-5)', () => {
    // RETARGETED by R-5 (WF-O2): the nested preview now receives the declared
    // child type, so a temporal leaf renders the SAME display text as the
    // scalar grid cell — framed as a JSON string literal, because inside a
    // container the display text is text (contract §4.5). The raw claim this
    // assertion used to make is re-pinned by its two siblings below (an
    // undeclared leaf, and TIMESTAMP_NS, which is never decoded anywhere).
    expect(formatCell({ ts: 1709214312123.456 }, 'STRUCT("ts" TIMESTAMP)')).toBe(
      '{"ts":"2024-02-29T13:45:12.123456Z"}',
    )
    // Absence stays the raw render: a non-temporal child type, and no type.
    expect(formatCell({ ts: 1709214312123.456 }, 'STRUCT("ts" VARCHAR)')).toBe(
      '{"ts":1709214312123.456}',
    )
    expect(formatCell({ ts: 1709214312123.456 })).toBe('{"ts":1709214312123.456}')
    // TIMESTAMP_NS keeps its raw delivered payload, nested included.
    expect(formatCell({ ns: 1709214312123.4568 }, 'STRUCT("ns" TIMESTAMP_NS)')).toBe(
      '{"ns":1709214312123.4568}',
    )
  })
})

describe('the formatter is pure UTC and host-timezone independent', () => {
  const inputs = [1709214312123.456, 1709164800000, -0.001, 253402214400000] as const
  const labels = ['TIMESTAMP', 'DATE', 'TIMESTAMP', 'TIMESTAMP'] as const
  const expected = [
    '2024-02-29T13:45:12.123456Z',
    '2024-02-29',
    '1969-12-31T23:59:59.999999Z',
    '9999-12-31T00:00:00Z',
  ] as const
  const hostTz = process.env['TZ']

  afterAll(() => {
    if (hostTz === undefined) delete process.env['TZ']
    else process.env['TZ'] = hostTz
  })

  it('renders identical text under UTC and under extreme non-UTC zones', () => {
    for (const tz of ['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Kathmandu']) {
      process.env['TZ'] = tz
      for (const [index, input] of inputs.entries()) {
        expect(formatted(input, labels[index]!), `${tz}: ${String(input)}`).toBe(expected[index])
      }
    }
  })
})
