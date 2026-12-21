// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { scaleTopKBars } from './topk-bars'

/**
 * Pins for the categorical top-k bar scaling (m2-6): widths are relative to
 * the largest count (longest bar = full track), engine order is preserved,
 * and degenerate inputs degrade without throwing.
 */
describe('scaleTopKBars', () => {
  it.each<
    [
      string,
      Array<{ value: string; count: number }>,
      Array<{ value: string; count: number; fraction: number }>,
    ]
  >([
    [
      'scales each bar relative to the largest count',
      [
        { value: 'SG', count: 2 },
        { value: 'US', count: 2 },
        { value: 'DE', count: 1 },
      ],
      [
        { value: 'SG', count: 2, fraction: 1 },
        { value: 'US', count: 2, fraction: 1 },
        { value: 'DE', count: 1, fraction: 0.5 },
      ],
    ],
    [
      'a single entry spans the full track',
      [{ value: 'only', count: 7 }],
      [{ value: 'only', count: 7, fraction: 1 }],
    ],
    [
      'fractions stay in [0,1] for skewed counts',
      [
        { value: 'big', count: 1000 },
        { value: 'small', count: 1 },
      ],
      [
        { value: 'big', count: 1000, fraction: 1 },
        { value: 'small', count: 1, fraction: 0.001 },
      ],
    ],
  ])('%s', (_label, entries, expected) => {
    expect(scaleTopKBars(entries)).toEqual(expected)
  })

  it('preserves the engine’s count-descending / value-ascending order untouched', () => {
    const entries = [
      { value: 'a', count: 5 },
      { value: 'b', count: 3 },
      { value: 'c', count: 3 },
    ]
    expect(scaleTopKBars(entries).map((bar) => bar.value)).toEqual(['a', 'b', 'c'])
  })

  it('an empty top-k produces no bars', () => {
    expect(scaleTopKBars([])).toEqual([])
  })

  it('is defensive against all-zero counts (no division by zero, zero-width bars)', () => {
    expect(
      scaleTopKBars([
        { value: 'x', count: 0 },
        { value: 'y', count: 0 },
      ]),
    ).toEqual([
      { value: 'x', count: 0, fraction: 0 },
      { value: 'y', count: 0, fraction: 0 },
    ])
  })
})
