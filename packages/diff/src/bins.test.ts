// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { binIndex, deriveBins } from './bins'

/**
 * Bin-derivation pins (checkpoint C1): cutpoints are side A's p50/p90/p95/p99
 * (documented), sorted ascending, deduplicated, `-0` normalized; bins are the
 * half-open intervals with exclusive upper edges and unbounded outers.
 * `deriveBins` is total over hostile stats (documented degradation).
 */

const stats = (q: {
  p50: number | null
  p90: number | null
  p95: number | null
  p99: number | null
}) => ({
  min: null,
  max: null,
  mean: null,
  stddev: null,
  quantiles: q,
})

describe('deriveBins — the documented convention', () => {
  const DERIVE_ROWS: readonly {
    readonly label: string
    readonly quantiles: {
      p50: number | null
      p90: number | null
      p95: number | null
      p99: number | null
    }
    readonly expected: readonly number[]
  }[] = [
    {
      label: 'derives ascending edges from the four quantile cutpoints',
      quantiles: { p50: 50, p90: 90, p95: 95, p99: 99 },
      expected: [50, 90, 95, 99],
    },
    {
      label: 'sorts hostile out-of-order quantiles ascending',
      quantiles: { p50: 95, p90: 50, p95: 99, p99: 90 },
      expected: [50, 90, 95, 99],
    },
    {
      label: 'collapses a constant/degenerate reference to one edge (two bins)',
      quantiles: { p50: 42, p90: 42, p95: 42, p99: 42 },
      expected: [42],
    },
    {
      label: 'skips null and non-finite cutpoints',
      quantiles: { p50: 10, p90: null, p95: Infinity, p99: 20 },
      expected: [10, 20],
    },
    {
      label: 'yields zero edges (one bin) when no cutpoint survives',
      quantiles: { p50: null, p90: null, p95: null, p99: null },
      expected: [],
    },
    {
      label: 'normalizes -0 cutpoints to +0',
      quantiles: { p50: -0, p90: 0, p95: 5, p99: 9 },
      expected: [0, 5, 9],
    },
  ]

  it.each(DERIVE_ROWS)('$label', ({ quantiles, expected }) => {
    const edges = deriveBins(stats(quantiles)).edges
    expect(edges).toEqual(expected)
    for (const edge of edges) expect(Object.is(edge, -0)).toBe(false)
  })

  it('is total over a hostile stats object (missing quantiles, non-number entries)', () => {
    expect(deriveBins(undefined as unknown as Parameters<typeof deriveBins>[0]).edges).toEqual([])
    expect(
      deriveBins({
        min: null,
        max: null,
        mean: null,
        stddev: null,
        quantiles: { p50: 'five', p90: 5, p95: NaN, p99: 9 } as unknown as never,
      }).edges,
    ).toEqual([5, 9])
  })
})

describe('binIndex — edge semantics (edges are exclusive upper bounds)', () => {
  const edges = [10, 20, 30, 40]

  const BIN_ROWS: readonly {
    readonly label: string
    readonly value: number
    readonly expected: number
    readonly edges?: readonly number[]
  }[] = [
    { label: 'below the first edge → first bin', value: 5, expected: 0 },
    { label: 'equal to an edge → upper bin', value: 10, expected: 1 },
    { label: 'between edges → containing bin', value: 15, expected: 1 },
    { label: 'equal to the second edge → upper bin', value: 20, expected: 2 },
    { label: 'between the third and fourth edge', value: 35, expected: 3 },
    { label: 'the last bin is unbounded above (at the top edge)', value: 40, expected: 4 },
    { label: 'the last bin is unbounded above (far above)', value: 40000, expected: 4 },
    { label: 'the last bin is unbounded above (Infinity)', value: Infinity, expected: 4 },
    { label: 'the first bin reaches to -Infinity', value: -Infinity, expected: 0 },
    { label: 'NaN classifies into the last bin (documented degenerate)', value: NaN, expected: 4 },
    {
      label: 'empty edges → a single bin covers everything',
      value: 7,
      expected: 0,
      edges: [],
    },
  ]

  it.each(BIN_ROWS)('$label', ({ edges: rowEdges, value, expected }) => {
    expect(binIndex(rowEdges ?? edges, value)).toBe(expected)
  })
})
