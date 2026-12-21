// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { roundForReport } from './rounding'

/**
 * The ONE documented report-rounding convention: half away from zero at 6
 * fractional digits, `-0` normalized, non-finite passthrough. `0` rounds to
 * `0` — the identity pin survives rounding (pinned here and in the report
 * identity tests). The digit count itself is not pinned separately: the
 * values below already fail if the convention drifts.
 */
describe('roundForReport — the documented convention', () => {
  const ROUNDING_ROWS: readonly {
    readonly label: string
    readonly input: number
    readonly expected: number
  }[] = [
    { label: '0.27465307216702745 → 0.274653', input: 0.27465307216702745, expected: 0.274653 },
    { label: '1.2345678 → 1.234568 (half away from zero)', input: 1.2345678, expected: 1.234568 },
    { label: '1.2345674 → 1.234567', input: 1.2345674, expected: 1.234567 },
    { label: '2.5000005e-6 → 3e-6 (half case, positive)', input: 2.5000005e-6, expected: 3e-6 },
    {
      label: '-2.5000005e-6 → -3e-6 (half case, negative: away from zero)',
      input: -2.5000005e-6,
      expected: -3e-6,
    },
    { label: '0 rounds to 0', input: 0, expected: 0 },
    { label: '-0 rounds to +0', input: -0, expected: 0 },
    { label: '-1e-9 collapses to exactly 0 (never -0)', input: -1e-9, expected: 0 },
    { label: '1e-9 collapses to exactly 0', input: 1e-9, expected: 0 },
  ]

  it.each(ROUNDING_ROWS)('rounds $label', ({ input, expected }) => {
    const out = roundForReport(input)
    expect(out).toBeCloseTo(expected, 12)
    expect(Object.is(out, -0)).toBe(false)
  })

  it('passes non-finite through (totality; model metrics are finite-or-null)', () => {
    expect(roundForReport(Infinity)).toBe(Infinity)
    expect(roundForReport(-Infinity)).toBe(-Infinity)
    expect(roundForReport(NaN)).toBeNaN()
  })

  it('does not lose huge magnitudes to the scaling step', () => {
    expect(roundForReport(1e300)).toBe(1e300)
  })
})
