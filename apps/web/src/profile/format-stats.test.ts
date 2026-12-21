// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { formatStat, quantileStripLabel, topKChartLabel } from './format-stats'

/**
 * Pins for the profile panel's text layer (m2-6 + ux-3): null statistics
 * render as '—' (never faked as a value), numbers render display-rounded to
 * six significant digits (pure, locale-free, e2e-stable) while the exact
 * double stays in the JSON/CLI envelopes, and the chart accessible names
 * carry the complete data as a text alternative.
 */
describe('formatStat', () => {
  it.each<[string, number | null | undefined, string]>([
    ['null renders as the missing-stat dash', null, '—'],
    ['undefined renders as the missing-stat dash', undefined, '—'],
    ['0', 0, '0'],
    ['-0 renders as 0 (never "-0")', -0, '0'],
    ['48000', 48000, '48000'],
    ['4.6', 4.6, '4.6'],
    // The audit's raw-float offenders (UX-5): rounded to six significant
    // digits, never the full double text.
    ['1.5811388300841898', 1.5811388300841898, '1.58114'],
    ['1.6329931618554474', 1.6329931618554474, '1.63299'],
    ['955.0500000000002', 955.0500000000002, '955.05'],
    ['11972.189997378648', 11972.189997378648, '11972.2'],
    ['-12.5', -12.5, '-12.5'],
    // The rounding rule stays total: non-finite values pass through.
    ['Infinity', Number.POSITIVE_INFINITY, 'Infinity'],
    ['NaN', Number.NaN, 'NaN'],
  ])('display-rounds %s', (_label, input, expected) => {
    expect(formatStat(input)).toBe(expected)
  })
})

describe('topKChartLabel — accessible name / text alternative of the top-k bar chart', () => {
  it.each<[string, string, Array<{ value: string; count: number }>, number, string]>([
    [
      'lists every bar as value+count with the distinct-value context',
      'country',
      [
        { value: 'SG', count: 2 },
        { value: 'US', count: 2 },
        { value: 'DE', count: 1 },
      ],
      3,
      'Bar chart of top values in column country: SG 2, US 2, DE 1 (3 of 3 distinct non-null values shown)',
    ],
    [
      'states how much of the cardinality the top-k covers (k < distinct)',
      'bucket',
      Array.from({ length: 10 }, (_, index) => ({ value: String(index), count: 10 })),
      100,
      'Bar chart of top values in column bucket: 0 10, 1 10, 2 10, 3 10, 4 10, 5 10, 6 10, 7 10, 8 10, 9 10 (10 of 100 distinct non-null values shown)',
    ],
    [
      'renders an empty top-k honestly (zero shown)',
      'ghost',
      [],
      0,
      'Bar chart of top values in column ghost:  (0 of 0 distinct non-null values shown)',
    ],
  ])('%s', (_label, column, topK, distinct, expected) => {
    expect(topKChartLabel(column, topK, distinct)).toBe(expected)
  })
})

describe('quantileStripLabel — accessible name / text alternative of the quantile strip', () => {
  it.each<[string, string, Parameters<typeof quantileStripLabel>[1], string]>([
    [
      'carries every boundary value in order',
      'income',
      {
        min: 48000,
        max: 75000,
        mean: 59000,
        stddev: 11972.189997378648,
        quantiles: { p50: 56500, p90: 70800, p95: 72900, p99: 74580 },
      },
      'Quantile distribution of column income: min 48000, p50 56500, p90 70800, p95 72900, p99 74580, max 75000',
    ],
    [
      'uses the missing-stat dash for null boundaries (all-null column)',
      'void',
      {
        min: null,
        max: null,
        mean: null,
        stddev: null,
        quantiles: { p50: null, p90: null, p95: null, p99: null },
      },
      'Quantile distribution of column void: min —, p50 —, p90 —, p95 —, p99 —, max —',
    ],
  ])('%s', (_label, column, stats, expected) => {
    expect(quantileStripLabel(column, stats)).toBe(expected)
  })
})
