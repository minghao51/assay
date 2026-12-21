// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  bucketColumnCount,
  bucketDuration,
  bucketFindingCount,
  bucketRowCount,
  bucketSize,
} from './index.js'

const MIB = 1024 * 1024
const GIB = 1024 * 1024 * 1024

interface BucketCase {
  readonly name: string
  readonly classify: (value: number) => string
  readonly input: number
  readonly expected: string
}

const BUCKET_CASES: readonly BucketCase[] = [
  { name: 'size 0 -> empty', classify: bucketSize, input: 0, expected: 'empty' },
  { name: 'size -1 -> empty', classify: bucketSize, input: -1, expected: 'empty' },
  { name: 'size NaN -> empty', classify: bucketSize, input: Number.NaN, expected: 'empty' },
  { name: 'size 1 -> lt_1mb', classify: bucketSize, input: 1, expected: 'lt_1mb' },
  {
    name: 'size 1MiB-1 -> lt_1mb',
    classify: bucketSize,
    input: MIB - 1,
    expected: 'lt_1mb',
  },
  { name: 'size 1MiB -> 1mb_10mb', classify: bucketSize, input: MIB, expected: '1mb_10mb' },
  {
    name: 'size 10MiB-1 -> 1mb_10mb',
    classify: bucketSize,
    input: 10 * MIB - 1,
    expected: '1mb_10mb',
  },
  {
    name: 'size 10MiB -> 10mb_100mb',
    classify: bucketSize,
    input: 10 * MIB,
    expected: '10mb_100mb',
  },
  {
    name: 'size 100MiB -> 100mb_1gb',
    classify: bucketSize,
    input: 100 * MIB,
    expected: '100mb_1gb',
  },
  { name: 'size 1GiB -> 1gb_10gb', classify: bucketSize, input: GIB, expected: '1gb_10gb' },
  {
    name: 'size 10GiB -> gt_10gb',
    classify: bucketSize,
    input: 10 * GIB,
    expected: 'gt_10gb',
  },

  { name: 'rows 0 -> zero', classify: bucketRowCount, input: 0, expected: 'zero' },
  { name: 'rows -3 -> zero', classify: bucketRowCount, input: -3, expected: 'zero' },
  { name: 'rows NaN -> zero', classify: bucketRowCount, input: Number.NaN, expected: 'zero' },
  { name: 'rows 1 -> 1_1k', classify: bucketRowCount, input: 1, expected: '1_1k' },
  { name: 'rows 999 -> 1_1k', classify: bucketRowCount, input: 999, expected: '1_1k' },
  { name: 'rows 1000 -> 1k_100k', classify: bucketRowCount, input: 1_000, expected: '1k_100k' },
  { name: 'rows 99999 -> 1k_100k', classify: bucketRowCount, input: 99_999, expected: '1k_100k' },
  {
    name: 'rows 100000 -> 100k_1m',
    classify: bucketRowCount,
    input: 100_000,
    expected: '100k_1m',
  },
  {
    name: 'rows 999999 -> 100k_1m',
    classify: bucketRowCount,
    input: 999_999,
    expected: '100k_1m',
  },
  {
    name: 'rows 1000000 -> 1m_10m',
    classify: bucketRowCount,
    input: 1_000_000,
    expected: '1m_10m',
  },
  {
    name: 'rows 9999999 -> 1m_10m',
    classify: bucketRowCount,
    input: 9_999_999,
    expected: '1m_10m',
  },
  {
    name: 'rows 10000000 -> 10m_plus',
    classify: bucketRowCount,
    input: 10_000_000,
    expected: '10m_plus',
  },

  { name: 'columns 0 -> zero', classify: bucketColumnCount, input: 0, expected: 'zero' },
  { name: 'columns 1 -> 1_10', classify: bucketColumnCount, input: 1, expected: '1_10' },
  { name: 'columns 10 -> 1_10', classify: bucketColumnCount, input: 10, expected: '1_10' },
  { name: 'columns 11 -> 11_50', classify: bucketColumnCount, input: 11, expected: '11_50' },
  { name: 'columns 50 -> 11_50', classify: bucketColumnCount, input: 50, expected: '11_50' },
  { name: 'columns 51 -> 51_200', classify: bucketColumnCount, input: 51, expected: '51_200' },
  { name: 'columns 200 -> 51_200', classify: bucketColumnCount, input: 200, expected: '51_200' },
  {
    name: 'columns 201 -> 200_plus',
    classify: bucketColumnCount,
    input: 201,
    expected: '200_plus',
  },

  { name: 'findings 0 -> zero', classify: bucketFindingCount, input: 0, expected: 'zero' },
  { name: 'findings 1 -> 1_10', classify: bucketFindingCount, input: 1, expected: '1_10' },
  { name: 'findings 10 -> 1_10', classify: bucketFindingCount, input: 10, expected: '1_10' },
  { name: 'findings 11 -> 11_100', classify: bucketFindingCount, input: 11, expected: '11_100' },
  { name: 'findings 100 -> 11_100', classify: bucketFindingCount, input: 100, expected: '11_100' },
  { name: 'findings 101 -> 101_1k', classify: bucketFindingCount, input: 101, expected: '101_1k' },
  {
    name: 'findings 1000 -> 101_1k',
    classify: bucketFindingCount,
    input: 1_000,
    expected: '101_1k',
  },
  {
    name: 'findings 1001 -> 1k_plus',
    classify: bucketFindingCount,
    input: 1_001,
    expected: '1k_plus',
  },

  { name: 'duration 0 -> lt_50ms', classify: bucketDuration, input: 0, expected: 'lt_50ms' },
  { name: 'duration 49 -> lt_50ms', classify: bucketDuration, input: 49, expected: 'lt_50ms' },
  {
    name: 'duration 50 -> 50ms_200ms',
    classify: bucketDuration,
    input: 50,
    expected: '50ms_200ms',
  },
  {
    name: 'duration 199 -> 50ms_200ms',
    classify: bucketDuration,
    input: 199,
    expected: '50ms_200ms',
  },
  {
    name: 'duration 200 -> 200ms_1s',
    classify: bucketDuration,
    input: 200,
    expected: '200ms_1s',
  },
  {
    name: 'duration 999 -> 200ms_1s',
    classify: bucketDuration,
    input: 999,
    expected: '200ms_1s',
  },
  { name: 'duration 1000 -> 1s_5s', classify: bucketDuration, input: 1_000, expected: '1s_5s' },
  { name: 'duration 4999 -> 1s_5s', classify: bucketDuration, input: 4_999, expected: '1s_5s' },
  {
    name: 'duration 5000 -> 5s_30s',
    classify: bucketDuration,
    input: 5_000,
    expected: '5s_30s',
  },
  {
    name: 'duration 29999 -> 5s_30s',
    classify: bucketDuration,
    input: 29_999,
    expected: '5s_30s',
  },
  {
    name: 'duration 30000 -> 30s_plus',
    classify: bucketDuration,
    input: 30_000,
    expected: '30s_plus',
  },
  {
    name: 'duration NaN -> lt_50ms',
    classify: bucketDuration,
    input: Number.NaN,
    expected: 'lt_50ms',
  },
]

describe('bucket classifiers (design §3.4/§3.6–§3.10)', () => {
  it.each(BUCKET_CASES)('classifies $name', ({ classify, input, expected }) => {
    expect(classify(input)).toBe(expected)
  })
})
