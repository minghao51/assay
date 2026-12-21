// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  JENSEN_SHANNON_MAX,
  jensenShannon,
  newCategories,
  psi,
  totalVariation,
  vanishedCategories,
} from './divergence'
import type { CategoricalTopKEntry } from './profile'

/**
 * Divergence pins (checkpoint C1). Golden values are hand-derived:
 *
 * - PSI([.5,.5]‖[.25,.75]) = .25·ln 2 + .25·ln(3/2) = 0.274653072167…
 * - J-S([.5,.5],[.25,.75]): M = (.375,.625); ½·KL(A‖M) + ½·KL(B‖M)
 *   = ½(.5·ln(4/3) + .5·ln(.8)) + ½(.25·ln(2/3) + .75·ln(1.2))
 *   = 0.033822075568605205
 * - TV(A=[x:.6,y:.4], B=[y:.5]) over top-k∪{other} = ½(.6+.1+.5) = 0.6
 *
 * The PSI directionality is honest: the Σ(a−b)ln(a/b) form is the
 * *symmetrized* (Jeffreys) KL — on fixed bins it is formally symmetric
 * (pinned to 12 decimals). The documented asymmetry lives in the bins:
 * reports always bin by side A (bin choice is owned by `distributionDeltas`,
 * which carries side A's cutpoints on every delta), not in this module.
 * J-S is symmetric by construction; TV is symmetric.
 */

describe('psi — goldens and conventions', () => {
  it('matches the hand-derived golden (natural log, nats)', () => {
    expect(psi([10], [50, 50], [25, 75])).toBeCloseTo(0.27465307216702745, 12)
  })

  it('is exactly 0 for identical count vectors and symmetric on fixed bins (Jeffreys form)', () => {
    // identity pin: no epsilon/residual at identical histograms
    expect(psi([10], [30, 70], [30, 70])).toBe(0)
    expect(psi([1, 2, 3], [5, 0, 5, 7], [5, 0, 5, 7])).toBe(0)
    // symmetry (Jeffreys form) — pinned to rounding
    const forward = psi([10], [50, 50], [25, 75])
    const swapped = psi([10], [25, 75], [50, 50])
    if (forward === null || swapped === null) throw new Error('unreachable: valid histograms')
    expect(forward).toBeCloseTo(swapped, 12)
  })

  it('substitutes the documented epsilon for a one-sided zero bin; a both-zero bin contributes exactly 0', () => {
    // A has no mass in bin 0 → its share becomes 1e-6; b = (.5, .5):
    // term0 = (1e-6 − .5)·ln(1e-6/.5); term1 = (1 − .5)·ln(1/.5)
    // hand-derived golden: 6.90774215661876 (not recomputed with the formula)
    expect(psi([10], [0, 100], [100, 100])).toBeCloseTo(6.90774215661876, 12)
    // a bin where both sides are 0 has no mass to compare → no epsilon
    expect(psi([10, 20], [10, 0, 90], [10, 0, 90])).toBe(0)
    expect(psi([10], [0, 100], [0, 50])).toBeCloseTo(0, 12) // both-zero bin 0
  })

  it('is non-negative and finite wherever defined', () => {
    // 2·(.01 − .99)·ln(.01/.99) = 1.96·ln(99) ≈ 9.0064
    const value = psi([10], [1, 99], [99, 1]) as number
    expect(value).toBeGreaterThanOrEqual(0)
    expect(Number.isFinite(value)).toBe(true)
  })
})

describe('jensenShannon — goldens and conventions', () => {
  it('matches the hand-derived golden (nats)', () => {
    expect(jensenShannon([10], [50, 50], [25, 75])).toBeCloseTo(0.033822075568605205, 12)
  })

  it('is exactly 0 for identical count vectors (identity pin)', () => {
    expect(jensenShannon([10], [5, 5], [5, 5])).toBe(0)
  })

  it('is symmetric by construction (pinned)', () => {
    expect(jensenShannon([10], [50, 50], [25, 75])).toBeCloseTo(
      jensenShannon([10], [25, 75], [50, 50]) as number,
      12,
    )
  })

  it('is bounded by ln 2 with no epsilon machinery', () => {
    // disjoint supports realise the maximum ½·ln 2 + ½·ln 2 = ln 2 (nats)
    expect(jensenShannon([10], [100, 0], [0, 100])).toBeCloseTo(Math.LN2, 12)
    // overlapping supports stay strictly inside the bound
    const overlap = jensenShannon([10], [50, 50], [25, 75]) as number
    expect(overlap).toBeGreaterThan(0)
    expect(overlap).toBeLessThan(JENSEN_SHANNON_MAX)
  })
})

describe('totalVariation — goldens and conventions', () => {
  it('matches the hand-derived top-k∪other golden', () => {
    // A: x .6, y .4, other 0 · B: y .5, other .5 → ½(.6 + .1 + .5) = 0.6
    expect(
      totalVariation(
        [
          { value: 'x', count: 60 },
          { value: 'y', count: 40 },
        ],
        100,
        [{ value: 'y', count: 50 }],
        100,
      ),
    ).toBeCloseTo(0.6, 12)
  })

  it('is exactly 0 for identical summaries and symmetric (pinned)', () => {
    expect(totalVariation([{ value: 'x', count: 3 }], 10, [{ value: 'x', count: 3 }], 10)).toBe(0)
    const a = [
      { value: 'x', count: 60 },
      { value: 'y', count: 40 },
    ]
    const b = [{ value: 'y', count: 50 }]
    expect(totalVariation(a, 100, b, 100)).toBeCloseTo(totalVariation(b, 100, a, 100) as number, 12)
  })

  it('is bounded by [0, 1]', () => {
    expect(totalVariation([{ value: 'x', count: 10 }], 10, [{ value: 'y', count: 10 }], 10)).toBe(1)
    // disjoint supports (including the pooled other): the maximal distance
    expect(totalVariation([{ value: 'x', count: 10 }], 10, [], 10)).toBe(1)
  })

  it('treats prototype-spelling values as inert strings', () => {
    expect(
      totalVariation(
        [{ value: '__proto__', count: 10 }],
        10,
        [{ value: '__proto__', count: 4 }],
        10,
      ),
    ).toBeCloseTo(0.6, 12)
  })
})

describe('null (documented undefined) on malformed vectors and input', () => {
  const NULL_ROWS: readonly { readonly label: string; readonly run: () => unknown }[] = [
    // psi guards
    { label: 'psi: length mismatch', run: () => psi([10], [50], [25, 75]) },
    { label: 'psi: negative count', run: () => psi([10], [-1, 101], [25, 75]) },
    { label: 'psi: empty side', run: () => psi([10], [0, 0], [25, 75]) },
    { label: 'psi: non-finite count', run: () => psi([10], [NaN, 100], [25, 75]) },
    { label: 'psi: non-finite total', run: () => psi([10], [Infinity, 0], [25, 75]) },
    {
      label: 'psi: non-array count vector',
      run: () => psi('nope' as unknown as number[], [50, 50], [25, 75]),
    },
    { label: 'psi: non-finite edge', run: () => psi([NaN], [50, 50], [25, 75]) },
    // jensenShannon guards
    { label: 'jensenShannon: length mismatch', run: () => jensenShannon([10], [50], [25, 75]) },
    { label: 'jensenShannon: empty side', run: () => jensenShannon([10], [0, 0], [25, 75]) },
    {
      label: 'jensenShannon: non-finite count',
      run: () => jensenShannon([10], [NaN, 100], [25, 75]),
    },
    // totalVariation guards
    {
      label: 'totalVariation: empty side',
      run: () => totalVariation([{ value: 'x', count: 60 }], 0, [{ value: 'y', count: 5 }], 10),
    },
    {
      label: 'totalVariation: counts exceed non-null mass',
      run: () => totalVariation([{ value: 'x', count: 6 }], 5, [{ value: 'y', count: 5 }], 10),
    },
    {
      label: 'totalVariation: duplicate value',
      run: () =>
        totalVariation(
          [
            { value: 'x', count: 2 },
            { value: 'x', count: 3 },
          ],
          100,
          [],
          10,
        ),
    },
    {
      label: 'totalVariation: non-string value',
      run: () => totalVariation([{ value: 5, count: 2 }] as never, 10, [], 10),
    },
    {
      label: 'totalVariation: negative count',
      run: () => totalVariation([{ value: 'x', count: -1 }], 10, [], 10),
    },
    {
      label: 'totalVariation: non-integer mass',
      run: () => totalVariation([], 10.5, [], 10),
    },
  ]

  it.each(NULL_ROWS)('$label → null', ({ run }) => {
    expect(run()).toBeNull()
  })
})

describe('new/vanished categories — relative to A, documented order', () => {
  const topKA = [
    { value: 'x', count: 60 },
    { value: 'y', count: 40 },
  ]
  const topKB = [
    { value: 'y', count: 70 },
    { value: 'z', count: 20 },
    { value: 'x', count: 10 },
  ]

  const CATEGORY_ROWS: readonly {
    readonly label: string
    readonly run: () => readonly (readonly CategoricalTopKEntry[])[]
    readonly expected: readonly (readonly CategoricalTopKEntry[])[]
  }[] = [
    {
      label: 'new = in B’s top-k, absent from A’s (B’s order)',
      run: () => [newCategories(topKA, topKB)],
      expected: [[{ value: 'z', count: 20 }]],
    },
    {
      label: 'vanished = in A’s top-k, absent from B’s (A’s order)',
      run: () => [vanishedCategories(topKA, topKB), vanishedCategories(topKB, topKA)],
      expected: [[], [{ value: 'z', count: 20 }]],
    },
    {
      label: 'identity: neither list has entries',
      run: () => [newCategories(topKA, topKA), vanishedCategories(topKA, topKA)],
      expected: [[], []],
    },
    {
      label: 'prototype-spelling values participate as plain strings',
      run: () => [
        newCategories([{ value: '__proto__', count: 1 }], [{ value: 'toString', count: 1 }]),
      ],
      expected: [[{ value: 'toString', count: 1 }]],
    },
  ]

  it.each(CATEGORY_ROWS)('$label', ({ run, expected }) => {
    expect(run()).toEqual(expected)
  })
})
