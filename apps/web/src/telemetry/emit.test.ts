// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from 'vitest'
import {
  diffRunOutcome,
  durationSince,
  exportOutcome,
  formatKindFromName,
  profileOutcome,
  reasonCodeFromError,
  targetFormat,
  validationOutcome,
} from './emit'

describe('value-free outcome mappings (design §3, ADR 0025)', () => {
  it('maps file extensions to the closed format enum', () => {
    expect(formatKindFromName('a.parquet')).toBe('parquet')
    expect(formatKindFromName('a.CSV')).toBe('csv')
    expect(formatKindFromName('a.ndjson')).toBe('jsonl')
    expect(formatKindFromName('a.json')).toBe('json')
    expect(formatKindFromName('a.arrow')).toBe('arrow')
    expect(formatKindFromName('a.txt')).toBe('unknown')
  })

  it('classifies open failures into the closed reason enum only', () => {
    expect(reasonCodeFromError(Object.assign(new Error('x'), { name: 'NotFoundError' }))).toBe(
      'not_found',
    )
    expect(reasonCodeFromError(Object.assign(new Error('x'), { name: 'NotAllowedError' }))).toBe(
      'permission_denied',
    )
    expect(reasonCodeFromError(Object.assign(new Error('x'), { name: 'EngineWorkerError' }))).toBe(
      'engine_error',
    )
    expect(reasonCodeFromError(new Error('/home/secret.parquet'))).toBe('unknown')
    expect(reasonCodeFromError('a string')).toBe('unknown')
  })

  // One fn × input table for the export-format identity map and both run-state
  // outcome maps; each row names itself so a failure identifies the case.
  const RUN_STATE_ROWS: readonly {
    readonly name: string
    readonly actual: () => string
    readonly expected: string
  }[] = [
    {
      name: 'targetFormat maps parquet to parquet',
      actual: () => targetFormat('parquet'),
      expected: 'parquet',
    },
    {
      name: 'targetFormat maps arrow to arrow',
      actual: () => targetFormat('arrow'),
      expected: 'arrow',
    },
    {
      name: 'validationOutcome maps a valid verdict to pass',
      actual: () => validationOutcome({ kind: 'verdict', report: { valid: true } }),
      expected: 'pass',
    },
    {
      name: 'validationOutcome maps an invalid verdict to fail',
      actual: () => validationOutcome({ kind: 'verdict', report: { valid: false } }),
      expected: 'fail',
    },
    {
      name: 'validationOutcome maps a failed run to error',
      actual: () => validationOutcome({ kind: 'failed' }),
      expected: 'error',
    },
    {
      name: 'validationOutcome maps binding-errors to error',
      actual: () => validationOutcome({ kind: 'binding-errors' }),
      expected: 'error',
    },
    {
      name: 'validationOutcome maps a cancelled run to aborted',
      actual: () => validationOutcome({ kind: 'cancelled' }),
      expected: 'aborted',
    },
    {
      name: 'diffRunOutcome maps an identical result to no_differences',
      actual: () => diffRunOutcome({ kind: 'result', report: { identical: true } }),
      expected: 'no_differences',
    },
    {
      name: 'diffRunOutcome maps a different result to differences',
      actual: () => diffRunOutcome({ kind: 'result', report: { identical: false } }),
      expected: 'differences',
    },
    {
      name: 'diffRunOutcome maps a failed run to error',
      actual: () => diffRunOutcome({ kind: 'failed' }),
      expected: 'error',
    },
    {
      name: 'diffRunOutcome maps a cancelled run to aborted',
      actual: () => diffRunOutcome({ kind: 'cancelled' }),
      expected: 'aborted',
    },
  ]

  it.each(RUN_STATE_ROWS)('$name', (row) => {
    expect(row.actual()).toBe(row.expected)
  })

  it('maps profile/export phases', () => {
    expect(profileOutcome('done')).toBe('success')
    expect(profileOutcome('error')).toBe('error')
    expect(exportOutcome('result')).toBe('success')
    expect(exportOutcome('cancelled')).toBe('cancelled')
    expect(exportOutcome('refused')).toBe('refused')
    expect(exportOutcome('error')).toBe('error')
  })

  it('measures a duration bucket from the elapsed time, defaulting to now', () => {
    // A non-zero start plus the default `now` argument: a reversed subtraction
    // or a dropped default lands in the wrong bucket.
    const now = vi.spyOn(Date, 'now').mockReturnValue(32_000)
    try {
      expect(durationSince(1_000)).toBe('30s_plus')
    } finally {
      now.mockRestore()
    }
    expect(durationSince(10_000, 10_010)).toBe('lt_50ms')
  })
})
