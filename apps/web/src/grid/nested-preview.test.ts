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
  it.each<{ name: string; value: unknown; expected: string }>([
    // Deliberate: a sorted render would lie about the engine's struct layout.
    {
      name: 'struct in Arrow field order',
      value: { src: 'sensor-a', ver: 1 },
      expected: '{"src":"sensor-a","ver":1}',
    },
    // NULL struct field stays distinct from a whole-NULL struct (the latter
    // never reaches this module; the grid renders it as an empty cell).
    {
      name: 'NULL struct field',
      value: { src: null, ver: 3 },
      expected: '{"src":null,"ver":3}',
    },
    { name: 'list of scalar strings', value: ['x', 'y'], expected: '["x","y"]' },
    { name: 'empty list', value: [], expected: '[]' },
    { name: 'list with a NULL element', value: ['x', null, 'z'], expected: '["x",null,"z"]' },
    {
      name: 'repeated list element',
      value: ['repeat', 'repeat'],
      expected: '["repeat","repeat"]',
    },
    {
      name: 'list of structs with epoch-ms timestamps',
      value: [
        { at: 1740823200000, ok: true },
        { at: 1740823500000, ok: false },
      ],
      expected: '[{"at":1740823200000,"ok":true},{"at":1740823500000,"ok":false}]',
    },
    // NULL element inside the list (nested.jsonl row id 4) and NULL `at` (id 3).
    {
      name: 'list of structs with a NULL element and a NULL field',
      value: [{ at: 1741071600000, ok: false }, null],
      expected: '[{"at":1741071600000,"ok":false},null]',
    },
    {
      name: 'struct with a NULL timestamp field',
      value: [{ at: null, ok: true }],
      expected: '[{"at":null,"ok":true}]',
    },
    {
      name: 'quoting-hostile key escaped',
      value: { 'weird "quoted" key': 1 },
      expected: '{"weird \\"quoted\\" key":1}',
    },
    { name: 'own property order {b,a}', value: { b: 1, a: 2 }, expected: '{"b":1,"a":2}' },
    {
      name: 'own property order {z,m,a}',
      value: { z: 1, m: 2, a: 3 },
      expected: '{"z":1,"m":2,"a":3}',
    },
  ])(
    'previews structs/lists in Arrow field order with quoted strings and escaped keys — $name',
    ({ value, expected }) => {
      expect(formatNestedPreview(value)).toBe(expected)
    },
  )

  it.each<{ name: string; value: unknown; options?: { maxDepth?: number }; expected: string }>([
    { name: 'null', value: null, expected: 'null' },
    { name: 'empty string', value: '', expected: '""' },
    { name: 'empty list', value: [], expected: '[]' },
    { name: 'empty struct', value: {}, expected: '{}' },
    {
      name: 'empty struct nested at the depth cap',
      value: { a: {} },
      options: { maxDepth: 1 },
      expected: '{"a":{}}',
    },
    {
      name: 'empty list nested at the depth cap',
      value: [[]],
      options: { maxDepth: 1 },
      expected: '[[]]',
    },
    // Non-empty containers at the cap elide to the marker.
    {
      name: 'non-empty struct nested at the depth cap',
      value: { a: { x: 1 } },
      options: { maxDepth: 1 },
      expected: '{"a":…}',
    },
    {
      name: 'non-empty list nested at the depth cap',
      value: [[1]],
      options: { maxDepth: 1 },
      expected: '[…]',
    },
  ])(
    'keeps NULL vs empty containers distinct and renders empty containers at the cap — $name',
    ({ value, options, expected }) => {
      expect(formatNestedPreview(value, options)).toBe(expected)
    },
  )

  const fourDeep = { a: { b: { c: { d: 1 } } } }
  it.each<{ name: string; value: unknown; options?: { maxDepth?: number }; expected: string }>([
    {
      name: 'depth-3 struct elides the leaf at the default cap',
      value: { a: { b: { c: 1 } } },
      expected: '{"a":{"b":{"c":…}}}',
    },
    // The NULL leaf previews identically at the cap — shape honest, leaf hidden.
    {
      name: 'NULL leaf elides identically at the default cap',
      value: { a: { b: { c: null } } },
      expected: '{"a":{"b":{"c":…}}}',
    },
    {
      name: 'four-deep struct at the default cap',
      value: fourDeep,
      expected: '{"a":{"b":{"c":…}}}',
    },
    {
      name: 'maxDepth 10 shows the full tree',
      value: fourDeep,
      options: { maxDepth: 10 },
      expected: '{"a":{"b":{"c":{"d":1}}}}',
    },
    // The `d` leaf sits at depth 4: maxDepth 4 shows its key, elides its value.
    {
      name: 'maxDepth 4 shows the key and elides the leaf value',
      value: fourDeep,
      options: { maxDepth: 4 },
      expected: '{"a":{"b":{"c":{"d":…}}}}',
    },
    {
      name: 'maxDepth 5 shows the full tree',
      value: fourDeep,
      options: { maxDepth: 5 },
      expected: '{"a":{"b":{"c":{"d":1}}}}',
    },
    {
      name: 'maxDepth 2 elides the inner struct',
      value: fourDeep,
      options: { maxDepth: 2 },
      expected: '{"a":{"b":…}}',
    },
    // At depth 1 the root's keys/positions stay visible; all values elide.
    {
      name: 'maxDepth 1 keeps root keys visible',
      value: fourDeep,
      options: { maxDepth: 1 },
      expected: '{"a":…}',
    },
    {
      name: 'maxDepth 1 keeps root list positions visible',
      value: [1, [2]],
      options: { maxDepth: 1 },
      expected: '[…,…]',
    },
    // Invalid depths fall back to the default.
    {
      name: 'maxDepth 0 falls back to default',
      value: fourDeep,
      options: { maxDepth: 0 },
      expected: '{"a":{"b":{"c":…}}}',
    },
    {
      name: 'maxDepth -2 falls back to default',
      value: fourDeep,
      options: { maxDepth: -2 },
      expected: '{"a":{"b":{"c":…}}}',
    },
    {
      name: 'maxDepth NaN falls back to default',
      value: fourDeep,
      options: { maxDepth: Number.NaN },
      expected: '{"a":{"b":{"c":…}}}',
    },
    {
      name: 'maxDepth Infinity falls back to default',
      value: fourDeep,
      options: { maxDepth: Number.POSITIVE_INFINITY },
      expected: '{"a":{"b":{"c":…}}}',
    },
  ])('elides values at the depth cap with the marker — $name', ({ value, options, expected }) => {
    expect(NESTED_PREVIEW_DEFAULT_MAX_DEPTH).toBe(3)
    expect(formatNestedPreview(value, options)).toBe(expected)
  })

  const defaultCappedString = `{"s":"${'x'.repeat(113)}…`
  it.each<{ name: string; value: unknown; options?: { maxLength?: number }; expected: string }>([
    {
      name: 'default cap applies the marker inside the 120-char cap',
      value: { s: 'x'.repeat(500) },
      expected: defaultCappedString,
    },
    // 118 x's + 2 quotes = exactly 120 characters, no marker.
    {
      name: 'full render exactly at the cap has no marker',
      value: `x`.repeat(118),
      expected: `"${'x'.repeat(118)}"`,
    },
    {
      name: 'one character is cut to make room for the marker',
      value: `x`.repeat(119),
      expected: `"${'x'.repeat(118)}…`,
    },
    {
      name: 'custom maxLength is honored',
      value: ['aaaa', 'bbbb'],
      options: { maxLength: 12 },
      expected: '["aaaa","bb…',
    },
    {
      name: 'maxLength 0 yields the empty string',
      value: { a: 1 },
      options: { maxLength: 0 },
      expected: '',
    },
    {
      name: 'maxLength 1 yields the marker',
      value: { a: 1 },
      options: { maxLength: 1 },
      expected: '…',
    },
    // Non-finite caps fall back to the default.
    {
      name: 'maxLength NaN falls back to the default',
      value: 'x'.repeat(500),
      options: { maxLength: Number.NaN },
      expected: `"${'x'.repeat(118)}…`,
    },
    {
      name: 'maxLength Infinity falls back to the default',
      value: 'x'.repeat(500),
      options: { maxLength: Number.POSITIVE_INFINITY },
      expected: `"${'x'.repeat(118)}…`,
    },
  ])('never exceeds the length cap and marks every cut — $name', ({ value, options, expected }) => {
    expect(formatNestedPreview(value, options)).toBe(expected)
  })

  it.each<{ name: string; value: unknown; expected: string }>([
    { name: 'quoted string', value: { s: 'quote " inside' }, expected: '{"s":"quote \\" inside"}' },
    { name: 'backslash escaped', value: { s: 'back\\slash' }, expected: '{"s":"back\\\\slash"}' },
    { name: 'tab escaped', value: { s: 'tab\there' }, expected: '{"s":"tab\\there"}' },
    {
      name: 'unicode preserved',
      value: { s: 'héllo → 世界 🚀' },
      expected: '{"s":"héllo → 世界 🚀"}',
    },
    {
      name: 'CJK brackets preserved',
      value: { s: '「かぎ括弧」' },
      expected: '{"s":"「かぎ括弧」"}',
    },
    // Honest literals — JSON.stringify would render NaN/∞ as `null`, which
    // lies about the cell, and would drop `undefined` fields entirely.
    { name: 'NaN', value: Number.NaN, expected: 'NaN' },
    { name: 'Infinity', value: Number.POSITIVE_INFINITY, expected: 'Infinity' },
    { name: 'undefined field', value: { a: undefined }, expected: '{"a":undefined}' },
    { name: 'negative zero', value: -0, expected: '0' },
    { name: '1e21', value: 1e21, expected: '1e+21' },
    { name: '2**53', value: 2 ** 53, expected: '9007199254740992' },
    { name: 'Number.MAX_VALUE', value: Number.MAX_VALUE, expected: '1.7976931348623157e+308' },
    { name: 'negative integer', value: -9, expected: '-9' },
    { name: 'bigint', value: 123456n, expected: '123456' },
    { name: 'true', value: true, expected: 'true' },
    { name: 'false', value: false, expected: 'false' },
    // Binary views summarize like the scalar `formatCell` path.
    { name: 'Uint8Array summary', value: new Uint8Array([1, 2, 3]), expected: '<3 bytes>' },
    {
      name: 'DataView summary',
      value: { blob: new DataView(new ArrayBuffer(16)) },
      expected: '{"blob":<16 bytes>}',
    },
    // Dates are totality support (the Arrow transport does not deliver them).
    {
      name: 'Date quoted ISO',
      value: { at: new Date('2026-01-02T03:04:05.000Z') },
      expected: '{"at":"2026-01-02T03:04:05.000Z"}',
    },
  ])('renders primitives honestly and escapes strings — $name', ({ value, expected }) => {
    expect(formatNestedPreview(value)).toBe(expected)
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
  const nullProtoRecord = (): Record<string, unknown> => {
    const structRow = Object.create(null) as Record<string, unknown>
    structRow['src'] = 'sensor-a'
    structRow['ver'] = 1
    return structRow
  }
  const hostileListLike = () => ({
    length: 5,
    get(index: number): unknown {
      if (index === 2) throw new Error('hostile getter')
      return index
    },
  })

  it.each<{ name: string; value: unknown; expected: string }>([
    {
      name: 'list-like positional elements',
      value: vectorSlice(['x', 'y']),
      expected: '["x","y"]',
    },
    { name: 'empty list-like', value: vectorSlice([]), expected: '[]' },
    {
      name: 'nested list-likes',
      value: vectorSlice([vectorSlice([1, null])]),
      expected: '[[1,null]]',
    },
    {
      name: 'list-like inside a struct',
      value: { tags: vectorSlice(['u', 'v']) },
      expected: '{"tags":["u","v"]}',
    },
    {
      name: 'null-prototype record-like',
      value: nullProtoRecord(),
      expected: '{"src":"sensor-a","ver":1}',
    },
    { name: 'hostile throwing getter', value: hostileListLike(), expected: '[0,1,…' },
    { name: 'lying negative length', value: { length: -1, get: () => 1 }, expected: '[]' },
  ])(
    'renders list-likes positionally and record-likes via own keys — $name',
    ({ value, expected }) => {
      expect(formatNestedPreview(value)).toBe(expected)
    },
  )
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

describe('formatNestedPreview — typed decimal/HUGEINT/UHUGEINT leaves (m4-5 / R-13)', () => {
  it.each<{ name: string; type: string; value: unknown; expected: string }>([
    {
      name: 'decimal leaves inside a struct (nested.parquet shape)',
      type: 'STRUCT("name" VARCHAR, geo STRUCT(lat DECIMAL(21,1), lon DECIMAL(21,1)), tags VARCHAR[])',
      value: {
        name: 'n0',
        geo: { lat: decimalBytes(10n), lon: decimalBytes(20n) },
        tags: ['x'],
      },
      expected: '{"name":"n0","geo":{"lat":1.0,"lon":2.0},"tags":["x"]}',
    },
    {
      name: 'negative and fractional DECIMAL values decode exactly',
      type: 'STRUCT("amount" DECIMAL(10,2))',
      value: { amount: decimalBytes(-1234500n) },
      expected: '{"amount":-12345.00}',
    },
    {
      name: 'DECIMAL elements of a list',
      type: 'DECIMAL(10,2)[]',
      value: [decimalBytes(5200000n), decimalBytes(1n)],
      expected: '[52000.00,0.01]',
    },
    {
      name: 'HUGEINT (Arrow Decimal(38,0)) leaf inside a struct',
      type: 'STRUCT("h" HUGEINT)',
      value: { h: decimalBytes(7n) },
      expected: '{"h":7}',
    },
    {
      name: 'UHUGEINT leaf inside a struct above the signed 64-bit range',
      type: 'STRUCT("big" UHUGEINT, "max" UHUGEINT)',
      value: { big: uhugeintBytes(TWO_TO_64), max: uhugeintBytes(UHUGEINT_MAX) },
      expected: '{"big":18446744073709551616,"max":340282366920938463463374607431768211455}',
    },
    {
      name: 'UHUGEINT elements of a list',
      type: 'UHUGEINT[]',
      value: [uhugeintBytes(TWO_TO_64), uhugeintBytes(0n)],
      expected: '[18446744073709551616,0]',
    },
    {
      name: 'UHUGEINT list nested inside a struct',
      type: 'STRUCT("bigs" UHUGEINT[])',
      value: { bigs: [uhugeintBytes(TWO_TO_64)] },
      expected: '{"bigs":[18446744073709551616]}',
    },
    {
      name: 'HUGEINT signed decoding is unchanged (all-ones is -1)',
      type: 'STRUCT("h" HUGEINT)',
      value: { h: new Uint8Array(16).fill(0xff) },
      expected: '{"h":-1}',
    },
    {
      name: 'DECIMAL signed decoding is unchanged (all-ones is -1)',
      type: 'STRUCT("d" DECIMAL(38,0))',
      value: { d: new Uint8Array(16).fill(0xff) },
      expected: '{"d":-1}',
    },
  ])(
    'decodes declared decimal/HUGEINT/UHUGEINT leaves exactly — $name',
    ({ type, value, expected }) => {
      expect(formatNestedPreview(value, { columnType: parseDuckDbType(type) })).toBe(expected)
    },
  )

  it.each<{ name: string; type?: string; value: unknown; expected: string }>([
    {
      name: 'untyped decimal payload keeps the summary',
      value: { lat: decimalBytes(10n) },
      expected: '{"lat":<16 bytes>}',
    },
    {
      name: 'BLOB leaf inside a struct',
      type: 'STRUCT("b" BLOB)',
      value: { b: new Uint8Array([1, 2, 3]) },
      expected: '{"b":<3 bytes>}',
    },
    {
      name: '16-byte BLOB leaf of any width',
      type: 'STRUCT("b" BLOB)',
      value: { b: new Uint8Array(16).fill(7) },
      expected: '{"b":<16 bytes>}',
    },
    {
      name: 'BLOB list keeps byte summaries',
      type: 'BLOB[]',
      value: [new Uint8Array(3)],
      expected: '[<3 bytes>]',
    },
    {
      name: 'UHUGEINT position with an 8-byte payload',
      type: 'STRUCT("big" UHUGEINT)',
      value: { big: new Uint8Array(8) },
      expected: '{"big":<8 bytes>}',
    },
    {
      name: 'UHUGEINT position with a 0-byte payload',
      type: 'STRUCT("big" UHUGEINT)',
      value: { big: new Uint8Array(0) },
      expected: '{"big":<0 bytes>}',
    },
    {
      name: 'UHUGEINT position with a 17-byte payload',
      type: 'STRUCT("big" UHUGEINT)',
      value: { big: new Uint8Array(17) },
      expected: '{"big":<17 bytes>}',
    },
    {
      name: 'type-blind UHUGEINT struct keeps the summary',
      value: { big: uhugeintBytes(TWO_TO_64) },
      expected: '{"big":<16 bytes>}',
    },
    {
      name: 'type-blind UHUGEINT list keeps the summary',
      value: [uhugeintBytes(TWO_TO_64)],
      expected: '[<16 bytes>]',
    },
  ])(
    'keeps the honest <N bytes> summary for untyped or non-UHUGEINT positions — $name',
    ({ type, value, expected }) => {
      const options = type === undefined ? undefined : { columnType: parseDuckDbType(type) }
      expect(formatNestedPreview(value, options)).toBe(expected)
    },
  )

  const typedCappedPrefix = `{"t":"2024-02-29T13:45:12.123456Z","d":"2024-02-29","tm":"13:45:12.123456","deep":{"t":"2024-02-29T13:45:12.123456Z"},"…`
  it.each<{
    name: string
    type: string
    value: unknown
    options?: { maxLength?: number; maxDepth?: number }
    expected: string
    repeat?: boolean
  }>([
    {
      name: 'length cap on a UHUGEINT leaf',
      type: 'STRUCT("big" UHUGEINT)',
      value: { big: uhugeintBytes(UHUGEINT_MAX) },
      options: { maxLength: 12 },
      expected: '{"big":3402…',
    },
    // The depth cap elides the leaf before any decode is attempted.
    {
      name: 'depth cap elides a UHUGEINT leaf before decode',
      type: 'STRUCT("a" UHUGEINT)',
      value: { a: { big: uhugeintBytes(TWO_TO_64) } },
      options: { maxDepth: 1 },
      expected: '{"a":…}',
    },
    {
      name: 'default depth cap elides a temporal leaf before decode',
      type: 'STRUCT("a" STRUCT("b" STRUCT("t" TIMESTAMP)))',
      value: { a: { b: { t: 1709214312123.456 } } },
      expected: '{"a":{"b":{"t":…}}}',
    },
    {
      name: 'one level of headroom decodes the deep temporal leaf',
      type: 'STRUCT("a" STRUCT("b" STRUCT("t" TIMESTAMP)))',
      value: { a: { b: { t: 1709214312123.456 } } },
      options: { maxDepth: 4 },
      expected: '{"a":{"b":{"t":"2024-02-29T13:45:12.123456Z"}}}',
    },
    // The typed prefix decodes and truncates at the cap; `pad` sits beyond the
    // 120-char cap, so its undeclared-key behavior is not observed here.
    {
      name: 'length cap applies to the typed render',
      type: 'STRUCT("t" TIMESTAMP, "d" DATE, "tm" TIME, "deep" STRUCT("t" TIMESTAMP))',
      value: {
        t: 1709214312123.456,
        d: 1709164800000,
        tm: 49512123456n,
        deep: { t: 1709214312123.456 },
        pad: 'x'.repeat(200),
      },
      expected: typedCappedPrefix,
      repeat: true,
    },
    {
      name: 'depth cap elides a temporal leaf before decode',
      type: 'STRUCT("a" STRUCT("t" TIMESTAMP))',
      value: { a: { t: 1709214312123.456 } },
      options: { maxDepth: 2 },
      expected: '{"a":{"t":…}}',
    },
  ])(
    'applies length and depth caps to the typed render — $name',
    ({ type, value, options, expected, repeat }) => {
      const parsed = { ...options, columnType: parseDuckDbType(type) }
      const rendered = formatNestedPreview(value, parsed)
      expect(rendered).toBe(expected)
      if (repeat === true) {
        expect(formatNestedPreview(value, parsed)).toBe(rendered)
      }
    },
  )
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
  it.each<{
    name: string
    type: string
    value: unknown
    expected: string
    scalarParity?: { field: string; label: string }
  }>([
    {
      name: 'struct children as scalar cell text, quoted',
      type: 'STRUCT("t" TIMESTAMP, "d" DATE, "tm" TIME)',
      value: { t: 1709214312123.456, d: 1709164800000, tm: 49512123456n },
      expected: '{"t":"2024-02-29T13:45:12.123456Z","d":"2024-02-29","tm":"13:45:12.123456"}',
      // The bytes inside the quotes are EXACTLY the scalar grid cell's text.
      scalarParity: { field: 't', label: 'TIMESTAMP' },
    },
    // The declared unit labels share the timestamp family; the fraction WIDTH
    // follows the value, exactly as the scalar path renders it.
    {
      name: 'TIMESTAMP_S leaf',
      type: 'STRUCT("s" TIMESTAMP_S)',
      value: { s: 1709214312000 },
      expected: '{"s":"2024-02-29T13:45:12Z"}',
    },
    {
      name: 'TIMESTAMP_MS leaf',
      type: 'STRUCT("ms" TIMESTAMP_MS)',
      value: { ms: 1709214312123 },
      expected: '{"ms":"2024-02-29T13:45:12.123Z"}',
    },
    {
      name: 'TIMESTAMP WITH TIME ZONE leaf',
      type: 'STRUCT("tz" TIMESTAMP WITH TIME ZONE)',
      value: { tz: 1709214312123.456 },
      expected: '{"tz":"2024-02-29T13:45:12.123456Z"}',
    },
    {
      name: 'temporal elements of a list',
      type: 'TIMESTAMP[]',
      value: [1709214312123.456, 1709164800000],
      expected: '["2024-02-29T13:45:12.123456Z","2024-02-29T00:00:00Z"]',
    },
    {
      name: 'list nested in a struct',
      type: 'STRUCT("dates" DATE[])',
      value: { dates: [1709164800000, 1709251200000] },
      expected: '{"dates":["2024-02-29","2024-03-01"]}',
    },
    {
      name: 'MAP value type applies to every own value',
      type: 'MAP(VARCHAR, TIMESTAMP)',
      value: { shifted: 1709214312123.456 },
      expected: '{"shifted":"2024-02-29T13:45:12.123456Z"}',
    },
    // A map's own keys are data: they stay keys and are never typed leaves.
    {
      name: 'MAP key stays a key',
      type: 'MAP(VARCHAR, TIMESTAMP)',
      value: { '2024-02-29': 1709214312123.456 },
      expected: '{"2024-02-29":"2024-02-29T13:45:12.123456Z"}',
    },
    {
      name: 'MAP value DECIMAL decodes',
      type: 'MAP(VARCHAR, DECIMAL(10,2))',
      value: { amount: decimalBytes(125n) },
      expected: '{"amount":1.25}',
    },
  ])(
    'renders declared temporal leaves as the scalar display text — $name',
    ({ type, value, expected, scalarParity }) => {
      const rendered = formatNestedPreview(value, { columnType: parseDuckDbType(type) })
      expect(rendered).toBe(expected)
      if (scalarParity !== undefined) {
        const record = value as Record<string, unknown>
        expect(rendered).toContain(
          `"${formatCell(record[scalarParity.field], scalarParity.label) as string}"`,
        )
      }
    },
  )

  it.each<{ name: string; type?: string; value: unknown; expected: string }>([
    // The value type is a container this module does not decode; no inference.
    {
      name: 'MAP with an unmodelled BLOB value type stays type-blind',
      type: 'MAP(VARCHAR, BLOB)',
      value: { b: new Uint8Array(4) },
      expected: '{"b":<4 bytes>}',
    },
    // An unknown parse (a future engine type) is equally "no declared type".
    {
      name: 'MAP with an unknown future value type stays type-blind',
      type: 'MAP(VARCHAR, WEIRD_FUTURE_TYPE)',
      value: { x: 1709214312123.456 },
      expected: '{"x":1709214312123.456}',
    },
    // The delivered float has already lost the sub-µs digits: raw, by rule.
    {
      name: 'nested TIMESTAMP_NS leaf stays raw',
      type: 'STRUCT("ns" TIMESTAMP_NS)',
      value: { ns: 1709214312123.4568 },
      expected: '{"ns":1709214312123.4568}',
    },
    {
      name: 'root TIMESTAMP_NS stays raw',
      type: 'TIMESTAMP_NS',
      value: 1709214312123.4568,
      expected: '1709214312123.4568',
    },
    {
      name: 'TIMESTAMP_NS list element stays raw',
      type: 'TIMESTAMP_NS[]',
      value: [1709214312123.4568],
      expected: '[1709214312123.4568]',
    },
    // A string at a declared temporal position is data, not a recoverable instant.
    {
      name: 'string at a timestamp position stays raw',
      type: 'STRUCT("x" TIMESTAMP)',
      value: { x: '2024-02-29 13:45:12' },
      expected: '{"x":"2024-02-29 13:45:12"}',
    },
    // A binary payload at a temporal position keeps the byte summary.
    {
      name: 'binary at a timestamp position keeps the byte summary',
      type: 'STRUCT("x" TIMESTAMP)',
      value: { x: new Uint8Array(4) },
      expected: '{"x":<4 bytes>}',
    },
    // A `Date` payload keeps the pre-existing defensive ISO render, untouched.
    {
      name: 'Date at a timestamp position keeps defensive ISO',
      type: 'STRUCT("x" TIMESTAMP)',
      value: { x: new Date('2025-03-01T10:00:00Z') },
      expected: '{"x":"2025-03-01T10:00:00.000Z"}',
    },
    // A non-integral DATE payload is a contradiction, never a truncated day.
    {
      name: 'non-integral DATE payload stays raw',
      type: 'STRUCT("d" DATE)',
      value: { d: 1709164800000.5 },
      expected: '{"d":1709164800000.5}',
    },
    // A time-of-day outside the day is not a time.
    {
      name: 'out-of-day TIME payload stays raw',
      type: 'STRUCT("tm" TIME)',
      value: { tm: 86400000000n },
      expected: '{"tm":86400000000}',
    },
    // The type-blind path keeps the raw render.
    {
      name: 'no declared type keeps the raw render',
      value: { t: 1709214312123.456, d: 1709164800000, tm: 49512123456n },
      expected: '{"t":1709214312123.456,"d":1709164800000,"tm":49512123456}',
    },
    // An `unknown` parsed kind is absence, not an error.
    {
      name: 'unknown FUTURE_TYPE keeps the raw render',
      type: 'STRUCT("t" FUTURE_TYPE)',
      value: { t: 1709214312123.456 },
      expected: '{"t":1709214312123.456}',
    },
  ])(
    'keeps the raw render on fail-soft and TIMESTAMP_NS positions — $name',
    ({ type, value, expected }) => {
      const options = type === undefined ? undefined : { columnType: parseDuckDbType(type) }
      expect(formatNestedPreview(value, options)).toBe(expected)
    },
  )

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
