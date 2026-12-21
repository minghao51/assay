// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { ColumnDistributionDelta, DiffReport } from '@assay/diff'
import type { EngineRowDiffResult } from '@assay/engine-duckdb'
import {
  buildDiffAspectViews,
  buildDiffPanelReport,
  columnDeltaDiffers,
  columnDeltaLine,
  diffReportIdentical,
  identicalZeroState,
  sampleClampText,
  schemaFindingLine,
  SCHEMA_PROFILE_DIFFERENCE_CAVEAT,
  SCHEMA_PROFILE_ZERO_STATE,
} from './diff-model'

/**
 * Unit pins for the m6-4 panel model: aspect assembly and ordering, the
 * anchor-free row keys (the m4-3 export discipline — the host fingerprint
 * never renders), the CLI-identical `identical` predicate, the honest
 * zero-state wording (schema/profile identity is not a row-level claim), the
 * report rounding, and the clamp copy.
 *
 * The report is a plain-data projection, so this suite is Node-only (no DOM).
 */

const DRIFT = [
  { kind: 'column-added', column: 'region', typeB: 'VARCHAR', familyB: 'textual' },
] as const satisfies DiffReport['schemaDrift']

const DELTAS = [
  {
    column: 'id',
    typeA: 'BIGINT',
    typeB: 'BIGINT',
    kindA: 'numeric',
    kindB: 'numeric',
    numeric: {
      meanShiftStandardized: 0.5059644256269407,
      varianceShiftStandardized: 1.68,
      p50Shift: 0,
      p90Shift: 2,
      bins: { edges: [3, 4.6, 4.8, 4.96] },
    },
  },
  {
    column: 'name',
    typeA: 'VARCHAR',
    typeB: 'VARCHAR',
    kindA: 'categorical',
    kindB: 'categorical',
    categorical: {
      totalVariation: 0.6,
      newCategories: [{ value: 'a6', count: 1 }],
      vanishedCategories: [{ value: 'a2', count: 1 }],
    },
  },
] as const satisfies DiffReport['columnDeltas']

function diffReport(overrides: Partial<DiffReport> = {}): DiffReport {
  return { schemaDrift: [...DRIFT], columnDeltas: [...DELTAS], issues: [], ...overrides }
}

function engineResult(): EngineRowDiffResult {
  return {
    rowCountA: 5,
    rowCountB: 5,
    aspects: [
      {
        aspect: 'added',
        count: 2,
        samples: [
          { side: 'B', rowKey: 'b:3' },
          { side: 'B', rowKey: 'b:4' },
        ],
      },
      {
        aspect: 'removed',
        count: 2,
        samples: [
          { side: 'A', rowKey: 'base:anchor-a#3' },
          { side: 'A', rowKey: 'base:anchor-a#4' },
        ],
      },
      {
        aspect: 'changed',
        count: 2,
        samples: [
          { side: 'A', rowKey: 'base:anchor-a#1', changedColumns: ['name'] },
          { side: 'A', rowKey: 'base:anchor-a#2', changedColumns: ['amount'] },
        ],
      },
    ],
  }
}

function panelReport(overrides: Partial<Parameters<typeof buildDiffPanelReport>[0]> = {}) {
  return buildDiffPanelReport({
    diff: diffReport(),
    result: engineResult(),
    keys: ['id'],
    keySource: 'inferred',
    inference: {
      columns: ['id'],
      candidateDisclosure: "key candidate: column 'id' is unique and non-null on both sides",
      outcomeDisclosure: '1 key candidate proposed',
      evidence: {
        column: 'id',
        typeA: 'BIGINT',
        typeB: 'BIGINT',
        rowCountA: 5,
        rowCountB: 5,
        nullCountA: 0,
        nullCountB: 0,
        distinctCountA: 5,
        distinctCountB: 5,
      },
    },
    sharedColumns: ['name', 'amount'],
    sampleLimitRequested: 100,
    sampleLimitEffective: 100,
    baseViewOnly: true,
    revision: 7,
    ...overrides,
  })
}

const FINDING_X = {
  kind: 'nullability-changed',
  column: 'x',
  nullShareA: 1 / 3,
  nullShareB: 2 / 3,
} as const

const DELTA_X: ColumnDistributionDelta = {
  column: 'x',
  typeA: 'BIGINT',
  typeB: 'BIGINT',
  kindA: 'numeric',
  kindB: 'numeric',
  numeric: {
    meanShiftStandardized: 0.5059644256269407,
    varianceShiftStandardized: 1.68,
    p50Shift: 0,
    p90Shift: 2,
    bins: { edges: [1] },
  },
}

const RENDERED_LINE_ROWS: readonly {
  readonly name: string
  readonly rendered: () => string
  readonly contains: readonly string[]
  readonly absent?: readonly string[]
  readonly exact?: string
}[] = [
  {
    name: 'rounded nullability finding line (column x, shares 1/3 → 2/3)',
    rendered: () => schemaFindingLine(FINDING_X),
    contains: ['null share A 0.333333 → B 0.666667'],
  },
  {
    name: 'rounded numeric delta line (column x)',
    rendered: () => columnDeltaLine(DELTA_X),
    contains: ['mean shift 0.505964', 'p50 shift 0'],
  },
  {
    name: 'pre-run zero-state copy',
    rendered: () => SCHEMA_PROFILE_ZERO_STATE,
    contains: [
      'stored profile aggregates only',
      'row-only difference would not appear',
      'Choose keys below to run the row diff.',
    ],
    // The instruction belongs only to the pre-run state; the post-row-diff
    // result state renders the caveat alone (the m6-4 review warning).
    exact: `${SCHEMA_PROFILE_DIFFERENCE_CAVEAT} Choose keys below to run the row diff.`,
  },
  {
    name: 'post-row-diff schema/profile caveat',
    rendered: () => SCHEMA_PROFILE_DIFFERENCE_CAVEAT,
    contains: ['stored profile aggregates only', 'row-only difference would not appear'],
    absent: ['Choose keys'],
  },
  {
    name: 'identical zero state (keys: id, region)',
    rendered: () => identicalZeroState(['id', 'region']),
    contains: [
      'No differences',
      'row-level comparison (keys: id, region)',
      // The row-level claim is only made once the row diff ran.
      'every aspect that ran',
    ],
  },
  {
    name: 'sample clamp line (110 of 110, requested 100, effective 100)',
    rendered: () => sampleClampText(110, 100, 100, 100),
    contains: ['10 more not shown (sample limit 100)'],
  },
  {
    name: 'sample clamp line (110 of 100, requested 500, effective 100)',
    rendered: () => sampleClampText(110, 100, 500, 100),
    contains: ['10 more not shown (sample limit 500 clamped to 100)'],
  },
]

describe('diff panel model', () => {
  it('assembles the three aspects in the documented order with exact counts', () => {
    const aspects = buildDiffAspectViews(engineResult())
    expect(aspects.added.aspect).toBe('added')
    expect(aspects.removed.aspect).toBe('removed')
    expect(aspects.changed.aspect).toBe('changed')
    expect(aspects.added.count).toBe(2)
    expect(aspects.removed.count).toBe(2)
    expect(aspects.changed.count).toBe(2)
    expect(aspects.added.samples.map((sample) => sample.displayKey)).toEqual(['b #3', 'b #4'])
  })

  it('resolves A-side keys to anchor-free display/export forms and leaves B keys report-only', () => {
    const report = panelReport()
    const removed = report.removed.samples
    expect(removed).toHaveLength(2)
    expect(removed.every((sample) => sample.side === 'A')).toBe(true)
    expect(removed.map((sample) => sample.rowKey)).toEqual(['base:anchor-a#3', 'base:anchor-a#4'])
    // The projection derives both rendered forms through the shared key
    // grammar; the host anchor token must never survive into either.
    for (const sample of removed) {
      expect(sample.displayKey).not.toContain('anchor')
      expect(sample.exportKey).not.toContain('anchor')
      expect(sample.displayKey).not.toBe(sample.rowKey)
      expect(sample.exportKey).not.toBe(sample.rowKey)
    }
    const added = report.added.samples
    expect(added).toHaveLength(2)
    expect(added.every((sample) => sample.side === 'B')).toBe(true)
    for (const sample of added) {
      expect(sample.displayKey).not.toContain('anchor')
      expect(sample.exportKey).not.toContain('anchor')
    }
  })

  it('marks changedComparable false when the plan shares no non-key columns', () => {
    expect(panelReport({ sharedColumns: [] }).changedComparable).toBe(false)
    expect(panelReport().changedComparable).toBe(true)
  })

  it('computes identical from every aspect and treats any defined delta as a difference', () => {
    expect(panelReport().identical).toBe(false)
    const flat: DiffReport = { schemaDrift: [], columnDeltas: [], issues: [] }
    const zero: EngineRowDiffResult = {
      rowCountA: 5,
      rowCountB: 5,
      aspects: [
        { aspect: 'added', count: 0, samples: [] },
        { aspect: 'removed', count: 0, samples: [] },
        { aspect: 'changed', count: 0, samples: [] },
      ],
    }
    const report = panelReport({ diff: flat, result: zero })
    expect(report.identical).toBe(true)
    expect(report.added.samples).toEqual([])

    expect(columnDeltaDiffers(DELTAS[0])).toBe(true)
    expect(columnDeltaDiffers(DELTAS[1])).toBe(true)
    const flatDelta: ColumnDistributionDelta = {
      column: 'x',
      typeA: 'BIGINT',
      typeB: 'BIGINT',
      kindA: 'numeric',
      kindB: 'numeric',
      numeric: {
        meanShiftStandardized: 0,
        varianceShiftStandardized: 0,
        p50Shift: 0,
        p90Shift: 0,
        bins: { edges: [1] },
      },
    }
    expect(columnDeltaDiffers(flatDelta)).toBe(false)
    expect(
      diffReportIdentical({
        drift: [],
        deltas: [flatDelta],
        added: {
          aspect: 'added',
          count: 0,
          samplesReturned: 0,
          samplesComplete: true,
          samples: [],
        },
        removed: {
          aspect: 'removed',
          count: 0,
          samplesReturned: 0,
          samplesComplete: true,
          samples: [],
        },
        changed: {
          aspect: 'changed',
          count: 0,
          samplesReturned: 0,
          samplesComplete: true,
          samples: [],
        },
      }),
    ).toBe(true)
  })

  it.each(RENDERED_LINE_ROWS)('$name', ({ rendered, contains, absent, exact }) => {
    const line = rendered()
    for (const text of contains) expect(line).toContain(text)
    for (const text of absent ?? []) expect(line).not.toContain(text)
    if (exact !== undefined) expect(line).toBe(exact)
  })
})
