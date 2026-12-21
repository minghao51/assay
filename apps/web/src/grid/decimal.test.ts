// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { parseDuckDbType } from '../schema/parseType'
import { decodeDecimal128, formatDecimalForParsedType, formatUnscaledDecimal } from './decimal'

/**
 * Build a 16-byte little-endian two's-complement Arrow decimal128 payload —
 * exactly the byte layout `Vector.get()` hands over for `DECIMAL(p,s)` (and
 * Arrow's `HUGEINT` → `Decimal(38,0)` mapping).
 */
function decimalBytes(unscaled: bigint): Uint8Array {
  const bytes = new Uint8Array(16)
  let value = unscaled
  if (value < 0n) value += 1n << 128n
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number(value & 0xffn)
    value >>= 8n
  }
  return bytes
}

describe('formatDecimalForParsedType — the live decimal-like column path', () => {
  // Rows exercise the parsed type tree the grid and nested preview already hold
  // (q-1), including DECIMAL/NUMERIC precision+scale, the bare DECIMAL default,
  // HUGEINT, and every non-decimal or malformed shape.
  const cases: ReadonlyArray<{
    readonly name: string
    readonly value: unknown
    readonly type: string
    readonly expected: string | null
  }> = [
    {
      name: 'DECIMAL(10,2) decodes a 16-byte payload',
      value: decimalBytes(125n),
      type: 'DECIMAL(10,2)',
      expected: '1.25',
    },
    {
      name: 'DECIMAL(38, 9) tolerates whitespace and keeps the scale',
      value: decimalBytes(42n),
      type: 'DECIMAL(38, 9)',
      expected: '0.000000042',
    },
    {
      name: 'NUMERIC(5,0) has no fraction',
      value: decimalBytes(5n),
      type: 'NUMERIC(5,0)',
      expected: '5',
    },
    {
      name: 'lowercase decimal(10,2) is recognized',
      value: decimalBytes(125n),
      type: 'decimal(10,2)',
      expected: '1.25',
    },
    {
      name: 'bare DECIMAL uses the (18,3) default',
      value: decimalBytes(3000n),
      type: 'DECIMAL',
      expected: '3.000',
    },
    {
      name: 'bare NUMERIC uses the (18,3) default',
      value: decimalBytes(3000n),
      type: 'NUMERIC',
      expected: '3.000',
    },
    {
      name: 'HUGEINT is a signed scale-0 integer (positive)',
      value: decimalBytes(1n),
      type: 'HUGEINT',
      expected: '1',
    },
    {
      name: 'HUGEINT is a signed scale-0 integer (negative)',
      value: decimalBytes(-5n),
      type: 'HUGEINT',
      expected: '-5',
    },
    {
      name: 'a bigint payload is formatted at the declared scale',
      value: 12345n,
      type: 'DECIMAL(10,2)',
      expected: '123.45',
    },
    {
      name: 'UHUGEINT is unsigned and never sign-extended here',
      value: new Uint8Array(16),
      type: 'UHUGEINT',
      expected: null,
    },
    {
      name: 'BLOB is not decimal-like',
      value: new Uint8Array([1, 2, 3]),
      type: 'BLOB',
      expected: null,
    },
    {
      name: 'UUID is not decimal-like',
      value: '123e4567',
      type: 'UUID',
      expected: null,
    },
    {
      name: 'BIGINT is not decimal-like',
      value: decimalBytes(125n),
      type: 'BIGINT',
      expected: null,
    },
    {
      name: 'VARCHAR is not decimal-like',
      value: decimalBytes(125n),
      type: 'VARCHAR',
      expected: null,
    },
    {
      name: 'STRUCT is not a top-level decimal',
      value: decimalBytes(125n),
      type: 'STRUCT("a" DECIMAL(10,2))',
      expected: null,
    },
    {
      name: 'malformed type text never guesses',
      value: decimalBytes(125n),
      type: 'not a type at all',
      expected: null,
    },
    {
      name: 'a string value is an unrecognized shape',
      value: '52000.00',
      type: 'DECIMAL(10,2)',
      expected: null,
    },
    {
      name: 'null is an unrecognized shape',
      value: null,
      type: 'DECIMAL(10,2)',
      expected: null,
    },
  ]

  it.each(cases)('$name', ({ value, type, expected }) => {
    expect(formatDecimalForParsedType(value, parseDuckDbType(type))).toBe(expected)
  })
})

describe('decodeDecimal128 — exact, signed, offset-aware little-endian decode', () => {
  it('decodes zero with scale (no negative zero, full fraction)', () => {
    expect(decodeDecimal128(decimalBytes(0n), 2)).toBe('0.00')
    expect(decodeDecimal128(decimalBytes(0n), 0)).toBe('0')
  })

  it('decodes positive values with scale 0 and scale 2', () => {
    expect(decodeDecimal128(decimalBytes(42n), 0)).toBe('42')
    expect(decodeDecimal128(decimalBytes(5_200_000n), 2)).toBe('52000.00')
    expect(decodeDecimal128(decimalBytes(1_234_567n), 2)).toBe('12345.67')
  })

  it('decodes negative values (two\u2019s-complement sign extension)', () => {
    expect(decodeDecimal128(decimalBytes(-7n), 0)).toBe('-7')
    expect(decodeDecimal128(decimalBytes(-1_234_500n), 2)).toBe('-12345.00')
    expect(decodeDecimal128(decimalBytes(-1n), 2)).toBe('-0.01')
    // Sign bit set in the top byte: -2^127 must not decode as a huge positive.
    const minInt = decimalBytes(-(1n << 127n))
    expect(minInt[15]).toBe(0x80)
    expect(decodeDecimal128(minInt, 0)).toBe('-170141183460469231731687303715884105728')
  })

  it('pads leading zeros instead of dropping the leading fraction digit', () => {
    expect(decodeDecimal128(decimalBytes(5n), 2)).toBe('0.05')
    expect(formatUnscaledDecimal(5n, 4)).toBe('0.0005')
    expect(formatUnscaledDecimal(1_000n, 3)).toBe('1.000')
  })

  it('keeps large values beyond 2^53 exact (no float rounding)', () => {
    const large = 99_999_999_999_999_999_999_999_999_999_999_999_999n
    expect(decodeDecimal128(decimalBytes(large), 0)).toBe('99999999999999999999999999999999999999')
    const largeScaled = 12_345_678_901_234_567_890n
    expect(decodeDecimal128(decimalBytes(largeScaled), 2)).toBe('123456789012345678.90')
  })

  it('honors byteOffset (Arrow subarrays share the parent buffer)', () => {
    const parent = new Uint8Array(48)
    parent.set(decimalBytes(5_200_000n), 16)
    const view = new Uint8Array(parent.buffer, 16, 16)
    expect(decodeDecimal128(view, 2)).toBe('52000.00')
    // The real Arrow shape is a Uint32Array subclass; byte decoding must be
    // identical for it.
    const asUint32 = new Uint32Array(parent.buffer, 16, 4)
    expect(decodeDecimal128(asUint32, 2)).toBe('52000.00')
  })

  it('returns null for a non-128-bit payload rather than mis-decoding it', () => {
    expect(decodeDecimal128(new Uint8Array(8), 2)).toBeNull()
    expect(decodeDecimal128(new Uint8Array(0), 2)).toBeNull()
  })
})
