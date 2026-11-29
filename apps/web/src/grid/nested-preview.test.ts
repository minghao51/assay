// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  NESTED_PREVIEW_DEFAULT_MAX_DEPTH,
  NESTED_PREVIEW_DEFAULT_MAX_LENGTH,
  formatNestedPreview,
} from './nested-preview'
import { parseDuckDbType } from '../schema/parseType'
import { formatCell } from './format'

/**
 * m3-2 unit + property tests for the nested cell preview.
 *
 * Property style note: the repo has no fast-check dependency — the m1-6/m2-x
 * precedent is hand-rolled, seeded deterministic generators (thousands of
 * inputs per assertion, reproducible failures via the fixed seed). This file
 * follows that precedent: every "property" below is a seeded sweep asserting
 * the module contract (total, deterministic, length-capped, depth-aware).
 */

// ---- The pinned nested.jsonl previews (cross-checked against DuckDB CLI 1.5.5) ----
//
// Derived from the module's own output and cross-checked cell-by-cell against
// the CLI on the committed fixture (m2-6 CLI-pinning spirit):
//
//   /tmp/duckdb -c "SELECT deep, meta, tags FROM read_json_auto(
//     'fixtures/jsonl/nested.jsonl', format='newline_delimited') WHERE id = 1;"
//   → deep {'a': {'b': {'c': 1}}} · meta {'src': sensor-a, 'ver': 1} · tags [x, y]
//   /tmp/duckdb -c "SELECT list_transform(events, e -> epoch_ms(e.at)), …
//     WHERE id = 1;" → [1740823200000, 1740823500000] (epoch ms — the m3-1
//   worker-boundary contract for Arrow Timestamp(MICROSECOND) `.get()`).
//
// The same strings are pinned in tests/e2e/nested-grid.spec.ts against the
// real engine (raw Arrow struct-rows/vector-slices rendered by formatCell).

describe('formatNestedPreview — pinned fixture previews (nested.jsonl)', () => {
  it('previews the depth-3 struct with the leaf elided at the default depth cap', () => {
    expect(formatNestedPreview({ a: { b: { c: 1 } } })).toBe('{"a":{"b":{"c":…}}}')
    // The NULL leaf previews identically at the cap — shape honest, leaf hidden.
    expect(formatNestedPreview({ a: { b: { c: null } } })).toBe('{"a":{"b":{"c":…}}}')
  })

  it('previews structs in Arrow field order with quoted strings', () => {
    expect(formatNestedPreview({ src: 'sensor-a', ver: 1 })).toBe('{"src":"sensor-a","ver":1}')
    // NULL struct field stays distinct from a whole-NULL struct (the latter
    // never reaches this module; the grid renders it as an empty cell).
    expect(formatNestedPreview({ src: null, ver: 3 })).toBe('{"src":null,"ver":3}')
  })

  it('previews lists of scalars incl. NULL elements and the empty list', () => {
    expect(formatNestedPreview(['x', 'y'])).toBe('["x","y"]')
    expect(formatNestedPreview([])).toBe('[]')
    expect(formatNestedPreview(['x', null, 'z'])).toBe('["x",null,"z"]')
    expect(formatNestedPreview(['repeat', 'repeat'])).toBe('["repeat","repeat"]')
  })

  it('previews the list-of-structs with epoch-ms timestamps and NULLs', () => {
    expect(
      formatNestedPreview([
        { at: 1740823200000, ok: true },
        { at: 1740823500000, ok: false },
      ]),
    ).toBe('[{"at":1740823200000,"ok":true},{"at":1740823500000,"ok":false}]')
    // NULL element inside the list (nested.jsonl row id 4) and NULL `at` (id 3).
    expect(formatNestedPreview([{ at: 1741071600000, ok: false }, null])).toBe(
      '[{"at":1741071600000,"ok":false},null]',
    )
    expect(formatNestedPreview([{ at: null, ok: true }])).toBe('[{"at":null,"ok":true}]')
  })

  it('renders the quoting-hostile key escaped, never re-ordered', () => {
    expect(formatNestedPreview({ 'weird "quoted" key': 1 })).toBe('{"weird \\"quoted\\" key":1}')
  })
})

describe('formatNestedPreview — determinism and key order', () => {
  it('never re-sorts keys: own property order is the rendered order', () => {
    expect(formatNestedPreview({ b: 1, a: 2 })).toBe('{"b":1,"a":2}')
    expect(formatNestedPreview({ z: 1, m: 2, a: 3 })).toBe('{"z":1,"m":2,"a":3}')
    // Deliberate: a sorted render would lie about the engine's struct layout.
    expect(formatNestedPreview({ b: 1, a: 2 })).not.toBe(formatNestedPreview({ a: 2, b: 1 }))
  })

  it('is deterministic across repeated calls', () => {
    const value = { a: { b: [1, { c: 'x' }] }, list: ['q', null, NaN] }
    expect(formatNestedPreview(value)).toBe(formatNestedPreview(value))
    expect(formatNestedPreview(value)).toBe(formatNestedPreview(value))
  })
})

describe('formatNestedPreview — NULL vs empty visual distinctions', () => {
  it('keeps null, empty string, empty list, and empty struct distinct', () => {
    expect(formatNestedPreview(null)).toBe('null')
    expect(formatNestedPreview('')).toBe('""')
    expect(formatNestedPreview([])).toBe('[]')
    expect(formatNestedPreview({})).toBe('{}')
  })

  it('renders empty containers distinctly even at the depth cap', () => {
    expect(formatNestedPreview({ a: {} }, { maxDepth: 1 })).toBe('{"a":{}}')
    expect(formatNestedPreview([[]], { maxDepth: 1 })).toBe('[[]]')
    // Non-empty containers at the cap elide to the marker.
    expect(formatNestedPreview({ a: { x: 1 } }, { maxDepth: 1 })).toBe('{"a":…}')
    expect(formatNestedPreview([[1]], { maxDepth: 1 })).toBe('[…]')
  })
})

describe('formatNestedPreview — depth cap', () => {
  const fourDeep = { a: { b: { c: { d: 1 } } } }

  it('elides values at the default cap (3) with the marker', () => {
    expect(NESTED_PREVIEW_DEFAULT_MAX_DEPTH).toBe(3)
    expect(formatNestedPreview(fourDeep)).toBe('{"a":{"b":{"c":…}}}')
  })

  it('honors the maxDepth option in both directions', () => {
    expect(formatNestedPreview(fourDeep, { maxDepth: 10 })).toBe('{"a":{"b":{"c":{"d":1}}}}')
    // The `d` leaf sits at depth 4: maxDepth 4 shows its key, elides its value.
    expect(formatNestedPreview(fourDeep, { maxDepth: 4 })).toBe('{"a":{"b":{"c":{"d":…}}}}')
    expect(formatNestedPreview(fourDeep, { maxDepth: 5 })).toBe('{"a":{"b":{"c":{"d":1}}}}')
    expect(formatNestedPreview(fourDeep, { maxDepth: 2 })).toBe('{"a":{"b":…}}')
    // At depth 1 the root's keys/positions stay visible; all values elide.
    expect(formatNestedPreview(fourDeep, { maxDepth: 1 })).toBe('{"a":…}')
    expect(formatNestedPreview([1, [2]], { maxDepth: 1 })).toBe('[…,…]')
  })

  it('falls back to the default depth on invalid options', () => {
    expect(formatNestedPreview(fourDeep, { maxDepth: 0 })).toBe('{"a":{"b":{"c":…}}}')
    expect(formatNestedPreview(fourDeep, { maxDepth: -2 })).toBe('{"a":{"b":{"c":…}}}')
    expect(formatNestedPreview(fourDeep, { maxDepth: Number.NaN })).toBe('{"a":{"b":{"c":…}}}')
    expect(formatNestedPreview(fourDeep, { maxDepth: Number.POSITIVE_INFINITY })).toBe(
      '{"a":{"b":{"c":…}}}',
    )
  })
})

describe('formatNestedPreview — length cap', () => {
  it('never exceeds the default cap and marks every cut', () => {
    const capped = formatNestedPreview({ s: 'x'.repeat(500) })
    expect(capped.length).toBe(NESTED_PREVIEW_DEFAULT_MAX_LENGTH)
    expect(capped.startsWith('{"s":"xxx')).toBe(true)
    expect(capped.endsWith('…')).toBe(true)
  })

  it('returns the full render when it exactly fits the cap', () => {
    // 118 x's + 2 quotes = exactly 120 characters, no marker.
    expect(formatNestedPreview(`x`.repeat(118))).toBe(`"${'x'.repeat(118)}"`)
  })

  it('cuts one character to make room for the marker', () => {
    const capped = formatNestedPreview(`x`.repeat(119)) // full render would be 121
    expect(capped.length).toBe(120)
    expect(capped.endsWith('…')).toBe(true)
    expect(capped.startsWith(`"${'x'.repeat(118)}`)).toBe(true)
  })

  it('honors custom maxLength values', () => {
    expect(formatNestedPreview(['aaaa', 'bbbb'], { maxLength: 12 })).toBe('["aaaa","bb…')
    expect(formatNestedPreview(['aaaa', 'bbbb'], { maxLength: 12 }).length).toBeLessThanOrEqual(12)
  })

  it('degrades honestly on degenerate caps', () => {
    expect(formatNestedPreview({ a: 1 }, { maxLength: 0 })).toBe('')
    expect(formatNestedPreview({ a: 1 }, { maxLength: 1 })).toBe('…')
    // Non-finite caps fall back to the default.
    expect(formatNestedPreview('x'.repeat(500), { maxLength: Number.NaN }).length).toBe(120)
    expect(
      formatNestedPreview('x'.repeat(500), { maxLength: Number.POSITIVE_INFINITY }).length,
    ).toBe(120)
  })

  it('bounds render cost by shape: wide and deep structures stay ≤ cap', () => {
    const wide: unknown[] = []
    for (let index = 0; index < 1000; index++) wide.push({ index, payload: 'y'.repeat(50) })
    expect(formatNestedPreview(wide).length).toBeLessThanOrEqual(120)
    let deep: unknown = 0
    for (let level = 0; level < 500; level++) deep = { n: deep }
    expect(formatNestedPreview(deep).length).toBeLessThanOrEqual(120)
  })
})

describe('formatNestedPreview — honest primitive rendering', () => {
  it('renders strings JSON-quoted and escaped', () => {
    expect(formatNestedPreview({ s: 'quote " inside' })).toBe('{"s":"quote \\" inside"}')
    expect(formatNestedPreview({ s: 'back\\slash' })).toBe('{"s":"back\\\\slash"}')
    expect(formatNestedPreview({ s: 'tab\there' })).toBe('{"s":"tab\\there"}')
    expect(formatNestedPreview({ s: 'héllo → 世界 🚀' })).toBe('{"s":"héllo → 世界 🚀"}')
    expect(formatNestedPreview({ s: '「かぎ括弧」' })).toBe('{"s":"「かぎ括弧」"}')
  })

  it('never lies about non-finite numbers or undefined (unlike JSON.stringify)', () => {
    expect(formatNestedPreview(Number.NaN)).toBe('NaN')
    expect(formatNestedPreview(Number.POSITIVE_INFINITY)).toBe('Infinity')
    expect(formatNestedPreview({ a: undefined })).toBe('{"a":undefined}')
    // JSON.stringify would render these as null / drop the field entirely.
    expect(JSON.stringify(Number.NaN)).not.toBe(formatNestedPreview(Number.NaN))
  })

  it('renders the full IEEE/numeric range deterministically', () => {
    expect(formatNestedPreview(-0)).toBe('0')
    expect(formatNestedPreview(1e21)).toBe('1e+21')
    expect(formatNestedPreview(2 ** 53)).toBe('9007199254740992')
    expect(formatNestedPreview(Number.MAX_VALUE)).toBe('1.7976931348623157e+308')
    expect(formatNestedPreview(-9)).toBe('-9')
    expect(formatNestedPreview(123456n)).toBe('123456')
    expect(formatNestedPreview(true)).toBe('true')
    expect(formatNestedPreview(false)).toBe('false')
  })

  it('summarizes binary views like the scalar path', () => {
    expect(formatNestedPreview(new Uint8Array([1, 2, 3]))).toBe('<3 bytes>')
    expect(formatNestedPreview({ blob: new DataView(new ArrayBuffer(16)) })).toBe(
      '{"blob":"16 bytes"}'.replace('"16 bytes"', '<16 bytes>'),
    )
  })

  it('renders Dates quoted ISO (totality; transports do not deliver them today)', () => {
    expect(formatNestedPreview({ at: new Date('2026-01-02T03:04:05.000Z') })).toBe(
      '{"at":"2026-01-02T03:04:05.000Z"}',
    )
  })
})

describe('formatNestedPreview — Arrow structural shapes', () => {
  // m3-1 worker-boundary contract: list cells arrive as apache-arrow `Vector`
  // slices — `{length, get}`-likes, NOT Arrays. The module must read them
  // positionally (their enumerable properties are internal machinery).
  const vectorSlice = (
    elements: readonly unknown[],
  ): { length: number; get(i: number): unknown } => ({
    length: elements.length,
    get: (index: number) => elements[index],
  })

  it('renders list-likes positionally as arrays', () => {
    expect(formatNestedPreview(vectorSlice(['x', 'y']))).toBe('["x","y"]')
    expect(formatNestedPreview(vectorSlice([]))).toBe('[]')
    expect(formatNestedPreview(vectorSlice([vectorSlice([1, null])]))).toBe('[[1,null]]')
    expect(formatNestedPreview({ tags: vectorSlice(['u', 'v']) })).toBe('{"tags":["u","v"]}')
  })

  it('renders record-likes (struct rows) via own keys in order', () => {
    const structRow = Object.create(null) as Record<string, unknown>
    structRow['src'] = 'sensor-a'
    structRow['ver'] = 1
    expect(formatNestedPreview(structRow)).toBe('{"src":"sensor-a","ver":1}')
  })

  it('stays total over hostile list-likes (throwing getters, lying length)', () => {
    const hostile = {
      length: 5,
      get(index: number): unknown {
        if (index === 2) throw new Error('hostile getter')
        return index
      },
    }
    expect(formatNestedPreview(hostile)).toBe('[0,1,…')
    expect(formatNestedPreview({ length: -1, get: () => 1 })).toBe('[]')
  })
})

describe('formatNestedPreview — cycles and exotic inputs (totality)', () => {
  it('marks circular references without recursing forever', () => {
    const self: Record<string, unknown> = {}
    self['self'] = self
    expect(formatNestedPreview(self)).toBe('{"self":(circular)}')

    const list: unknown[] = [1]
    list.push(list)
    expect(formatNestedPreview(list)).toBe('[1,(circular)]')

    const a: Record<string, unknown> = {}
    const b: Record<string, unknown> = { back: a }
    a['fwd'] = b
    expect(formatNestedPreview(a)).toBe('{"fwd":{"back":(circular)}}')

    // The same container appearing twice as a *sibling* is not a cycle.
    const shared = { x: 1 }
    expect(formatNestedPreview([shared, shared])).toBe('[{"x":1},{"x":1}]')
  })

  it('maps every exotic input to a string', () => {
    for (const input of [
      new Map([['k', 1]]),
      new Set([1, 2]),
      Symbol('sym'),
      () => 'fn',
      new WeakMap(),
      new ArrayBuffer(8),
      new Proxy({}, {}),
      undefined,
      Number.MIN_VALUE,
    ]) {
      expect(typeof formatNestedPreview(input)).toBe('string')
    }
  })
})

// ---- Seeded property sweeps (repo precedent: deterministic hand-rolled fuzz) ----

/** Deterministic PRNG (mulberry32) — reproducible failures via the fixed seed. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const UNICODE_SLICES = [
  'plain',
  'héllo → 世界 🚀',
  'quote " inside',
  'back\\slash \t tab',
  '「かぎ括弧」',
  'глубина',
  '',
  '🇺🇳flag',
  '‽',
]

/** Builds one JSON-ish value with the given remaining depth budget. */
function arbitraryJsonish(rng: () => number, depth: number): unknown {
  const pick = (n: number): number => Math.floor(rng() * n)
  const roll = rng()
  if (depth <= 0 || roll < 0.3) {
    switch (pick(7)) {
      case 0:
        return null
      case 1:
        return UNICODE_SLICES[pick(UNICODE_SLICES.length)]
      case 2:
        return 'x'.repeat(pick(300)) // includes huge strings
      case 3:
        return pick(2) === 0 ? pick(2 ** 52) : -(pick(2 ** 52) + 0.5)
      case 4:
        return pick(2) === 0 ? Number.NaN : Number.POSITIVE_INFINITY
      case 5:
        return BigInt(Math.floor(rng() * 1e6))
      default:
        return rng() < 0.5
    }
  }
  const width = pick(6)
  if (roll < 0.65) {
    const elements: unknown[] = []
    for (let index = 0; index < width; index++) {
      elements.push(arbitraryJsonish(rng, depth - 1))
    }
    return elements
  }
  const record: Record<string, unknown> = {}
  for (let index = 0; index < width; index++) {
    const key =
      pick(8) === 0
        ? `weird "k${String(index)}" \\key`
        : UNICODE_SLICES[pick(UNICODE_SLICES.length)] + String(index)
    record[key] = arbitraryJsonish(rng, depth - 1)
  }
  return record
}

describe('formatNestedPreview — property sweeps (seeded, deterministic)', () => {
  const SEED = 20260917
  const ITERATIONS = 3000

  it(`always returns a string ≤ cap, deterministically, over ${String(ITERATIONS)} JSON-ish values`, () => {
    const rng = mulberry32(SEED)
    for (let iteration = 0; iteration < ITERATIONS; iteration++) {
      const value = arbitraryJsonish(rng, 1 + Math.floor(rng() * 6))
      const first = formatNestedPreview(value)
      expect(typeof first, `iteration ${String(iteration)}`).toBe('string')
      expect(first.length, `iteration ${String(iteration)}`).toBeLessThanOrEqual(
        NESTED_PREVIEW_DEFAULT_MAX_LENGTH,
      )
      expect(first, `iteration ${String(iteration)} determinism`).toBe(formatNestedPreview(value))
    }
  })

  it('respects every custom cap tried along the same sweep', () => {
    const rng = mulberry32(SEED + 1)
    for (let iteration = 0; iteration < 1000; iteration++) {
      const value = arbitraryJsonish(rng, 1 + Math.floor(rng() * 5))
      const maxLength = Math.floor(rng() * 200)
      expect(formatNestedPreview(value, { maxLength }).length).toBeLessThanOrEqual(maxLength)
      const maxDepth = 1 + Math.floor(rng() * 5)
      expect(typeof formatNestedPreview(value, { maxDepth })).toBe('string')
    }
  })

  it('never emits a marker-free result longer than the cap (marker included)', () => {
    const rng = mulberry32(SEED + 2)
    for (let iteration = 0; iteration < 1000; iteration++) {
      const value = arbitraryJsonish(rng, 1 + Math.floor(rng() * 4))
      const rendered = formatNestedPreview(value)
      if (rendered.length === NESTED_PREVIEW_DEFAULT_MAX_LENGTH) {
        // Exactly at cap: either the full render fits exactly (marker-free is
        // then honest), or something was cut and the marker must be there.
        // The disjunct is `rendered === full`, NOT a prefix comparison — a
        // strict prefix would pass any silent-cut mutant (a cut IS a prefix).
        const full = formatNestedPreview(value, { maxLength: Number.MAX_SAFE_INTEGER })
        expect(rendered.endsWith('…') || rendered === full).toBe(true)
      }
    }
  })

  it('never returns unmarked output that JSON escapes could hide (no silent cut)', () => {
    const rng = mulberry32(SEED + 3)
    for (let iteration = 0; iteration < 1000; iteration++) {
      const value = arbitraryJsonish(rng, 2 + Math.floor(rng() * 4))
      const rendered = formatNestedPreview(value)
      const full = formatNestedPreview(value, { maxLength: Number.MAX_SAFE_INTEGER })
      if (rendered !== full) {
        // Any difference from the full render is an elision, and the ONLY
        // elision this module may hide behind is the marker: a differing
        // render must end with '…' — never a silent cut (a prefix test here
        // would be a tautology: every cut is a prefix of the full render).
        expect(rendered.endsWith('…')).toBe(true)
        expect(rendered.length).toBeLessThanOrEqual(NESTED_PREVIEW_DEFAULT_MAX_LENGTH)
      }
    }
  })
})

// ---- m4-5: decimal leaves nested in structs/lists (closes the m4-4 carry-over) ----
//
// `Vector.get()` delivers a DECIMAL/HUGEINT leaf as a 16-byte Arrow
// `DecimalBigNum` (`Uint32Array`). Threading the parsed column type through the
// preview lets a leaf at a declared decimal position decode exactly, using the
// same `decimal.ts` decoder the top-level `formatCell` path uses. Without the
// type the render stays the honest `<16 bytes>` summary (no guessing).

/** 16-byte little-endian two's-complement Arrow decimal128 payload. */
function decimalBytes(unscaled: bigint): Uint8Array {
  const bytes = new Uint8Array(16)
  let value = unscaled < 0n ? unscaled + (1n << 128n) : unscaled
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number(value & 0xffn)
    value >>= 8n
  }
  return bytes
}

describe('formatNestedPreview — nested decimals via the parsed type tree (m4-5)', () => {
  it('decodes decimal leaves inside a struct (the nested.parquet payload shape)', () => {
    const type = parseDuckDbType(
      'STRUCT("name" VARCHAR, geo STRUCT(lat DECIMAL(21,1), lon DECIMAL(21,1)), tags VARCHAR[])',
    )
    const value = {
      name: 'n0',
      geo: { lat: decimalBytes(10n), lon: decimalBytes(20n) },
      tags: ['x'],
    }
    expect(formatNestedPreview(value, { columnType: type })).toBe(
      '{"name":"n0","geo":{"lat":1.0,"lon":2.0},"tags":["x"]}',
    )
  })

  it('decodes negative and fractional values exactly, never through a float', () => {
    const type = parseDuckDbType('STRUCT("amount" DECIMAL(10,2))')
    expect(formatNestedPreview({ amount: decimalBytes(-1234500n) }, { columnType: type })).toBe(
      '{"amount":-12345.00}',
    )
  })

  it('decodes decimal elements of a list, including HUGEINT (Arrow Decimal(38,0))', () => {
    expect(
      formatNestedPreview([decimalBytes(5200000n), decimalBytes(1n)], {
        columnType: parseDuckDbType('DECIMAL(10,2)[]'),
      }),
    ).toBe('[52000.00,0.01]')
    expect(
      formatNestedPreview(
        { h: decimalBytes(7n) },
        { columnType: parseDuckDbType('STRUCT("h" HUGEINT)') },
      ),
    ).toBe('{"h":7}')
  })

  it('stays the honest <N bytes> summary when the type is unknown or not decimal', () => {
    expect(formatNestedPreview({ lat: decimalBytes(10n) })).toBe('{"lat":<16 bytes>}')
    expect(
      formatNestedPreview(
        { b: new Uint8Array([1, 2, 3]) },
        {
          columnType: parseDuckDbType('STRUCT("b" BLOB)'),
        },
      ),
    ).toBe('{"b":<3 bytes>}')
  })
})

// ---- R-13: `UHUGEINT` leaves nested in structs/lists (reuses `uhugeint.ts`) ----
//
// The scalar path already renders a `UHUGEINT` cell exactly (b2); the nested
// preview decodes it only when the parsed type at that position declares it —
// the same per-column/field/element pattern as the m4-5 decimal channel. Every
// fail-soft case keeps the honest `<N bytes>` summary: no declared type, a
// non-`UHUGEINT` type (BLOB of any width, HUGEINT/DECIMAL), or a payload whose
// width is not 16 bytes.

/** A 16-byte little-endian **unsigned** payload (Arrow `FixedSizeBinary(16)`). */
function uhugeintBytes(value: bigint): Uint8Array {
  const bytes = new Uint8Array(16)
  let rest = value
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number(rest & 0xffn)
    rest >>= 8n
  }
  return bytes
}

/** 2^64 — above the signed 64-bit range, so the digits prove the unsigned decode. */
const TWO_TO_64 = 18446744073709551616n
const UHUGEINT_MAX = 340282366920938463463374607431768211455n

describe('formatNestedPreview — nested UHUGEINT via the parsed type tree (R-13)', () => {
  it('decodes a UHUGEINT leaf inside a struct exactly (above the signed 64-bit range)', () => {
    const type = parseDuckDbType('STRUCT("big" UHUGEINT, "max" UHUGEINT)')
    const value = { big: uhugeintBytes(TWO_TO_64), max: uhugeintBytes(UHUGEINT_MAX) }
    expect(formatNestedPreview(value, { columnType: type })).toBe(
      '{"big":18446744073709551616,"max":340282366920938463463374607431768211455}',
    )
  })

  it('decodes UHUGEINT elements of a list exactly', () => {
    expect(
      formatNestedPreview([uhugeintBytes(TWO_TO_64), uhugeintBytes(0n)], {
        columnType: parseDuckDbType('UHUGEINT[]'),
      }),
    ).toBe('[18446744073709551616,0]')
    expect(
      formatNestedPreview(
        { bigs: [uhugeintBytes(TWO_TO_64)] },
        {
          columnType: parseDuckDbType('STRUCT("bigs" UHUGEINT[])'),
        },
      ),
    ).toBe('{"bigs":[18446744073709551616]}')
  })

  it('keeps a BLOB leaf of any width as its honest byte summary', () => {
    expect(
      formatNestedPreview(
        { b: new Uint8Array(16).fill(7) },
        { columnType: parseDuckDbType('STRUCT("b" BLOB)') },
      ),
    ).toBe('{"b":<16 bytes>}')
    expect(
      formatNestedPreview([new Uint8Array(3)], { columnType: parseDuckDbType('BLOB[]') }),
    ).toBe('[<3 bytes>]')
  })

  it('keeps the summary for a payload whose width is wrong for a UHUGEINT position', () => {
    const type = parseDuckDbType('STRUCT("big" UHUGEINT)')
    expect(formatNestedPreview({ big: new Uint8Array(8) }, { columnType: type })).toBe(
      '{"big":<8 bytes>}',
    )
    expect(formatNestedPreview({ big: new Uint8Array(0) }, { columnType: type })).toBe(
      '{"big":<0 bytes>}',
    )
    expect(formatNestedPreview({ big: new Uint8Array(17) }, { columnType: type })).toBe(
      '{"big":<17 bytes>}',
    )
  })

  it('never reinterprets HUGEINT/DECIMAL — their signed decoding is unchanged', () => {
    expect(
      formatNestedPreview(
        { h: new Uint8Array(16).fill(0xff) },
        { columnType: parseDuckDbType('STRUCT("h" HUGEINT)') },
      ),
    ).toBe('{"h":-1}')
    expect(
      formatNestedPreview(
        { d: new Uint8Array(16).fill(0xff) },
        { columnType: parseDuckDbType('STRUCT("d" DECIMAL(38,0))') },
      ),
    ).toBe('{"d":-1}')
  })

  it('keeps the type-blind render unchanged', () => {
    expect(formatNestedPreview({ big: uhugeintBytes(TWO_TO_64) })).toBe('{"big":<16 bytes>}')
    expect(formatNestedPreview([uhugeintBytes(TWO_TO_64)])).toBe('[<16 bytes>]')
  })

  it('applies the length and depth caps to the new render exactly as to decimals', () => {
    const type = parseDuckDbType('STRUCT("big" UHUGEINT)')
    const capped = formatNestedPreview(
      { big: uhugeintBytes(UHUGEINT_MAX) },
      { columnType: type, maxLength: 12 },
    )
    expect(capped.endsWith('…')).toBe(true)
    expect(capped.length).toBeLessThanOrEqual(12)
    // The depth cap elides the leaf before any decode is attempted.
    expect(
      formatNestedPreview(
        { a: { big: uhugeintBytes(TWO_TO_64) } },
        { columnType: parseDuckDbType('STRUCT("a" UHUGEINT)'), maxDepth: 1 },
      ),
    ).toBe('{"a":…}')
  })
})

// ---- R-5 (WF-O2): declared temporal leaves nested in structs/lists/maps ----
//
// The scalar contract (WF-01) already renders a *typed* temporal cell as UTC
// ISO-like text at the exactly delivered precision. R-5 propagates the same
// declared child type into this module, so a leaf nested inside a container
// renders the identical display text — quoted, because inside a container the
// display text is text (WF-O2 contract §4.5). Every absent type and every
// payload a decoder cannot read exactly keeps the raw render (fail-soft), and
// `TIMESTAMP_NS` is never decoded anywhere.

describe('formatNestedPreview — declared temporal leaves (R-5 / WF-O2)', () => {
  it('renders struct children as the scalar cell text, quoted', () => {
    const type = parseDuckDbType('STRUCT("t" TIMESTAMP, "d" DATE, "tm" TIME)')
    const value = { t: 1709214312123.456, d: 1709164800000, tm: 49512123456n }
    expect(formatNestedPreview(value, { columnType: type })).toBe(
      '{"t":"2024-02-29T13:45:12.123456Z","d":"2024-02-29","tm":"13:45:12.123456"}',
    )
    // The bytes inside the quotes are EXACTLY the scalar grid cell's text.
    expect(formatNestedPreview(value, { columnType: type })).toContain(
      `"${String(formatCell(value.t, 'TIMESTAMP'))}"`,
    )
    // The declared unit labels share the timestamp family; the fraction WIDTH
    // follows the value, exactly as the scalar path renders it.
    expect(
      formatNestedPreview(
        { s: 1709214312000 },
        { columnType: parseDuckDbType('STRUCT("s" TIMESTAMP_S)') },
      ),
    ).toBe('{"s":"2024-02-29T13:45:12Z"}')
    expect(
      formatNestedPreview(
        { ms: 1709214312123 },
        { columnType: parseDuckDbType('STRUCT("ms" TIMESTAMP_MS)') },
      ),
    ).toBe('{"ms":"2024-02-29T13:45:12.123Z"}')
  })

  it('renders TIMESTAMP WITH TIME ZONE leaves through the same timestamp family', () => {
    expect(
      formatNestedPreview(
        { tz: 1709214312123.456 },
        { columnType: parseDuckDbType('STRUCT("tz" TIMESTAMP WITH TIME ZONE)') },
      ),
    ).toBe('{"tz":"2024-02-29T13:45:12.123456Z"}')
  })

  it('renders temporal elements of a list (and a list nested in a struct)', () => {
    expect(
      formatNestedPreview([1709214312123.456, 1709164800000], {
        columnType: parseDuckDbType('TIMESTAMP[]'),
      }),
    ).toBe('["2024-02-29T13:45:12.123456Z","2024-02-29T00:00:00Z"]')
    expect(
      formatNestedPreview(
        { dates: [1709164800000, 1709251200000] },
        { columnType: parseDuckDbType('STRUCT("dates" DATE[])') },
      ),
    ).toBe('{"dates":["2024-02-29","2024-03-01"]}')
  })

  it('renders a temporal leaf one struct deeper (child type ownership at depth)', () => {
    const value = { a: { b: { t: 1709214312123.456 } } }
    const type = parseDuckDbType('STRUCT("a" STRUCT("b" STRUCT("t" TIMESTAMP)))')
    // At the default cap (3) the depth-3 leaf value is elided BEFORE any decode,
    // exactly as for every other leaf — the channel never widens the cap.
    expect(formatNestedPreview(value, { columnType: type })).toBe('{"a":{"b":{"t":…}}}')
    // One level of cap headroom shows the decoded leaf at that depth.
    expect(formatNestedPreview(value, { columnType: type, maxDepth: 4 })).toBe(
      '{"a":{"b":{"t":"2024-02-29T13:45:12.123456Z"}}}',
    )
  })

  it('applies a MAP value type to every own value (§3.2 map rule)', () => {
    const type = parseDuckDbType('MAP(VARCHAR, TIMESTAMP)')
    expect(formatNestedPreview({ shifted: 1709214312123.456 }, { columnType: type })).toBe(
      '{"shifted":"2024-02-29T13:45:12.123456Z"}',
    )
    // A map's own keys are data: they stay keys and are never typed leaves.
    expect(formatNestedPreview({ '2024-02-29': 1709214312123.456 }, { columnType: type })).toBe(
      '{"2024-02-29":"2024-02-29T13:45:12.123456Z"}',
    )
    // Decimals decode in a map value position too (MAP value is a leaf type).
    expect(
      formatNestedPreview(
        { amount: decimalBytes(125n) },
        {
          columnType: parseDuckDbType('MAP(VARCHAR, DECIMAL(10,2))'),
        },
      ),
    ).toBe('{"amount":1.25}')
  })

  it('keeps a MAP with an unmodelled value type type-blind', () => {
    // The value type is a container this module does not decode; no inference.
    expect(
      formatNestedPreview(
        { b: new Uint8Array(4) },
        {
          columnType: parseDuckDbType('MAP(VARCHAR, BLOB)'),
        },
      ),
    ).toBe('{"b":<4 bytes>}')
    // An unknown parse (a future engine type) is equally "no declared type".
    expect(
      formatNestedPreview(
        { x: 1709214312123.456 },
        {
          columnType: parseDuckDbType('MAP(VARCHAR, WEIRD_FUTURE_TYPE)'),
        },
      ),
    ).toBe('{"x":1709214312123.456}')
  })

  it('never decodes TIMESTAMP_NS — nested or at the root', () => {
    const type = parseDuckDbType('STRUCT("ns" TIMESTAMP_NS)')
    // The delivered float has already lost the sub-µs digits: raw, by rule.
    expect(formatNestedPreview({ ns: 1709214312123.4568 }, { columnType: type })).toBe(
      '{"ns":1709214312123.4568}',
    )
    expect(
      formatNestedPreview(1709214312123.4568, { columnType: parseDuckDbType('TIMESTAMP_NS') }),
    ).toBe('1709214312123.4568')
    expect(
      formatNestedPreview([1709214312123.4568], { columnType: parseDuckDbType('TIMESTAMP_NS[]') }),
    ).toBe('[1709214312123.4568]')
  })

  it('falls back to the raw render on every payload/type mismatch (fail-soft)', () => {
    const timestamp = parseDuckDbType('STRUCT("x" TIMESTAMP)')
    // A string at a declared temporal position is data, not a recoverable instant.
    expect(formatNestedPreview({ x: '2024-02-29 13:45:12' }, { columnType: timestamp })).toBe(
      '{"x":"2024-02-29 13:45:12"}',
    )
    // A binary payload at a temporal position keeps the byte summary.
    expect(formatNestedPreview({ x: new Uint8Array(4) }, { columnType: timestamp })).toBe(
      '{"x":<4 bytes>}',
    )
    // A `Date` payload keeps the pre-existing defensive ISO render, untouched.
    expect(
      formatNestedPreview({ x: new Date('2025-03-01T10:00:00Z') }, { columnType: timestamp }),
    ).toBe('{"x":"2025-03-01T10:00:00.000Z"}')
    // A non-integral DATE payload is a contradiction, never a truncated day.
    expect(
      formatNestedPreview(
        { d: 1709164800000.5 },
        {
          columnType: parseDuckDbType('STRUCT("d" DATE)'),
        },
      ),
    ).toBe('{"d":1709164800000.5}')
    // A time-of-day outside the day is not a time.
    expect(
      formatNestedPreview(
        { tm: 86400000000n },
        {
          columnType: parseDuckDbType('STRUCT("tm" TIME)'),
        },
      ),
    ).toBe('{"tm":86400000000}')
  })

  it('keeps the raw render with no declared type (the type-blind path)', () => {
    expect(formatNestedPreview({ t: 1709214312123.456, d: 1709164800000, tm: 49512123456n })).toBe(
      '{"t":1709214312123.456,"d":1709164800000,"tm":49512123456}',
    )
    // An `unknown` parsed kind is absence, not an error.
    expect(
      formatNestedPreview(
        { t: 1709214312123.456 },
        {
          columnType: parseDuckDbType('STRUCT("t" FUTURE_TYPE)'),
        },
      ),
    ).toBe('{"t":1709214312123.456}')
  })

  it('applies the existing length/depth caps and stays total with types', () => {
    // `pad` has no declared type on purpose: an undeclared key stays raw while
    // its typed siblings decode (absence is normal, never an error).
    const type = parseDuckDbType(
      'STRUCT("t" TIMESTAMP, "d" DATE, "tm" TIME, "deep" STRUCT("t" TIMESTAMP))',
    )
    const capped = formatNestedPreview(
      {
        t: 1709214312123.456,
        d: 1709164800000,
        tm: 49512123456n,
        deep: { t: 1709214312123.456 },
        pad: 'x'.repeat(200),
      },
      { columnType: type },
    )
    expect(capped.length).toBe(NESTED_PREVIEW_DEFAULT_MAX_LENGTH)
    expect(capped.endsWith('…')).toBe(true)
    // The depth cap elides before any leaf decode is attempted.
    expect(
      formatNestedPreview(
        { a: { t: 1709214312123.456 } },
        { columnType: parseDuckDbType('STRUCT("a" STRUCT("t" TIMESTAMP))'), maxDepth: 2 },
      ),
    ).toBe('{"a":{"t":…}}')
    // Determinism holds with the type channel active.
    const value = { t: [1709214312123.456, null], d: 1709164800000 }
    const typed = parseDuckDbType('STRUCT("t" TIMESTAMP[], "d" DATE, "boom" STRUCT("t" TIMESTAMP))')
    expect(formatNestedPreview(value, { columnType: typed })).toBe(
      formatNestedPreview(value, { columnType: typed }),
    )
  })

  it('stays total on hostile containers carrying declared types', () => {
    const type = parseDuckDbType(
      'STRUCT("t" TIMESTAMP, "self" STRUCT("t" TIMESTAMP), "boom" TIMESTAMP)',
    )
    const hostile: Record<string, unknown> = { t: 1709214312123.456 }
    hostile['self'] = hostile
    Object.defineProperty(hostile, 'boom', {
      enumerable: true,
      get(): unknown {
        throw new Error('hostile getter')
      },
    })
    const rendered = formatNestedPreview(hostile, { columnType: type })
    expect(rendered.startsWith('{"t":"2024-02-29T13:45:12.123456Z"')).toBe(true)
    // The cycle is marked, and the throwing getter ends the render with the
    // honest elision marker rather than throwing (in that order or the other,
    // depending on key order — both are total).
    expect(rendered).toContain('(circular)')
    expect(rendered.endsWith('…')).toBe(true)
  })
})
