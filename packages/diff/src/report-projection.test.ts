// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type {
  ColumnDistributionDelta,
  DiffInferenceInput,
  DiffIssue,
  SchemaDriftFinding,
} from './index'
import {
  columnDeltaDiffers,
  diffReportIdentical,
  diffSampleDisplayKey,
  diffSampleExportKey,
  divergentColumnDeltas,
  projectAspect,
  projectColumnDelta,
  projectInference,
  projectIssue,
  projectSample,
  projectSchemaFinding,
  roundReportMetric,
} from './report-projection'

const schema = {
  kind: 'nullability-changed',
  column: 'value',
  typeA: 'INTEGER',
  typeB: 'INTEGER',
  familyA: 'numeric',
  familyB: 'numeric',
  nullShareA: -0.0000001,
  nullShareB: null,
} as SchemaDriftFinding
const delta: ColumnDistributionDelta = {
  column: 'value',
  typeA: 'DOUBLE',
  typeB: 'DOUBLE',
  kindA: 'numeric',
  kindB: 'numeric',
  numeric: {
    meanShiftStandardized: -0.0000001,
    varianceShiftStandardized: null,
    p50Shift: 1.2345678,
    p90Shift: 0,
    bins: { edges: [] },
  },
}
const issue: DiffIssue = { code: 'invalid-input', message: 'bad', side: 'A', column: 'value' }
const inference: DiffInferenceInput = {
  columns: ['id'],
  candidateDisclosure: 'candidate',
  outcomeDisclosure: 'selected',
  evidence: {
    column: 'id',
    typeA: 'INTEGER',
    typeB: 'INTEGER',
    rowCountA: 1,
    rowCountB: 2,
    nullCountA: 0,
    nullCountB: 0,
    distinctCountA: 1,
    distinctCountB: 2,
  },
}

describe('shared diff report projections', () => {
  it('rounds, normalizes negative zero, and propagates absent metrics as null', () => {
    // The rounding convention itself is owned by rounding.test.ts; the
    // projection boundary only needs tolerance + the null/-0 discipline.
    expect(roundReportMetric(1.2345678)).toBeCloseTo(1.234568, 12)
    const tiny = roundReportMetric(-0.0000001)
    expect(tiny).toBeCloseTo(0, 12)
    expect(Object.is(tiny, -0)).toBe(false)
    expect(roundReportMetric(null)).toBeNull()
    expect(roundReportMetric(undefined)).toBeNull()
  })

  const PROJECTOR_ROWS: readonly {
    readonly label: string
    readonly run: () => unknown
    readonly expected: string | null
    readonly keys?: readonly string[]
  }[] = [
    {
      label: 'projectSchemaFinding key order and bytes',
      run: () => projectSchemaFinding(schema),
      expected:
        '{"kind":"nullability-changed","column":"value","typeA":"INTEGER","typeB":"INTEGER","familyA":"numeric","familyB":"numeric","nullShareA":0,"nullShareB":null}',
    },
    {
      label: 'projectColumnDelta key order and bytes',
      run: () => projectColumnDelta(delta),
      expected:
        '{"column":"value","typeA":"DOUBLE","typeB":"DOUBLE","kindA":"numeric","kindB":"numeric","numeric":{"meanShiftStandardized":0,"varianceShiftStandardized":null,"p50Shift":1.234568,"p90Shift":0},"categorical":null}',
    },
    {
      label: 'projectIssue key order and bytes',
      run: () => projectIssue(issue),
      expected: '{"code":"invalid-input","message":"bad","side":"A","column":"value"}',
    },
    {
      label: 'projectSample with changedColumns key order and bytes',
      run: () => projectSample({ side: 'B', exportKey: 'b:3', changedColumns: ['x'] }),
      expected: '{"side":"B","rowKey":"b:3","changedColumns":["x"]}',
      keys: ['side', 'rowKey', 'changedColumns'],
    },
    {
      label: 'projectAspect key order and bytes',
      run: () =>
        projectAspect({
          count: 1,
          samplesReturned: 1,
          samplesComplete: true,
          samples: [{ side: 'B', exportKey: 'b:3' }],
        }),
      expected:
        '{"count":1,"samplesReturned":1,"samplesComplete":true,"samples":[{"side":"B","rowKey":"b:3"}]}',
    },
    {
      label: 'projectInference key order and bytes',
      run: () => projectInference(inference),
      expected:
        '{"columns":["id"],"candidateDisclosure":"candidate","outcomeDisclosure":"selected","evidence":{"column":"id","typeA":"INTEGER","typeB":"INTEGER","rowCountA":1,"rowCountB":2,"nullCountA":0,"nullCountB":0,"distinctCountA":1,"distinctCountB":2}}',
    },
    {
      label: 'projectInference(null) projects to null',
      run: () => projectInference(null),
      expected: null,
    },
    {
      label: 'projectSample with absent changedColumns emits only side/rowKey',
      run: () => projectSample({ side: 'A', exportKey: 'base:12' }),
      expected: '{"side":"A","rowKey":"base:12"}',
      keys: ['side', 'rowKey'],
    },
    {
      label: 'projectSample with changedColumns null collapses to the same sample key set',
      run: () => projectSample({ side: 'A', exportKey: 'base:12', changedColumns: null }),
      expected: '{"side":"A","rowKey":"base:12"}',
      keys: ['side', 'rowKey'],
    },
  ]

  it.each(PROJECTOR_ROWS)('pins every projector key order and nested bytes: $label', (row) => {
    const out = row.run()
    if (row.expected === null) {
      expect(out).toBeNull()
    } else {
      expect(JSON.stringify(out)).toBe(row.expected)
    }
    if (row.keys !== undefined) expect(Object.keys(out as object)).toEqual(row.keys)
  })

  it('uses every aspect in the identical verdict and detects mixed profile changes', () => {
    const identity = {
      schemaDrift: [],
      columnDeltas: [],
      addedCount: 0,
      removedCount: 0,
      changedCount: 0,
    }
    expect(diffReportIdentical(identity)).toBe(true)
    expect(diffReportIdentical({ ...identity, schemaDrift: [schema] })).toBe(false)
    expect(diffReportIdentical({ ...identity, columnDeltas: [delta] })).toBe(false)
    expect(diffReportIdentical({ ...identity, addedCount: 1 })).toBe(false)
    expect(diffReportIdentical({ ...identity, removedCount: 1 })).toBe(false)
    expect(diffReportIdentical({ ...identity, changedCount: 1 })).toBe(false)
    const flat: ColumnDistributionDelta = {
      ...delta,
      numeric: {
        meanShiftStandardized: 0,
        varianceShiftStandardized: 0,
        p50Shift: 0,
        p90Shift: 0,
        bins: { edges: [] },
      },
    }
    expect(columnDeltaDiffers(flat)).toBe(false)
    expect(divergentColumnDeltas([flat, delta])).toEqual([delta])
  })

  it('projects diff-sample key grammar without exposing anchors', () => {
    expect(diffSampleExportKey('base:anchor#12')).toBe('base:12')
    expect(diffSampleExportKey('ins:anchor#3')).toBe('insert:3')
    expect(diffSampleExportKey('b:3')).toBe('b:3')
    expect(diffSampleExportKey('unknown')).toBe('unknown')
    expect(diffSampleDisplayKey('base:anchor#12')).toBe('base #12')
    expect(diffSampleDisplayKey('ins:anchor#3')).toBe('insert #3')
    expect(diffSampleDisplayKey('b:3')).toBe('b #3')
    expect(diffSampleDisplayKey('unknown')).toBe('unknown row')
  })
})
