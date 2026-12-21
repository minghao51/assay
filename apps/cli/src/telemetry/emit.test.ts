// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  diffOutcome,
  durationSince,
  formatKindFromEngineFormat,
  osFamilyFromPlatform,
  reasonFromCliError,
  validationOutcome,
} from './emit'

describe('CLI value-free outcome mappings (design §3, ADR 0025)', () => {
  it.each([
    ['darwin', osFamilyFromPlatform, 'darwin', 'macos'],
    ['linux', osFamilyFromPlatform, 'linux', 'linux'],
    ['win32', osFamilyFromPlatform, 'win32', 'windows'],
    ['aix', osFamilyFromPlatform, 'aix', 'other'],
    ['parquet format', formatKindFromEngineFormat, 'parquet', 'parquet'],
    ['jsonl format', formatKindFromEngineFormat, 'jsonl', 'jsonl'],
    ['unknown format', formatKindFromEngineFormat, 'weird', 'unknown'],
  ] as const)('maps %s to the closed value-free enum', (_name, map, input, expected) => {
    expect(map(input)).toBe(expected)
  })

  it('classifies open failures into closed reason codes only', () => {
    expect(reasonFromCliError(new Error('dataset file not found: /home/u/x.parquet'))).toBe(
      'not_found',
    )
    expect(reasonFromCliError(new Error('dataset path is not a file: /x'))).toBe('unreadable')
    expect(
      reasonFromCliError(new Error("unsupported dataset format 'x.parquet' — supported: csv")),
    ).toBe('unsupported_format')
    expect(
      reasonFromCliError(new Error('the dataset could not be opened (parquet reader refused)')),
    ).toBe('engine_error')
    expect(reasonFromCliError(new Error('something else'))).toBe('unknown')
  })

  it.each([
    ['validationOutcome(true)', () => validationOutcome(true), 'pass'],
    ['validationOutcome(false)', () => validationOutcome(false), 'fail'],
    ['diffOutcome(true)', () => diffOutcome(true), 'no_differences'],
    ['diffOutcome(false)', () => diffOutcome(false), 'differences'],
    // Non-zero start: a reversed subtraction (start - finish) lands in a different bucket.
    ['durationSince(10_000, 10_010)', () => durationSince(10_000, 10_010), 'lt_50ms'],
    ['durationSince(1_000, 32_000)', () => durationSince(1_000, 32_000), '30s_plus'],
  ] as const)('%s maps to %s', (_name, actual, expected) => {
    expect(actual()).toBe(expected)
  })
})
