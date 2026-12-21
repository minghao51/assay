// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Unit tests for the m5-4 report model (pure half): the severity ordering
 * clauses, the canonical text renderings, the report builder's defensive
 * degradation, and renderer byte-determinism (same input ⇒ identical bytes).
 * The full-pipeline byte pins live in the integration tests.
 */
import { describe, expect, it } from 'vitest'
import {
  buildValidationReport,
  compareReportRules,
  displayRowKey,
  exportRowKey,
  renderHumanReport,
  renderJsonReport,
  ruleLabel,
  sampleValueText,
} from './report.js'
import type { ReportMeta, ValidationReportRow } from './report.js'
import { readCliVersion } from './version.js'
import type { EngineValidationPlan, EngineValidationResult } from '@assay/engine-duckdb/node'

/** A report row with only the ordering-relevant fields set. */
function row(overrides: Partial<ValidationReportRow>): ValidationReportRow {
  return {
    ruleId: 'columns[0].required',
    column: 'id',
    kind: 'required',
    label: ruleLabel('required'),
    failCount: 0,
    failPercent: 0,
    failing: false,
    outcome: 'row-samples',
    samples: [],
    samplesComplete: true,
    ...overrides,
  }
}

const META: ReportMeta = {
  contractName: 'c',
  contractVersion: 1,
  datasetName: 'd.csv',
  format: 'csv',
  sampleLimitRequested: 20,
  sampleLimitEffective: 20,
}

/** A two-rule plan fixture shared by the builder + renderer tests. */
const plan: EngineValidationPlan = {
  planKind: 'assay-validation-plan',
  planVersion: 1,
  contractName: 'c',
  contractVersion: 1,
  relation: 'r',
  sampleLimit: 20,
  rules: [
    {
      ruleId: 'columns[0].min',
      path: 'columns[0].min',
      kind: 'min',
      column: 'amount',
      outcome: 'row-samples',
      sql: 'SELECT 1',
    },
    {
      ruleId: 'dataset.max-rows',
      path: 'dataset.max-rows',
      kind: 'max-rows',
      column: null,
      outcome: 'dataset-fact',
      sql: 'SELECT 1',
    },
  ],
  summarySql: 'SELECT 1',
}

describe('severity ordering (the documented m5-3 clauses)', () => {
  it.each([
    [
      'clause 1: failing rules sort before passing rules',
      row({ failCount: 1, failPercent: 1, failing: true }),
      row({}),
      -1,
    ],
    [
      'clause 2: dataset facts sort before row rules within the passing group',
      row({ outcome: 'dataset-fact' }),
      row({ outcome: 'row-samples' }),
      -1,
    ],
    [
      'clause 2: a failing fact with a lower percent still precedes a failing row rule',
      row({ outcome: 'dataset-fact', failCount: 1, failPercent: 1, failing: true }),
      row({ outcome: 'row-samples', failCount: 99, failPercent: 99, failing: true }),
      -1,
    ],
    [
      'clause 3: higher frozen failPercent sorts first',
      row({ failCount: 9, failPercent: 50, failing: true }),
      row({ failCount: 2, failPercent: 10, failing: true }),
      -1,
    ],
    [
      'clause 4: ruleId ascending (code-unit order) is the total tiebreak',
      row({ ruleId: 'columns[1].allowed-values' }),
      row({ ruleId: 'columns[1].required' }),
      -1,
    ],
    [
      'clause 4: ruleId ascending tiebreaks dataset facts too',
      row({ ruleId: 'dataset.max-rows', outcome: 'dataset-fact' }),
      row({ ruleId: 'dataset.min-rows', outcome: 'dataset-fact' }),
      -1,
    ],
    [
      'clause 4: a rule compares reflexive-equal to itself',
      row({ ruleId: 'columns[1].allowed-values' }),
      row({ ruleId: 'columns[1].allowed-values' }),
      0,
    ],
  ])('%s', (_name, first, second, expectedSign) => {
    const comparison = compareReportRules(first, second)
    expect(Math.sign(comparison)).toBe(expectedSign)
    if (expectedSign !== 0) expect(Math.sign(compareReportRules(second, first))).toBe(-expectedSign)
  })
})

describe('canonical text renderings', () => {
  it('sampleValueText: NULL is explicit, strings verbatim, booleans spelled, numbers shortest', () => {
    expect(sampleValueText(null)).toBe('NULL')
    expect(sampleValueText('')).toBe('')
    expect(sampleValueText('it\'s "quoted"')).toBe('it\'s "quoted"')
    expect(sampleValueText(true)).toBe('true')
    expect(sampleValueText(false)).toBe('false')
    expect(sampleValueText(0.5)).toBe('0.5')
    expect(sampleValueText(-120)).toBe('-120')
  })

  it('row keys: the anchor token is never rendered (display + export forms)', () => {
    expect(displayRowKey('base:#12')).toBe('base #12')
    expect(displayRowKey('base:anchor-v9#0')).toBe('base #0')
    expect(displayRowKey('ins:anchor#3')).toBe('insert #3')
    expect(displayRowKey('not-a-key')).toBe('unknown row')
    expect(exportRowKey('base:#12')).toBe('base:12')
    expect(exportRowKey('ins:anchor#3')).toBe('insert:3')
    expect(exportRowKey('not-a-key')).toBe('unknown')
  })

  it.each([
    ['declared-type', 'Declared type'],
    ['required', 'Required (no NULLs)'],
    ['unique', 'Unique values'],
    ['min', 'Minimum bound'],
    ['max', 'Maximum bound'],
    ['allowed-values', 'Allowed values'],
    ['regex', 'Pattern (RE2 full match)'],
    ['max-null-share', 'Maximum NULL share'],
    ['min-distinct-share', 'Minimum distinct share'],
    ['min-rows', 'Minimum row count'],
    ['max-rows', 'Maximum row count'],
    ['mystery', 'Rule'],
  ] as const)('ruleLabel: %s -> %s (unknown degrades to Rule)', (kind, label) => {
    expect(ruleLabel(kind)).toBe(label)
  })
})

describe('buildValidationReport', () => {
  it('joins plan attribution onto results and severity-orders the rows', () => {
    const result: EngineValidationResult = {
      valid: false,
      rowCount: 10,
      rules: [
        // Input order is deliberately unsorted: the passing dataset fact is
        // first and the failing row rule second, so only the severity
        // comparator produces the documented failing-first output order.
        {
          ruleId: 'dataset.max-rows',
          outcome: 'dataset-fact',
          failCount: 0,
          failPercent: 0,
          sampleFailures: [],
        },
        {
          ruleId: 'columns[0].min',
          outcome: 'row-samples',
          failCount: 2,
          failPercent: 20,
          sampleFailures: [],
        },
      ],
    }
    const report = buildValidationReport(plan, result)
    expect(report.valid).toBe(false)
    expect(report.rowCount).toBe(10)
    expect(report.rows.map((row) => row.ruleId)).toEqual(['columns[0].min', 'dataset.max-rows'])
    expect(report.rows[0]).toMatchObject({
      column: 'amount',
      kind: 'min',
      label: 'Minimum bound',
      outcome: 'row-samples',
      failing: true,
      // The fixture result carries NO samples: the bounded-set gate reads
      // partial — exactly the honesty it exists for.
      samplesComplete: false,
    })
    expect(report.rows[1]).toMatchObject({ column: null, outcome: 'dataset-fact', failing: false })
  })

  it.each([
    ['marks partial when the failure count exceeds the returned samples', 110, false],
    ['marks complete when the failure count equals the returned samples', 2, true],
  ] as const)('%s', (_name, failCount, expectedComplete) => {
    const result: EngineValidationResult = {
      valid: false,
      rowCount: 100,
      rules: [
        {
          ruleId: 'columns[0].min',
          outcome: 'row-samples',
          failCount,
          failPercent: 92,
          sampleFailures: [
            { rowKey: 'base:#0', value: -1 },
            { rowKey: 'base:#1', value: -2 },
          ],
        },
      ],
    }
    const report = buildValidationReport(plan, result)
    expect(report.rows[0]?.samplesComplete).toBe(expectedComplete)
  })

  it('a FAILING dataset-fact is sample-complete with zero samples (facts never carry rows, m5-4)', () => {
    // `dataset.min-rows ≥ 1` over an empty dataset fails as an honest fact
    // violation (the m5-4 guard refinement made the shape reachable). Its
    // sample list is empty BY CONTRACT — the bounded-set gate must read
    // that as complete, never render a "… N more failures not shown" line
    // for samples that cannot exist.
    const result: EngineValidationResult = {
      valid: false,
      rowCount: 0,
      rules: [
        {
          ruleId: 'dataset.max-rows',
          outcome: 'dataset-fact',
          failCount: 1,
          failPercent: 0,
          sampleFailures: [],
        },
      ],
    }
    const report = buildValidationReport(plan, result)
    expect(report.rows[0]).toMatchObject({
      ruleId: 'dataset.max-rows',
      outcome: 'dataset-fact',
      failing: true,
      samplesComplete: true,
    })
    const rendered = renderHumanReport(report, META)
    expect(rendered).toContain('FAIL dataset.max-rows — Maximum row count — 1 of 0 rows (0%)')
    expect(rendered).not.toContain('more failures not shown')
  })

  it('degrades a result rule with no plan rule to an unknown row', () => {
    const result: EngineValidationResult = {
      valid: false,
      rowCount: 1,
      rules: [
        {
          ruleId: 'columns[9].mystery',
          outcome: 'row-samples',
          failCount: 1,
          failPercent: 100,
          sampleFailures: [],
        },
      ],
    }
    const report = buildValidationReport(plan, result)
    expect(report.rows[0]).toMatchObject({ kind: 'unknown', outcome: 'unknown', label: 'Rule' })
  })
})

describe('renderer contracts', () => {
  it('renders the JSON envelope with the fixed key order and fields', () => {
    const report = buildValidationReport(plan, {
      valid: false,
      rowCount: 10,
      rules: [
        {
          ruleId: 'columns[0].min',
          outcome: 'row-samples',
          failCount: 2,
          failPercent: 20,
          sampleFailures: [{ rowKey: 'base:#0', value: 7 }],
        },
      ],
    })
    const json = renderJsonReport(report, META)
    const payload = JSON.parse(json) as Record<string, unknown>
    // Fixed key order (not sorted): report first, baseViewOnly second.
    expect(Object.keys(payload)).toEqual([
      'report',
      'reportVersion',
      'baseViewOnly',
      'contract',
      'valid',
      'stale',
      'datasetRows',
      'rules',
    ])
    // The producer build is stamped from the single CLI-version source.
    expect(payload.report).toBe('assay-validation-report')
    expect(payload.reportVersion).toBe(readCliVersion())
    expect(payload.baseViewOnly).toBe(true)
    const contract = payload.contract as Record<string, unknown>
    expect(Object.keys(contract)).toEqual(['name', 'version'])
    expect(payload.valid).toBe(false)
    expect(payload.stale).toBe(false)
    expect(payload.datasetRows).toBe(10)
    const rules = payload.rules as Record<string, unknown>[]
    expect(Object.keys(rules[0] ?? {})).toEqual([
      'ruleId',
      'column',
      'rule',
      'label',
      'failCount',
      'failPercent',
      'samplesReturned',
      'samplesComplete',
      'sampleRowKeys',
      'sampleValues',
    ])
    expect(rules[0]).toEqual({
      ruleId: 'columns[0].min',
      column: 'amount',
      rule: 'min',
      label: 'Minimum bound',
      failCount: 2,
      failPercent: 20,
      samplesReturned: 1,
      samplesComplete: false,
      sampleRowKeys: ['base:0'],
      sampleValues: [7],
    })
    // Trailing newline, no paths anywhere in the payload.
    expect(json.endsWith('\n')).toBe(true)
    expect(json).not.toContain(META.datasetName)
  })

  it('the human renderer states the clamp when the sample list is partial', () => {
    const report: ValidationReportShape = {
      valid: false,
      rowCount: 120,
      rows: [
        {
          ruleId: 'columns[5].allowed-values',
          column: 'tag',
          kind: 'allowed-values',
          label: 'Allowed values',
          failCount: 110,
          failPercent: 92,
          failing: true,
          outcome: 'row-samples',
          samples: [
            { rowKey: 'base:#0', value: 'bad' },
            { rowKey: 'base:#1', value: 'bad' },
          ],
          samplesComplete: false,
        },
      ],
    }
    const clamped = renderHumanReport(report, {
      ...META,
      sampleLimitRequested: 500,
      // Non-colliding with the hard cap (100): the line must name the
      // constant, never the effective limit itself.
      sampleLimitEffective: 80,
    })
    expect(clamped).toContain('… 108 more failures not shown (sample limit 500 clamped to 100)')
    const unclamped = renderHumanReport(report, {
      ...META,
      sampleLimitRequested: 2,
      sampleLimitEffective: 2,
    })
    expect(unclamped).toContain('… 108 more failures not shown\n')
    expect(unclamped).not.toContain('clamped')
  })
})

/** Local alias so the fixture above reads as a full report. */
type ValidationReportShape = Parameters<typeof renderHumanReport>[0]
