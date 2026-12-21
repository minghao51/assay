// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { MAX_RANGE_ROWS, validateRowWindow, type RowWindowValidation } from './range-window'

interface ValidWindowCase {
  readonly name: string
  readonly start: number
  readonly end: number
  readonly expected: RowWindowValidation
}

interface InvalidWindowCase {
  readonly name: string
  readonly start: unknown
  readonly end: unknown
  readonly reasonContains?: string
  readonly reasonTruthy?: boolean
}

describe('validateRowWindow (M1-4: visible-window sized range fetches)', () => {
  it.each([
    {
      name: 'accepts a well-formed window unchanged (0, 50)',
      start: 0,
      end: 50,
      expected: { valid: true, startRow: 0, endRow: 50, clamped: false },
    },
    {
      name: 'accepts a well-formed window unchanged (120, 180)',
      start: 120,
      end: 180,
      expected: { valid: true, startRow: 120, endRow: 180, clamped: false },
    },
    {
      name: 'accepts an empty window (schema-only fetch beyond the data end)',
      start: 10,
      end: 10,
      expected: { valid: true, startRow: 10, endRow: 10, clamped: false },
    },
    {
      name: 'clamps oversized windows to MAX_RANGE_ROWS instead of rejecting (0, 10_000_000)',
      start: 0,
      end: 10_000_000,
      expected: { valid: true, startRow: 0, endRow: MAX_RANGE_ROWS, clamped: true },
    },
    {
      // The clamp is relative to the start (OFFSET must stay intact).
      name: 'clamps oversized windows relative to the start offset (5000, 9000)',
      start: 5000,
      end: 9000,
      expected: { valid: true, startRow: 5000, endRow: 5000 + MAX_RANGE_ROWS, clamped: true },
    },
    {
      name: 'does not clamp a window exactly at the cap (0, MAX_RANGE_ROWS)',
      start: 0,
      end: MAX_RANGE_ROWS,
      expected: { valid: true, startRow: 0, endRow: MAX_RANGE_ROWS, clamped: false },
    },
    {
      name: 'clamps a window at MAX_SAFE_INTEGER with no reason',
      start: 0,
      end: Number.MAX_SAFE_INTEGER,
      expected: { valid: true, startRow: 0, endRow: MAX_RANGE_ROWS, clamped: true },
    },
  ] satisfies readonly ValidWindowCase[])('$name', ({ start, end, expected }) => {
    expect(validateRowWindow(start, end)).toEqual(expected)
  })

  it.each([
    { name: 'rejects a negative startRow (-1, 5)', start: -1, end: 5 },
    { name: 'rejects a negative endRow (0, -5)', start: 0, end: -5 },
    { name: 'rejects a non-integer startRow (1.5, 5)', start: 1.5, end: 5 },
    { name: 'rejects a non-integer endRow (0, 2.5)', start: 0, end: 2.5 },
    { name: 'rejects a NaN startRow (NaN, 5)', start: Number.NaN, end: 5 },
    {
      name: 'rejects an infinite startRow (Infinity, 5)',
      start: Number.POSITIVE_INFINITY,
      end: 5,
    },
    {
      name: 'rejects an unsafe endRow (0, MAX_SAFE_INTEGER + 1)',
      start: 0,
      end: Number.MAX_SAFE_INTEGER + 1,
    },
    // Non-numeric junk from across the boundary.
    { name: 'rejects a non-numeric string startRow ("0", 5)', start: '0', end: 5 },
    { name: 'rejects an undefined startRow (undefined, 5)', start: undefined, end: 5 },
    { name: 'rejects a null startRow (null, 5)', start: null, end: 5 },
    {
      name: 'rejects an inverted window (10, 5) with a reason naming endRow',
      start: 10,
      end: 5,
      reasonContains: 'endRow',
    },
    {
      name: 'rejects non-numeric junk ("x", 1) with a human-readable reason',
      start: 'x',
      end: 1,
      reasonTruthy: true,
    },
  ] satisfies readonly InvalidWindowCase[])(
    '$name',
    ({ start, end, reasonContains, reasonTruthy }) => {
      const result = validateRowWindow(start, end)
      expect(result.valid).toBe(false)
      if (!result.valid) {
        if (reasonContains !== undefined) expect(result.reason).toContain(reasonContains)
        if (reasonTruthy === true) expect(result.reason).toBeTruthy()
      }
    },
  )
})
