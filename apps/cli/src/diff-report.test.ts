// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Unit tests for the m6-3 diff report model (pure half): the aspect-order
 * renderers, the anchor-free row-key forms, the "differs" predicate the exit
 * code and verdict share, and renderer byte-determinism. The full-pipeline
 * byte pins live in `diff.integration.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import type { ColumnDistributionDelta, DiffReport } from '@assay/diff'
import { ROW_DIFF_SAMPLE_HARD_MAX } from '@assay/engine-duckdb/node'
import type { EngineRowDiffResult } from '@assay/engine-duckdb/node'
import {
  buildDiffRowDiffReport,
  columnDeltaLine,
  diffReportIdentical,
  renderHumanDiffReport,
  renderJsonDiffReport,
  schemaFindingLine,
} from './report.js'
import type { DiffCommandReport, DiffReportMeta } from './report.js'
import { readCliVersion } from './version.js'

const emptyDiff: DiffReport = { schemaDrift: [], columnDeltas: [], issues: [] }

function numericDelta(
  overrides: Partial<NonNullable<ColumnDistributionDelta['numeric']>> = {},
): ColumnDistributionDelta {
  return {
    column: 'amount',
    typeA: 'BIGINT',
    typeB: 'BIGINT',
    kindA: 'numeric',
    kindB: 'numeric',
    numeric: {
      meanShiftStandardized: 0,
      varianceShiftStandardized: 0,
      p50Shift: 0,
      p90Shift: 0,
      bins: { edges: [] },
      ...overrides,
    },
  }
}

const zeroRowDiff: EngineRowDiffResult = {
  rowCountA: 3,
  rowCountB: 3,
  aspects: [
    { aspect: 'added', count: 0, samples: [] },
    { aspect: 'removed', count: 0, samples: [] },
    { aspect: 'changed', count: 0, samples: [] },
  ],
}

const META: DiffReportMeta = {
  nameA: 'a.csv',
  nameB: 'b.csv',
  formatA: 'csv',
  formatB: 'csv',
  keys: ['id'],
  keySource: 'explicit',
  inference: null,
  sampleLimitRequested: 20,
  sampleLimitEffective: 20,
}

describe('diff report — pure helpers', () => {
  it('diffReportIdentical maps profile deltas and row-diff aspects into the identity decision (q-4)', () => {
    expect(
      diffReportIdentical({
        diff: { schemaDrift: [], columnDeltas: [numericDelta()], issues: [] },
        rowDiff: buildDiffRowDiffReport(zeroRowDiff, true),
      }),
    ).toBe(true)

    expect(
      diffReportIdentical({
        diff: {
          schemaDrift: [],
          columnDeltas: [numericDelta({ meanShiftStandardized: 0.5 })],
          issues: [],
        },
        rowDiff: buildDiffRowDiffReport(zeroRowDiff, true),
      }),
    ).toBe(false)

    // Any row-diff aspect count also flips the shared verdict.
    expect(
      diffReportIdentical({
        diff: emptyDiff,
        rowDiff: buildDiffRowDiffReport(
          {
            rowCountA: 3,
            rowCountB: 4,
            aspects: [
              { aspect: 'added', count: 1, samples: [{ side: 'B', rowKey: 'b:3' }] },
              { aspect: 'removed', count: 0, samples: [] },
              { aspect: 'changed', count: 0, samples: [] },
            ],
          },
          true,
        ),
      }),
    ).toBe(false)
  })

  it('buildDiffRowDiffReport computes samplesComplete from count vs returned', () => {
    const report = buildDiffRowDiffReport(
      {
        rowCountA: 3,
        rowCountB: 3,
        aspects: [
          { aspect: 'added', count: 120, samples: [{ side: 'B', rowKey: 'b:1' }] },
          { aspect: 'removed', count: 0, samples: [] },
          {
            aspect: 'changed',
            count: 1,
            samples: [{ side: 'A', rowKey: 'base:#1', changedColumns: ['amount'] }],
          },
        ],
      },
      false,
    )
    expect(report.added.count).toBe(120)
    expect(report.added.samplesReturned).toBe(1)
    expect(report.added.samplesComplete).toBe(false)
    expect(report.changed.samplesComplete).toBe(true)
    expect(report.changedComparable).toBe(false)
  })

  it('schema/column finding lines are stable and kind-dispatched', () => {
    expect(schemaFindingLine({ kind: 'column-added', column: 'score', typeB: 'BIGINT' })).toBe(
      'column-added: score — B BIGINT',
    )
    expect(schemaFindingLine({ kind: 'column-removed', column: 'old', typeA: 'INTEGER' })).toBe(
      'column-removed: old — A INTEGER',
    )
    expect(
      schemaFindingLine({
        kind: 'type-changed-cross-family',
        column: 'region',
        typeA: 'VARCHAR',
        typeB: 'INTEGER',
      }),
    ).toBe('type-changed-cross-family: region — VARCHAR -> INTEGER')
    expect(
      schemaFindingLine({
        kind: 'nullability-changed',
        column: 'note',
        nullShareA: 0,
        nullShareB: 1 / 6,
      }),
    ).toBe('nullability-changed: note — null share A 0 -> B 0.166667')
    expect(columnDeltaLine(numericDelta())).toBe(
      'amount — numeric: mean shift 0, variance shift 0, p50 shift 0, p90 shift 0',
    )
    const categorical: ColumnDistributionDelta = {
      column: 'region',
      typeA: 'VARCHAR',
      typeB: 'VARCHAR',
      kindA: 'categorical',
      kindB: 'categorical',
      categorical: {
        totalVariation: 1 / 3,
        newCategories: [{ value: 'DE', count: 1 }],
        vanishedCategories: [],
      },
    }
    expect(columnDeltaLine(categorical)).toBe(
      'region — categorical: total variation 0.333333, new: [DE], vanished: []',
    )
    expect(
      columnDeltaLine({
        column: 'tags',
        typeA: 'INTEGER[]',
        typeB: 'BIGINT[]',
        kindA: 'other',
        kindB: 'other',
      }),
    ).toBe('tags — other -> other: no comparable metrics')
  })

  it('the diff truncation clamp names the row-diff hard max, not the effective limit (AR-C2)', () => {
    const report: DiffCommandReport = {
      diff: emptyDiff,
      rowDiff: buildDiffRowDiffReport(
        {
          rowCountA: 1,
          rowCountB: 121,
          aspects: [
            { aspect: 'added', count: 120, samples: [{ side: 'B', rowKey: 'b:1' }] },
            { aspect: 'removed', count: 0, samples: [] },
            { aspect: 'changed', count: 0, samples: [] },
          ],
        },
        true,
      ),
    }
    // A non-colliding effective limit (80 != the 100 hard max) proves the
    // clamp line names the constant, never `sampleLimitEffective`.
    const human = renderHumanDiffReport(report, {
      ...META,
      sampleLimitRequested: 500,
      sampleLimitEffective: 80,
    })
    expect(human).toContain(
      `    … 119 more added rows not shown (sample limit 500 clamped to ${String(ROW_DIFF_SAMPLE_HARD_MAX)})`,
    )
    expect(human).not.toContain('clamped to 80')
    // Unclamped meta reports the requested limit without the clamp note.
    const unclamped = renderHumanDiffReport(report, {
      ...META,
      sampleLimitRequested: 20,
      sampleLimitEffective: 20,
    })
    expect(unclamped).toContain('    … 119 more added rows not shown (sample limit 20)')
    expect(unclamped).not.toContain('clamped')
  })

  it('carries the documented human verdict and JSON envelope fields', () => {
    const report: DiffCommandReport = {
      diff: emptyDiff,
      rowDiff: buildDiffRowDiffReport(zeroRowDiff, true),
    }
    const human = renderHumanDiffReport(report, META)
    expect(human).toContain(
      'verdict: IDENTICAL — no differences found (row diff ran on keys: id; schema/profile-level identity alone would not prove row identity)',
    )

    const payload = JSON.parse(renderJsonDiffReport(report, META)) as Record<string, unknown>
    expect(Object.keys(payload)).toEqual([
      'report',
      'reportVersion',
      'baseViewOnly',
      'a',
      'b',
      'keys',
      'keySource',
      'inference',
      'sampleLimitRequested',
      'sampleLimitEffective',
      'schemaDrift',
      'columnDeltas',
      'rowDiff',
      'issues',
      'identical',
    ])
    expect(payload.report).toBe('assay-diff-report')
    expect(payload.reportVersion).toBe(readCliVersion())
    expect(payload.baseViewOnly).toBe(true)
    expect(payload.a).toEqual({ name: 'a.csv', format: 'csv' })
    expect(payload.b).toEqual({ name: 'b.csv', format: 'csv' })
    expect(payload.keys).toEqual(['id'])
    expect(payload.keySource).toBe('explicit')
    expect(payload.inference).toBe(null)
    expect(payload.sampleLimitRequested).toBe(20)
    expect(payload.sampleLimitEffective).toBe(20)
    expect(payload.identical).toBe(true)
    expect(renderJsonDiffReport(report, META).endsWith('\n')).toBe(true)
  })
})
