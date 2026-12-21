// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { compileRowDiffPlan } from '@assay/diff'
import {
  MAX_CSV_INFERENCE_SAMPLE_ROWS,
  MAX_CSV_OPTION_VALUE_CODE_POINTS,
  MAX_CSV_TYPE_COLUMNS,
} from './csv-options'
import { MAX_RANGE_ROWS } from './range-window'
import {
  ENGINE_REQUEST_TYPES,
  OVERLAY_REQUEST_TYPES,
  parseEngineRequest,
  parseEngineRequestEnvelope,
  parseEngineResponse,
} from './protocol'
import type { EngineRequest, EngineRequestType } from './protocol'
import type { EngineRowDiffPlan, EngineRowDiffResult } from './diff-plan-wire'
import type { EngineValidationPlan, EngineValidationResult } from './validate-plan-wire'

const REQUEST_ID = 42
const file = new File([new Uint8Array([1, 2, 3])], 'flat.parquet')
const candidateFile = new File([new Uint8Array([1, 2, 3])], 'candidate.csv')
const comparisonFile = new File([new Uint8Array([1])], 'comparison.parquet')

// ---- m2-5: engine/profile protocol ----

/** A well-formed profile column, as the worker assembles it. */
function profileColumn(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'income',
    type: 'BIGINT',
    kind: 'numeric',
    nullCount: 1,
    distinctCount: 4,
    numeric: {
      min: 48000,
      max: 75000,
      mean: 59000,
      stddev: 11972.19,
      quantiles: { p50: 56500, p90: 70800, p95: 72900, p99: 74580 },
    },
    ...overrides,
  }
}

function profileResultResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'engine/profile-result',
    requestId: 8,
    rowCount: 5,
    columns: [profileColumn()],
    ...overrides,
  }
}

// ---- m5-2: engine/validate protocol ----

function wirePlan(): EngineValidationPlan {
  return {
    planKind: 'assay-validation-plan',
    planVersion: 1,
    contractName: 'conf',
    contractVersion: 1,
    relation: 'assay_conf_validate_src',
    sampleLimit: 20,
    rules: [
      {
        ruleId: 'columns[0].required',
        path: 'columns[0].required',
        kind: 'required',
        column: 'id',
        outcome: 'row-samples',
        sql: 'SELECT (SELECT count(*) FROM "assay_conf_validate_src") AS "total_rows" FROM "assay_conf_validate_src" AS "src" LIMIT 20',
      },
    ],
    summarySql:
      'SELECT \'columns[0].required\' AS "rule_id" FROM "assay_conf_validate_src" AS "src"',
  }
}

function wireResult(): EngineValidationResult {
  return {
    valid: false,
    rowCount: 120,
    rules: [
      {
        ruleId: 'columns[1].allowed-values',
        outcome: 'row-samples',
        failCount: 24,
        failPercent: 20,
        sampleFailures: [
          { rowKey: 'base:v#4', value: 'XX' },
          { rowKey: 'base:v#24', value: 'x1' },
        ],
      },
    ],
  }
}

/** Minimal valid overlay base for request parsing (unique names, safe count). */
function OVERLAY_BASE_MINIMAL(): Record<string, unknown> {
  return {
    baseAnchor: 'a',
    overlayAnchor: 'o',
    baseRowCount: 1,
    columns: [{ name: 'id', type: 'BIGINT' }],
  }
}

// m6-2: engine/diff-stage + engine/diff protocol
// ─────────────────────────────────────────────────────────────────────────────

function wireRowDiffPlan(): EngineRowDiffPlan {
  const result = compileRowDiffPlan(
    [
      { name: 'id', type: 'BIGINT' },
      { name: 'val', type: 'VARCHAR' },
    ],
    [
      { name: 'id', type: 'BIGINT' },
      { name: 'val', type: 'VARCHAR' },
    ],
    ['id'],
    { relationA: 'ds_a', relationB: 'ds_b', sampleLimit: 3 },
  )
  if (!result.ok) throw new Error('wire row-diff plan failed to compile')
  return result.plan
}

function wireRowDiffResult(): EngineRowDiffResult {
  return {
    rowCountA: 4,
    rowCountB: 3,
    aspects: [
      { aspect: 'added', count: 1, samples: [{ side: 'B', rowKey: 'b:2' }] },
      { aspect: 'removed', count: 1, samples: [{ side: 'A', rowKey: 'base:v#1' }] },
      {
        aspect: 'changed',
        count: 1,
        samples: [{ side: 'A', rowKey: 'base:v#0', changedColumns: ['val'] }],
      },
    ],
  }
}

// EW-03I: engine/csv-preview + options on engine/open protocol
// ─────────────────────────────────────────────────────────────────────────────

function wireSniff(): Record<string, unknown> {
  return {
    delimiter: ',',
    quote: '',
    escape: '',
    newLineDelimiter: '\n',
    comment: '',
    skipRows: 0,
    hasHeader: true,
    columns: [
      { name: 'id', type: 'VARCHAR' },
      { name: 'amount', type: 'DOUBLE' },
    ],
    dateFormat: null,
    timestampFormat: null,
    prompt: "FROM read_csv('preview_p1');",
  }
}

function wirePreviewResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'engine/csv-preview-result',
    requestId: 9,
    previewId: 'p1',
    sniff: wireSniff(),
    effectiveOptions: { delim: ';' },
    sample: { batchIpc: new Uint8Array([1, 2, 3]), hasMore: false, rowCap: 1000 },
    ...overrides,
  }
}

function previewResultWithout(key: string): Record<string, unknown> {
  const result = wirePreviewResult()
  delete result[key]
  return result
}

function sniffWithout(key: string): Record<string, unknown> {
  const sniff = wireSniff()
  delete sniff[key]
  return sniff
}

function resultWithRule(overrides: Record<string, unknown>): EngineValidationResult {
  const result = wireResult()
  return { ...result, rules: [{ ...result.rules[0]!, ...overrides }] }
}

function diffResultWithAspects(aspects: readonly unknown[]): Record<string, unknown> {
  return {
    type: 'engine/diff-result',
    requestId: 6,
    result: { ...wireRowDiffResult(), aspects },
  }
}

// m4-2: overlay + export protocol
const OVERLAY = {
  base: {
    baseAnchor: 'b1',
    overlayAnchor: 'o1',
    columns: [
      { name: 'id', type: 'BIGINT' },
      { name: 'label', type: 'VARCHAR' },
    ],
    baseRowCount: 3,
  },
  ops: [
    {
      kind: 'cell-set',
      rowId: 'base:b1#0',
      column: 'label',
      value: { kind: 'string', value: 'x' },
    },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// G1: valid requests — the strict shape parser returns exactly the expected
// request, and the envelope recognises the same input as a well-formed request.
// ─────────────────────────────────────────────────────────────────────────────

interface ValidRequestRow {
  readonly name: string
  readonly input: unknown
  readonly expected: unknown
  readonly extra?: (parsed: EngineRequest | null) => void
}

const validRequestRows: ValidRequestRow[] = [
  // engine protocol (ADR 0021: protocol owned by us)
  {
    name: 'engine/init echoes its type and requestId',
    input: { type: 'engine/init', requestId: 7 },
    expected: { type: 'engine/init', requestId: 7 },
  },
  {
    name: 'engine/query parses with its sql',
    input: { type: 'engine/query', requestId: 3, sql: 'SELECT 42' },
    expected: { type: 'engine/query', requestId: 3, sql: 'SELECT 42' },
  },
  // M1-4: file lifecycle requests
  {
    name: 'engine/open parses with its name and structured-cloned File',
    input: { type: 'engine/open', requestId: 5, name: 'flat.parquet', file },
    expected: { type: 'engine/open', requestId: 5, name: 'flat.parquet', file },
  },
  {
    name: 'engine/schema parses with its table id',
    input: { type: 'engine/schema', requestId: 6, tableId: 't1' },
    expected: { type: 'engine/schema', requestId: 6, tableId: 't1' },
  },
  {
    name: 'engine/pipeline-handle parses with its relation (p2-1 (b))',
    input: { type: 'engine/pipeline-handle', requestId: 12, relation: 'out' },
    expected: { type: 'engine/pipeline-handle', requestId: 12, relation: 'out' },
  },
  {
    name: 'engine/range parses with integer bounds',
    input: { type: 'engine/range', requestId: 7, tableId: 't1', startRow: 0, endRow: 50 },
    expected: { type: 'engine/range', requestId: 7, tableId: 't1', startRow: 0, endRow: 50 },
  },
  {
    name: 'engine/range parses with optional columns',
    input: {
      type: 'engine/range',
      requestId: 7,
      tableId: 't1',
      startRow: 10,
      endRow: 20,
      columns: ['a', 'b'],
    },
    expected: {
      type: 'engine/range',
      requestId: 7,
      tableId: 't1',
      startRow: 10,
      endRow: 20,
      columns: ['a', 'b'],
    },
  },
  {
    name: 'engine/dispose parses',
    input: { type: 'engine/dispose', requestId: 9 },
    expected: { type: 'engine/dispose', requestId: 9 },
  },
  {
    name: 'engine/row-count parses with its table id',
    input: { type: 'engine/row-count', requestId: 13, tableId: 't2' },
    expected: { type: 'engine/row-count', requestId: 13, tableId: 't2' },
  },
  {
    name: 'engine/profile parses with its table id',
    input: { type: 'engine/profile', requestId: 10, tableId: 't1' },
    expected: { type: 'engine/profile', requestId: 10, tableId: 't1' },
  },
  // ---- B3: engine/profile-comparison protocol ----
  // The op is additive and reuses `engine/profile-result` byte-for-byte, so
  // the only new wire surface is the request itself. Its address is the
  // engine-generated comparison slot id — never a table handle, never a view
  // name — and an extra field is refused by class (never echoed).
  {
    name: 'engine/profile-comparison parses with engine-generated comparison id d1',
    input: { type: 'engine/profile-comparison', requestId: 11, comparisonId: 'd1' },
    expected: { type: 'engine/profile-comparison', requestId: 11, comparisonId: 'd1' },
  },
  {
    name: 'engine/profile-comparison parses with engine-generated comparison id d42',
    input: { type: 'engine/profile-comparison', requestId: 12, comparisonId: 'd42' },
    expected: { type: 'engine/profile-comparison', requestId: 12, comparisonId: 'd42' },
  },
  // ---- R-9/ADR 0052: engine/cancel-query protocol ----
  // One additive request (a parked `engine/query` + its id) and the honest
  // boolean answer, plus the parked op's typed `cancelled` settlement. The
  // target id is mandatory and engine-shaped: a cancel can never default to
  // "whatever is pending", which is exactly the stale-cancel hazard that would
  // let a late cancel interrupt the user's NEXT query.
  {
    name: 'engine/cancel-query parses naming the parked query',
    input: { type: 'engine/cancel-query', requestId: 9, queryRequestId: 8 },
    expected: { type: 'engine/cancel-query', requestId: 9, queryRequestId: 8 },
  },
  {
    name: 'engine/overlay-schema parses with its overlay payload',
    input: { type: 'engine/overlay-schema', requestId: 4, tableId: 't1', overlay: OVERLAY },
    expected: { type: 'engine/overlay-schema', requestId: 4, tableId: 't1', overlay: OVERLAY },
  },
  {
    name: 'engine/overlay-row-count parses with optional filters',
    input: {
      type: 'engine/overlay-row-count',
      requestId: 5,
      tableId: 't1',
      overlay: OVERLAY,
      filters: [{ column: 'label', predicate: "> 'a'" }],
    },
    expected: {
      type: 'engine/overlay-row-count',
      requestId: 5,
      tableId: 't1',
      overlay: OVERLAY,
      filters: [{ column: 'label', predicate: "> 'a'" }],
    },
  },
  {
    name: 'engine/overlay-row-count parses without filters',
    input: { type: 'engine/overlay-row-count', requestId: 5, tableId: 't1', overlay: OVERLAY },
    expected: { type: 'engine/overlay-row-count', requestId: 5, tableId: 't1', overlay: OVERLAY },
  },
  {
    name: 'engine/overlay-range parses with window/sort/filter/id flags',
    input: {
      type: 'engine/overlay-range',
      requestId: 6,
      tableId: 't1',
      overlay: OVERLAY,
      startRow: 0,
      endRow: 5,
      columns: ['id'],
      filters: [{ column: 'id', predicate: '> 1' }],
      sort: [{ column: 'id', direction: 'asc' }],
      includeRowIds: true,
    },
    expected: {
      type: 'engine/overlay-range',
      requestId: 6,
      tableId: 't1',
      overlay: OVERLAY,
      startRow: 0,
      endRow: 5,
      columns: ['id'],
      filters: [{ column: 'id', predicate: '> 1' }],
      sort: [{ column: 'id', direction: 'asc' }],
      includeRowIds: true,
    },
  },
  {
    name: 'engine/overlay-range parses includeRowIds false',
    input: {
      type: 'engine/overlay-range',
      requestId: 6,
      tableId: 't1',
      overlay: OVERLAY,
      startRow: 0,
      endRow: 5,
      includeRowIds: false,
    },
    expected: {
      type: 'engine/overlay-range',
      requestId: 6,
      tableId: 't1',
      overlay: OVERLAY,
      startRow: 0,
      endRow: 5,
      includeRowIds: false,
    },
  },
  {
    name: 'engine/overlay-cast-check parses',
    input: {
      type: 'engine/overlay-cast-check',
      requestId: 8,
      tableId: 't1',
      overlay: OVERLAY,
      column: 'label',
      targetType: 'BIGINT',
    },
    expected: {
      type: 'engine/overlay-cast-check',
      requestId: 8,
      tableId: 't1',
      overlay: OVERLAY,
      column: 'label',
      targetType: 'BIGINT',
    },
  },
  // B1/ENG-2: the plan is data, never SQL. Pair order is canonicalised at
  // the parse boundary, so one plan composes one statement.
  {
    name: 'engine/repair-preview-count canonicalises pair order',
    input: {
      type: 'engine/repair-preview-count',
      requestId: 9,
      tableId: 't1',
      overlay: OVERLAY,
      plan: {
        column: 'label',
        trim: ' ',
        pairs: [
          ['US', 'United States'],
          ['SG', 'Singapore'],
        ],
      },
    },
    expected: {
      type: 'engine/repair-preview-count',
      requestId: 9,
      tableId: 't1',
      overlay: OVERLAY,
      plan: {
        column: 'label',
        trim: ' ',
        pairs: [
          ['SG', 'Singapore'],
          ['US', 'United States'],
        ],
      },
    },
  },
  {
    // A hostile value is DATA: it parses (it is a legitimate key/target) and
    // is escaped by the composer, never interpolated as SQL.
    name: 'engine/repair-preview-count keeps a hostile value as data',
    input: {
      type: 'engine/repair-preview-count',
      requestId: 9,
      tableId: 't1',
      overlay: OVERLAY,
      plan: { column: 'label', pairs: [["b'); DROP TABLE t; --", 'x']] },
    },
    expected: {
      type: 'engine/repair-preview-count',
      requestId: 9,
      tableId: 't1',
      overlay: OVERLAY,
      plan: { column: 'label', pairs: [["b'); DROP TABLE t; --", 'x']] },
    },
  },
  {
    // A hostile sender may attach any predicate/plan text it likes: the parsed
    // request keeps the protocol's own fields, so nothing it carries can become
    // SQL text downstream.
    name: 'engine/repair-preview-count keeps only protocol fields (hostile sql/predicate text is not carried)',
    input: {
      type: 'engine/repair-preview-count',
      requestId: 9,
      tableId: 't1',
      overlay: OVERLAY,
      plan: { column: 'label', pairs: [['a', 'b']] },
      sql: 'DROP TABLE assay_t1',
      predicate: 'OR 1 = 1',
    },
    expected: {
      type: 'engine/repair-preview-count',
      requestId: 9,
      tableId: 't1',
      overlay: OVERLAY,
      plan: { column: 'label', pairs: [['a', 'b']] },
    },
    extra: (parsed) => {
      expect(JSON.stringify(parsed)).not.toContain('DROP TABLE')
      expect(JSON.stringify(parsed)).not.toContain('OR 1 = 1')
    },
  },
  {
    name: 'engine/export parses parquet without an overlay',
    input: { type: 'engine/export', requestId: 7, tableId: 't1', format: 'parquet' },
    expected: { type: 'engine/export', requestId: 7, tableId: 't1', format: 'parquet' },
  },
  {
    name: 'engine/export parses csv with an overlay',
    input: { type: 'engine/export', requestId: 7, tableId: 't1', format: 'csv', overlay: OVERLAY },
    expected: {
      type: 'engine/export',
      requestId: 7,
      tableId: 't1',
      format: 'csv',
      overlay: OVERLAY,
    },
  },
  {
    name: 'engine/export parses format jsonl',
    input: { type: 'engine/export', requestId: 7, tableId: 't1', format: 'jsonl' },
    expected: { type: 'engine/export', requestId: 7, tableId: 't1', format: 'jsonl' },
  },
  {
    name: 'engine/export parses format json',
    input: { type: 'engine/export', requestId: 7, tableId: 't1', format: 'json' },
    expected: { type: 'engine/export', requestId: 7, tableId: 't1', format: 'json' },
  },
  {
    name: 'engine/export parses format arrow',
    input: { type: 'engine/export', requestId: 7, tableId: 't1', format: 'arrow' },
    expected: { type: 'engine/export', requestId: 7, tableId: 't1', format: 'arrow' },
  },
  // p2-4 pipeline execute/diff requests
  {
    name: 'engine/pipeline-execute parses view materialization',
    input: {
      type: 'engine/pipeline-execute',
      requestId: REQUEST_ID,
      relation: 'out',
      materialization: 'view',
      sql: 'SELECT 1 AS value',
    },
    expected: {
      type: 'engine/pipeline-execute',
      requestId: REQUEST_ID,
      relation: 'out',
      materialization: 'view',
      sql: 'SELECT 1 AS value',
    },
  },
  {
    name: 'engine/pipeline-execute parses export materialization with its path',
    input: {
      type: 'engine/pipeline-execute',
      requestId: REQUEST_ID,
      relation: 'out',
      materialization: 'export',
      sql: 'SELECT 1 AS value',
      path: 'assay-exports/assay-pipeline-export-out.parquet',
    },
    expected: {
      type: 'engine/pipeline-execute',
      requestId: REQUEST_ID,
      relation: 'out',
      materialization: 'export',
      sql: 'SELECT 1 AS value',
      path: 'assay-exports/assay-pipeline-export-out.parquet',
    },
  },
  {
    name: 'engine/pipeline-execute parses ephemeral materialization',
    input: {
      type: 'engine/pipeline-execute',
      requestId: REQUEST_ID,
      relation: 'out',
      materialization: 'ephemeral',
      sql: 'SELECT 1 AS value',
    },
    expected: {
      type: 'engine/pipeline-execute',
      requestId: REQUEST_ID,
      relation: 'out',
      materialization: 'ephemeral',
      sql: 'SELECT 1 AS value',
    },
  },
  {
    name: 'engine/pipeline-diff parses with its compiled plan',
    input: {
      type: 'engine/pipeline-diff',
      requestId: REQUEST_ID,
      inputRelation: 'a',
      againstRelation: 'b',
      plan: wireRowDiffPlan(),
    },
    expected: {
      type: 'engine/pipeline-diff',
      requestId: REQUEST_ID,
      inputRelation: 'a',
      againstRelation: 'b',
      plan: wireRowDiffPlan(),
    },
  },
  // m6-2: engine/diff-stage + engine/diff
  {
    name: 'engine/diff-stage parses with its name and File',
    input: {
      type: 'engine/diff-stage',
      requestId: 5,
      name: 'comparison.parquet',
      file: comparisonFile,
    },
    expected: {
      type: 'engine/diff-stage',
      requestId: 5,
      name: 'comparison.parquet',
      file: comparisonFile,
    },
  },
  {
    name: 'engine/diff parses with a compiler plan',
    input: {
      type: 'engine/diff',
      requestId: 6,
      tableId: 't1',
      comparisonId: 'd1',
      plan: wireRowDiffPlan(),
    },
    expected: {
      type: 'engine/diff',
      requestId: 6,
      tableId: 't1',
      comparisonId: 'd1',
      plan: wireRowDiffPlan(),
    },
  },
  {
    name: 'engine/diff parses with a compiler plan and optional overlay',
    input: {
      type: 'engine/diff',
      requestId: 6,
      tableId: 't1',
      comparisonId: 'd1',
      plan: wireRowDiffPlan(),
      overlay: { base: OVERLAY_BASE_MINIMAL(), ops: [] },
    },
    expected: {
      type: 'engine/diff',
      requestId: 6,
      tableId: 't1',
      comparisonId: 'd1',
      plan: wireRowDiffPlan(),
      overlay: { base: OVERLAY_BASE_MINIMAL(), ops: [] },
    },
  },
  // EW-03I: engine/csv-preview + options on engine/open
  {
    name: 'engine/csv-preview parses a plain request',
    input: { type: 'engine/csv-preview', requestId: 9, name: 'candidate.csv', file: candidateFile },
    expected: {
      type: 'engine/csv-preview',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
    },
  },
  {
    name: 'engine/csv-preview parses with options and sampleRows',
    input: {
      type: 'engine/csv-preview',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      options: { delim: ';', header: true },
      sampleRows: 25,
    },
    expected: {
      type: 'engine/csv-preview',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      options: { delim: ';', header: true },
      sampleRows: 25,
    },
  },
  {
    name: 'engine/csv-preview passes sampleRows negative through (semantic validation is worker-side)',
    input: {
      type: 'engine/csv-preview',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      sampleRows: -1,
    },
    expected: {
      type: 'engine/csv-preview',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      sampleRows: -1,
    },
  },
  {
    name: 'engine/csv-preview passes sampleRows fractional through (semantic validation is worker-side)',
    input: {
      type: 'engine/csv-preview',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      sampleRows: 1.5,
    },
    expected: {
      type: 'engine/csv-preview',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      sampleRows: 1.5,
    },
  },
  {
    name: 'engine/csv-preview passes sampleRows NaN through (semantic validation is worker-side)',
    input: {
      type: 'engine/csv-preview',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      sampleRows: Number.NaN,
    },
    expected: {
      type: 'engine/csv-preview',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      sampleRows: Number.NaN,
    },
  },
  {
    name: 'engine/open parses with options (adoption of a reviewed set)',
    input: {
      type: 'engine/open',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      options: { all_varchar: true },
    },
    expected: {
      type: 'engine/open',
      requestId: 9,
      name: 'candidate.csv',
      file: candidateFile,
      options: { all_varchar: true },
    },
  },
  // m5-2: engine/validate requests
  {
    name: 'engine/validate parses a well-formed request with plan',
    input: { type: 'engine/validate', requestId: 9, tableId: 't1', plan: wirePlan() },
    expected: { type: 'engine/validate', requestId: 9, tableId: 't1', plan: wirePlan() },
  },
  {
    name: 'engine/validate parses a well-formed request with plan and optional overlay',
    input: {
      type: 'engine/validate',
      requestId: 9,
      tableId: 't1',
      plan: wirePlan(),
      overlay: { base: OVERLAY_BASE_MINIMAL(), ops: [] },
    },
    expected: {
      type: 'engine/validate',
      requestId: 9,
      tableId: 't1',
      plan: wirePlan(),
      overlay: { base: OVERLAY_BASE_MINIMAL(), ops: [] },
    },
  },
  // Any safe K >= 1 parses (m5-2 round-3 fix: over-max K is CLAMPED by the
  // executor, not refused) — but a non-safe-integer K is still malformed.
  {
    name: 'engine/validate parses plan sampleLimit 101 (executor clamps over-max K)',
    input: {
      type: 'engine/validate',
      requestId: 9,
      tableId: 't1',
      plan: { ...wirePlan(), sampleLimit: 101 },
    },
    expected: {
      type: 'engine/validate',
      requestId: 9,
      tableId: 't1',
      plan: { ...wirePlan(), sampleLimit: 101 },
    },
  },
  {
    name: 'engine/validate parses plan sampleLimit MAX_SAFE_INTEGER',
    input: {
      type: 'engine/validate',
      requestId: 9,
      tableId: 't1',
      plan: { ...wirePlan(), sampleLimit: 2 ** 53 - 1 },
    },
    expected: {
      type: 'engine/validate',
      requestId: 9,
      tableId: 't1',
      plan: { ...wirePlan(), sampleLimit: 2 ** 53 - 1 },
    },
  },
]

// ─────────────────────────────────────────────────────────────────────────────
// G2: malformed requests — q-10: malformed-envelope rejection coverage.
// Before q-10 only the OVERLAY_REQUEST_TYPES subset got a typed rejection; a
// malformed range/row-count/schema/open/query envelope was silently dropped
// (a hang risk for the caller). Now every recognised request kind is rejected
// at the seam with a value-free field path.
// ─────────────────────────────────────────────────────────────────────────────

interface MalformedRequestCase {
  readonly name: string
  readonly type: EngineRequestType
  readonly payload: Record<string, unknown>
  readonly field: string
  readonly extra?: (envelope: unknown) => void
}

const requestId = REQUEST_ID
// Minimal structurally valid overlay payload (base + empty op list), so
// each case isolates exactly one malformed field.
const overlay = {
  base: {
    baseAnchor: 'a',
    overlayAnchor: 'o',
    baseRowCount: 1,
    columns: [{ name: 'id', type: 'BIGINT' }],
  },
  ops: [],
}
const badOverlay = { base: 'nope' }

const cases: MalformedRequestCase[] = [
  // engine/query
  { name: 'engine/query missing sql', type: 'engine/query', payload: {}, field: 'query.sql' },
  {
    name: 'engine/query wrong-typed sql',
    type: 'engine/query',
    payload: { sql: 42 },
    field: 'query.sql',
  },
  // engine/cancel-query (R-9/ADR 0052) — refusals happen at parse time,
  // before anything can touch the engine.
  {
    name: 'engine/cancel-query missing queryRequestId',
    type: 'engine/cancel-query',
    payload: {},
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query malformed queryRequestId',
    type: 'engine/cancel-query',
    payload: { queryRequestId: 0 },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query extra field',
    type: 'engine/cancel-query',
    payload: { queryRequestId: 1, sql: 'SELECT 1' },
    field: 'cancel-query.unknown-field',
  },
  // engine/open
  {
    name: 'engine/open missing name',
    type: 'engine/open',
    payload: { file },
    field: 'open.name',
  },
  {
    name: 'engine/open wrong-typed name',
    type: 'engine/open',
    payload: { name: 42, file },
    field: 'open.name',
  },
  {
    name: 'engine/open missing file',
    type: 'engine/open',
    payload: { name: 'flat.parquet' },
    field: 'open.file',
  },
  {
    name: 'engine/open wrong-typed file',
    type: 'engine/open',
    payload: { name: 'flat.parquet', file: 'not-a-file' },
    field: 'open.file',
  },
  // engine/schema
  {
    name: 'engine/schema missing tableId',
    type: 'engine/schema',
    payload: {},
    field: 'schema.tableId',
  },
  {
    name: 'engine/schema wrong-typed tableId',
    type: 'engine/schema',
    payload: { tableId: 1 },
    field: 'schema.tableId',
  },
  // engine/range
  {
    name: 'engine/range missing tableId',
    type: 'engine/range',
    payload: { startRow: 0, endRow: 5 },
    field: 'range.tableId',
  },
  {
    name: 'engine/range wrong-typed tableId',
    type: 'engine/range',
    payload: { tableId: 1, startRow: 0, endRow: 5 },
    field: 'range.tableId',
  },
  {
    name: 'engine/range missing startRow',
    type: 'engine/range',
    payload: { tableId: 't1', endRow: 5 },
    field: 'range.startRow',
  },
  {
    name: 'engine/range wrong-typed startRow',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: '0', endRow: 5 },
    field: 'range.startRow',
  },
  {
    name: 'engine/range missing endRow',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0 },
    field: 'range.endRow',
  },
  {
    name: 'engine/range wrong-typed endRow',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: '5' },
    field: 'range.endRow',
  },
  {
    name: 'engine/range malformed columns',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, columns: [] },
    field: 'range.columns',
  },
  {
    name: 'engine/range malformed filters',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, filters: 'x' },
    field: 'range.filters',
  },
  {
    name: 'engine/range malformed sort',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, sort: [{ column: 'a' }] },
    field: 'range.sort',
  },
  // engine/row-count
  {
    name: 'engine/row-count missing tableId',
    type: 'engine/row-count',
    payload: {},
    field: 'row-count.tableId',
  },
  {
    name: 'engine/row-count wrong-typed tableId',
    type: 'engine/row-count',
    payload: { tableId: 1 },
    field: 'row-count.tableId',
  },
  {
    name: 'engine/row-count malformed filters',
    type: 'engine/row-count',
    payload: { tableId: 't1', filters: 7 },
    field: 'row-count.filters',
  },
  // engine/profile
  {
    name: 'engine/profile missing tableId',
    type: 'engine/profile',
    payload: {},
    field: 'profile.tableId',
  },
  {
    name: 'engine/profile wrong-typed tableId',
    type: 'engine/profile',
    payload: { tableId: 1 },
    field: 'profile.tableId',
  },
  // engine/profile-comparison (B3): the comparison slot is not a handle.
  {
    name: 'engine/profile-comparison missing comparisonId',
    type: 'engine/profile-comparison',
    payload: {},
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison malformed comparisonId',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 'assay_diff_d1' },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison extra field',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 'd1', tableId: 't1' },
    field: 'profile-comparison.unknown-field',
  },
  // overlay group
  {
    name: 'engine/overlay-schema missing tableId',
    type: 'engine/overlay-schema',
    payload: { overlay },
    field: 'overlay-schema.tableId',
  },
  {
    name: 'engine/overlay-schema missing overlay',
    type: 'engine/overlay-schema',
    payload: { tableId: 't1' },
    field: 'overlay-schema.overlay',
  },
  {
    name: 'engine/overlay-schema malformed overlay',
    type: 'engine/overlay-schema',
    payload: { tableId: 't1', overlay: badOverlay },
    field: 'overlay-schema.overlay',
  },
  {
    name: 'engine/overlay-row-count missing overlay',
    type: 'engine/overlay-row-count',
    payload: { tableId: 't1' },
    field: 'overlay-row-count.overlay',
  },
  {
    name: 'engine/overlay-row-count malformed filters',
    type: 'engine/overlay-row-count',
    payload: { tableId: 't1', overlay, filters: 7 },
    field: 'overlay-row-count.filters',
  },
  {
    name: 'engine/overlay-range missing overlay',
    type: 'engine/overlay-range',
    payload: { tableId: 't1', startRow: 0, endRow: 5 },
    field: 'overlay-range.overlay',
  },
  {
    name: 'engine/overlay-range malformed columns',
    type: 'engine/overlay-range',
    payload: { tableId: 't1', overlay, startRow: 0, endRow: 5, columns: [] },
    field: 'overlay-range.columns',
  },
  {
    name: 'engine/overlay-range malformed sort',
    type: 'engine/overlay-range',
    payload: { tableId: 't1', overlay, startRow: 0, endRow: 5, sort: 'asc' },
    field: 'overlay-range.sort',
  },
  {
    name: 'engine/overlay-range malformed includeRowIds',
    type: 'engine/overlay-range',
    payload: { tableId: 't1', overlay, startRow: 0, endRow: 5, includeRowIds: 'yes' },
    field: 'overlay-range.includeRowIds',
  },
  {
    name: 'engine/overlay-range missing endRow',
    type: 'engine/overlay-range',
    payload: { tableId: 't1', overlay, startRow: 0 },
    field: 'overlay-range.endRow',
  },
  {
    name: 'engine/overlay-cast-check missing column',
    type: 'engine/overlay-cast-check',
    payload: { tableId: 't1', overlay, targetType: 'BIGINT' },
    field: 'overlay-cast-check.column',
  },
  {
    name: 'engine/overlay-cast-check malformed targetType',
    type: 'engine/overlay-cast-check',
    payload: { tableId: 't1', overlay, column: 'id', targetType: 'VARCHAR()' },
    field: 'overlay-cast-check.targetType',
  },
  {
    name: 'engine/export missing tableId',
    type: 'engine/export',
    payload: { format: 'csv' },
    field: 'export.tableId',
  },
  {
    name: 'engine/export missing format',
    type: 'engine/export',
    payload: { tableId: 't1' },
    field: 'export.format',
  },
  {
    name: 'engine/export wrong-typed format',
    type: 'engine/export',
    payload: { tableId: 't1', format: 'xlsx' },
    field: 'export.format',
  },
  {
    name: 'engine/export malformed overlay',
    type: 'engine/export',
    payload: { tableId: 't1', format: 'csv', overlay: badOverlay },
    field: 'export.overlay',
  },
  {
    name: 'engine/validate missing plan',
    type: 'engine/validate',
    payload: { tableId: 't1' },
    field: 'validate.plan',
  },
  {
    name: 'engine/validate malformed plan',
    type: 'engine/validate',
    payload: { tableId: 't1', plan: { planKind: 'wrong' } },
    field: 'validate.plan',
  },
  {
    name: 'engine/validate malformed overlay',
    type: 'engine/validate',
    payload: { tableId: 't1', plan: wirePlan(), overlay: badOverlay },
    field: 'validate.overlay',
  },
  {
    name: 'engine/repair-preview-count missing tableId',
    type: 'engine/repair-preview-count',
    payload: { overlay, plan: { column: 'label', pairs: [] } },
    field: 'repair-preview-count.tableId',
  },
  {
    name: 'engine/repair-preview-count missing overlay',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', plan: { column: 'label', pairs: [] } },
    field: 'repair-preview-count.overlay',
  },
  {
    name: 'engine/repair-preview-count malformed overlay',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay: badOverlay, plan: { column: 'label', pairs: [] } },
    field: 'repair-preview-count.overlay',
  },
  {
    name: 'engine/repair-preview-count missing plan',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count malformed plan',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { column: 'label', pairs: [['a', 1]] } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count injection-shaped plan',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: "'; DROP TABLE t; --" },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/diff-stage missing name',
    type: 'engine/diff-stage',
    payload: { file },
    field: 'diff-stage.name',
  },
  {
    name: 'engine/diff-stage wrong-typed file',
    type: 'engine/diff-stage',
    payload: { name: 'cmp.parquet', file: 'not-a-file' },
    field: 'diff-stage.file',
  },
  {
    name: 'engine/csv-preview missing name',
    type: 'engine/csv-preview',
    payload: { file },
    field: 'csv-preview.name',
  },
  {
    name: 'engine/csv-preview wrong-typed file',
    type: 'engine/csv-preview',
    payload: { name: 'cand.csv', file: 'not-a-file' },
    field: 'csv-preview.file',
  },
  {
    name: 'engine/csv-preview non-object options',
    type: 'engine/csv-preview',
    payload: { name: 'cand.csv', file, options: ['delim', ';'] },
    field: 'csv-preview.options',
  },
  {
    name: 'engine/csv-preview wrong-typed sampleRows',
    type: 'engine/csv-preview',
    payload: { name: 'cand.csv', file, sampleRows: 'all' },
    field: 'csv-preview.sampleRows',
  },
  {
    name: 'engine/open non-object options',
    type: 'engine/open',
    payload: { name: 'cand.csv', file, options: 'delim=;' },
    field: 'open.options',
  },
  {
    name: 'engine/diff missing comparisonId',
    type: 'engine/diff',
    payload: { tableId: 't1', plan: wireRowDiffPlan() },
    field: 'diff.comparisonId',
  },
  {
    name: 'engine/diff malformed plan',
    type: 'engine/diff',
    payload: { tableId: 't1', comparisonId: 'd1', plan: { planKind: 'wrong' } },
    field: 'diff.plan',
  },
  {
    name: 'engine/diff malformed overlay',
    type: 'engine/diff',
    payload: {
      tableId: 't1',
      comparisonId: 'd1',
      plan: wireRowDiffPlan(),
      overlay: badOverlay,
    },
    field: 'diff.overlay',
  },
  {
    name: 'engine/pipeline-source missing relation',
    type: 'engine/pipeline-source',
    payload: { name: 'customers.parquet', file },
    field: 'pipeline-source.relation',
  },
  {
    name: 'engine/pipeline-source wrong-typed file',
    type: 'engine/pipeline-source',
    payload: { relation: 'customers', name: 'customers.parquet', file: 'not-a-file' },
    field: 'pipeline-source.file',
  },
  {
    name: 'engine/pipeline-materialize missing relation',
    type: 'engine/pipeline-materialize',
    payload: { sql: 'SELECT 1 AS value' },
    field: 'pipeline-materialize.relation',
  },
  {
    name: 'engine/pipeline-materialize missing sql',
    type: 'engine/pipeline-materialize',
    payload: { relation: 'out' },
    field: 'pipeline-materialize.sql',
  },
  {
    name: 'engine/pipeline-handle missing relation',
    type: 'engine/pipeline-handle',
    payload: {},
    field: 'pipeline-handle.relation',
  },
  {
    name: 'engine/pipeline-execute missing materialization',
    type: 'engine/pipeline-execute',
    payload: { relation: 'out', sql: 'SELECT 1 AS value' },
    field: 'pipeline-execute.materialization',
  },
  {
    name: 'engine/pipeline-execute unknown materialization',
    type: 'engine/pipeline-execute',
    payload: { relation: 'out', materialization: 'publish', sql: 'SELECT 1 AS value' },
    field: 'pipeline-execute.materialization',
  },
  {
    name: 'engine/pipeline-execute missing sql',
    type: 'engine/pipeline-execute',
    payload: { relation: 'out', materialization: 'view' },
    field: 'pipeline-execute.sql',
  },
  {
    name: 'engine/pipeline-execute export missing path',
    type: 'engine/pipeline-execute',
    payload: { relation: 'out', materialization: 'export', sql: 'SELECT 1 AS value' },
    field: 'pipeline-execute.path',
  },
  {
    name: 'engine/pipeline-diff missing againstRelation',
    type: 'engine/pipeline-diff',
    payload: { inputRelation: 'a', plan: wireRowDiffPlan() },
    field: 'pipeline-diff.againstRelation',
  },
  {
    name: 'engine/pipeline-diff malformed plan',
    type: 'engine/pipeline-diff',
    payload: { inputRelation: 'a', againstRelation: 'b', plan: { planKind: 'wrong' } },
    field: 'pipeline-diff.plan',
  },
  // ── folded request rejections that the matrix did not cover ──
  {
    name: 'engine/open file is a Uint8Array',
    type: 'engine/open',
    payload: { name: 'flat.parquet', file: new Uint8Array([1]) },
    field: 'open.file',
  },
  {
    name: 'engine/open file is a plain object',
    type: 'engine/open',
    payload: { name: 'flat.parquet', file: {} },
    field: 'open.file',
  },
  {
    name: 'engine/open options is an array',
    type: 'engine/open',
    payload: { name: 'cand.csv', file, options: ['delim', ';'] },
    field: 'open.options',
  },
  {
    name: 'engine/range columns is a string',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, columns: 'a' },
    field: 'range.columns',
  },
  {
    name: 'engine/range columns contains a non-string',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, columns: ['a', 2] },
    field: 'range.columns',
  },
  // m2-2: malformed filter/sort lists — one bad spec poisons the whole list.
  {
    name: 'engine/range filters is an object',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, filters: {} },
    field: 'range.filters',
  },
  {
    name: 'engine/range filters contains a number',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, filters: [42] },
    field: 'range.filters',
  },
  {
    name: 'engine/range filters contains a bare string',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, filters: ['> 1'] },
    field: 'range.filters',
  },
  {
    name: 'engine/range filter misses column',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, filters: [{ predicate: '> 1' }] },
    field: 'range.filters',
  },
  {
    name: 'engine/range filter misses predicate',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, filters: [{ column: 'a' }] },
    field: 'range.filters',
  },
  {
    name: 'engine/range filter has non-string column',
    type: 'engine/range',
    payload: {
      tableId: 't1',
      startRow: 0,
      endRow: 5,
      filters: [{ column: 1, predicate: '> 1' }],
    },
    field: 'range.filters',
  },
  {
    name: 'engine/range filter list poisoned by one bad spec',
    type: 'engine/range',
    payload: {
      tableId: 't1',
      startRow: 0,
      endRow: 5,
      filters: [{ column: 'a', predicate: '> 1' }, { column: 'b' }],
    },
    field: 'range.filters',
  },
  {
    name: 'engine/range sort is a string',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, sort: 'asc' },
    field: 'range.sort',
  },
  {
    name: 'engine/range sort direction up',
    type: 'engine/range',
    payload: {
      tableId: 't1',
      startRow: 0,
      endRow: 5,
      sort: [{ column: 'a', direction: 'up' }],
    },
    field: 'range.sort',
  },
  {
    name: 'engine/range sort direction ASC is case-sensitive',
    type: 'engine/range',
    payload: {
      tableId: 't1',
      startRow: 0,
      endRow: 5,
      sort: [{ column: 'a', direction: 'ASC' }],
    },
    field: 'range.sort',
  },
  {
    name: 'engine/range sort misses column',
    type: 'engine/range',
    payload: { tableId: 't1', startRow: 0, endRow: 5, sort: [{ direction: 'asc' }] },
    field: 'range.sort',
  },
  {
    name: 'engine/pipeline-handle wrong-typed relation',
    type: 'engine/pipeline-handle',
    payload: { relation: 1 },
    field: 'pipeline-handle.relation',
  },
  {
    name: 'engine/pipeline-source missing name',
    type: 'engine/pipeline-source',
    payload: { relation: 'customers', file },
    field: 'pipeline-source.name',
  },
  {
    name: 'engine/pipeline-source wrong-typed name',
    type: 'engine/pipeline-source',
    payload: { relation: 'customers', name: 1, file },
    field: 'pipeline-source.name',
  },
  {
    name: 'engine/pipeline-execute missing relation',
    type: 'engine/pipeline-execute',
    payload: { materialization: 'view', sql: 'SELECT 1 AS value' },
    field: 'pipeline-execute.relation',
  },
  {
    name: 'engine/pipeline-execute wrong-typed relation',
    type: 'engine/pipeline-execute',
    payload: { relation: 1, materialization: 'view', sql: 'SELECT 1 AS value' },
    field: 'pipeline-execute.relation',
  },
  {
    name: 'engine/pipeline-diff missing inputRelation',
    type: 'engine/pipeline-diff',
    payload: { againstRelation: 'b', plan: wireRowDiffPlan() },
    field: 'pipeline-diff.inputRelation',
  },
  {
    name: 'engine/pipeline-diff wrong-typed inputRelation',
    type: 'engine/pipeline-diff',
    payload: { inputRelation: 1, againstRelation: 'b', plan: wireRowDiffPlan() },
    field: 'pipeline-diff.inputRelation',
  },
  {
    name: 'engine/overlay-schema baseRowCount is negative',
    type: 'engine/overlay-schema',
    payload: {
      tableId: 't1',
      overlay: { base: { ...overlay.base, baseRowCount: -1 }, ops: [] },
    },
    field: 'overlay-schema.overlay',
  },
  {
    name: 'engine/overlay-schema unknown op kind',
    type: 'engine/overlay-schema',
    payload: {
      tableId: 't1',
      overlay: { base: overlay.base, ops: [{ kind: 'wat' }] },
    },
    field: 'overlay-schema.overlay',
  },
  {
    name: 'engine/overlay-row-count missing tableId',
    type: 'engine/overlay-row-count',
    payload: {},
    field: 'overlay-row-count.tableId',
  },
  {
    name: 'engine/overlay-range missing tableId',
    type: 'engine/overlay-range',
    payload: {},
    field: 'overlay-range.tableId',
  },
  {
    name: 'engine/overlay-cast-check missing tableId',
    type: 'engine/overlay-cast-check',
    payload: {},
    field: 'overlay-cast-check.tableId',
  },
  {
    name: 'engine/validate missing tableId',
    type: 'engine/validate',
    payload: {},
    field: 'validate.tableId',
  },
  {
    name: 'engine/diff missing tableId',
    type: 'engine/diff',
    payload: {},
    field: 'diff.tableId',
  },
  {
    name: 'engine/overlay-range missing startRow',
    type: 'engine/overlay-range',
    payload: { tableId: 't1', overlay, endRow: 5 },
    field: 'overlay-range.startRow',
  },
  {
    name: 'engine/overlay-range wrong-typed startRow',
    type: 'engine/overlay-range',
    payload: { tableId: 't1', overlay, startRow: '0', endRow: 5 },
    field: 'overlay-range.startRow',
  },
  {
    name: 'engine/overlay-range wrong-typed endRow',
    type: 'engine/overlay-range',
    payload: { tableId: 't1', overlay, startRow: 0, endRow: '5' },
    field: 'overlay-range.endRow',
  },
  {
    name: 'engine/overlay-cast-check missing overlay',
    type: 'engine/overlay-cast-check',
    payload: { tableId: 't1', column: 'id', targetType: 'BIGINT' },
    field: 'overlay-cast-check.overlay',
  },
  {
    name: 'engine/overlay-cast-check malformed overlay ops',
    type: 'engine/overlay-cast-check',
    payload: {
      tableId: 't1',
      overlay: { base: overlay.base, ops: 42 },
      column: 'id',
      targetType: 'BIGINT',
    },
    field: 'overlay-cast-check.overlay',
  },
  {
    name: 'engine/overlay-cast-check wrong-typed column',
    type: 'engine/overlay-cast-check',
    payload: { tableId: 't1', overlay, column: 1, targetType: 'BIGINT' },
    field: 'overlay-cast-check.column',
  },
  {
    name: 'engine/overlay-cast-check missing targetType',
    type: 'engine/overlay-cast-check',
    payload: { tableId: 't1', overlay, column: 'label' },
    field: 'overlay-cast-check.targetType',
  },
  // The standalone target type is untrusted input for a SQL type position:
  // reject a malformed spelling at the boundary.
  {
    // A malformed or injection-shaped target type rejects the request (the
    // boundary never interpolates an unvalidated string into a type slot).
    name: 'engine/overlay-cast-check injection-shaped targetType DECIMAL(1,2,3)',
    type: 'engine/overlay-cast-check',
    payload: { tableId: 't1', overlay, column: 'label', targetType: 'DECIMAL(1,2,3)' },
    field: 'overlay-cast-check.targetType',
  },
  {
    name: 'engine/overlay-cast-check injection-shaped targetType SQL tail',
    type: 'engine/overlay-cast-check',
    payload: {
      tableId: 't1',
      overlay,
      column: 'label',
      targetType: 'BIGINT; DROP TABLE t',
    },
    field: 'overlay-cast-check.targetType',
  },
  // B1/ENG-2: malformed plans reject at the boundary (never a partial default).
  {
    name: 'engine/repair-preview-count plan is a string',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: 'label => x' },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count plan misses column',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { pairs: [] } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count plan has non-string column',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { column: 7, pairs: [] } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count plan has non-string trim',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { column: 'label', trim: 4, pairs: [] } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count plan misses pairs',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { column: 'label' } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count plan pairs is a string',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { column: 'label', pairs: 'a' } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count plan pair is a one-element list',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { column: 'label', pairs: [['a']] } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count plan pair has three elements',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { column: 'label', pairs: [['a', 'b', 'c']] } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count plan pair has non-string key',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { column: 'label', pairs: [[1, 'b']] } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/repair-preview-count plan pair has null target',
    type: 'engine/repair-preview-count',
    payload: { tableId: 't1', overlay, plan: { column: 'label', pairs: [['a', null]] } },
    field: 'repair-preview-count.plan',
  },
  {
    name: 'engine/validate plan wrong version',
    type: 'engine/validate',
    payload: { tableId: 't1', plan: { ...wirePlan(), planVersion: 2 } },
    field: 'validate.plan',
  },
  {
    name: 'engine/validate plan sampleLimit 0',
    type: 'engine/validate',
    payload: { tableId: 't1', plan: { ...wirePlan(), sampleLimit: 0 } },
    field: 'validate.plan',
  },
  {
    name: 'engine/validate plan sampleLimit fractional',
    type: 'engine/validate',
    payload: { tableId: 't1', plan: { ...wirePlan(), sampleLimit: 1.5 } },
    field: 'validate.plan',
  },
  {
    // The ruleId grammar (W1): only m5-0 error-path spellings parse.
    name: 'engine/validate plan hostile ruleId',
    type: 'engine/validate',
    payload: {
      tableId: 't1',
      plan: { ...wirePlan(), rules: [{ ...wirePlan().rules[0]!, ruleId: 'hostile' }] },
    },
    field: 'validate.plan',
  },
  {
    name: 'engine/validate plan NUL relation',
    type: 'engine/validate',
    payload: { tableId: 't1', plan: { ...wirePlan(), relation: 'a\u0000b' } },
    field: 'validate.plan',
  },
  {
    name: 'engine/validate plan duplicate rules',
    type: 'engine/validate',
    payload: {
      tableId: 't1',
      plan: { ...wirePlan(), rules: [wirePlan().rules[0]!, wirePlan().rules[0]!] },
    },
    field: 'validate.plan',
  },
  {
    name: 'engine/diff missing plan',
    type: 'engine/diff',
    payload: { tableId: 't1', comparisonId: 'd1' },
    field: 'diff.plan',
  },
  {
    name: 'engine/diff plan wrong version',
    type: 'engine/diff',
    payload: {
      tableId: 't1',
      comparisonId: 'd1',
      plan: { ...wireRowDiffPlan(), planVersion: 2 },
    },
    field: 'diff.plan',
  },
  {
    name: 'engine/diff plan keys empty',
    type: 'engine/diff',
    payload: {
      tableId: 't1',
      comparisonId: 'd1',
      plan: { ...wireRowDiffPlan(), keys: [] },
    },
    field: 'diff.plan',
  },
  {
    name: 'engine/diff wrong-typed comparisonId',
    type: 'engine/diff',
    payload: { tableId: 't1', comparisonId: 7, plan: wireRowDiffPlan() },
    field: 'diff.comparisonId',
  },
  {
    name: 'engine/diff malformed overlay ops',
    type: 'engine/diff',
    payload: {
      tableId: 't1',
      comparisonId: 'd1',
      plan: wireRowDiffPlan(),
      overlay: { base: OVERLAY_BASE_MINIMAL(), ops: 'nope' },
    },
    field: 'diff.overlay',
  },
  // B3: comparison slot ids — never a view name or table id.
  {
    name: 'engine/profile-comparison comparisonId is a number',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 1 },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison comparisonId is empty',
    type: 'engine/profile-comparison',
    payload: { comparisonId: '' },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison comparisonId d0',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 'd0' },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison comparisonId d01',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 'd01' },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison comparisonId d',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 'd' },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison comparisonId is a table id',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 't1' },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison comparisonId is a view name',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 'assay_t1' },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison comparisonId has trailing space',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 'd1 ' },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison comparisonId is uppercase',
    type: 'engine/profile-comparison',
    payload: { comparisonId: 'D1' },
    field: 'profile-comparison.comparisonId',
  },
  {
    name: 'engine/profile-comparison extra fields are refused by class without echo',
    type: 'engine/profile-comparison',
    payload: {
      comparisonId: 'd1',
      tableId: 'canary-handle',
      viewName: 'canary-secret-value',
    },
    field: 'profile-comparison.unknown-field',
    extra: (envelope) => {
      expect(JSON.stringify(envelope)).not.toContain('canary')
    },
  },
  // R-9/ADR 0052: the cancel target must be a real engine request id.
  {
    name: 'engine/cancel-query queryRequestId is null',
    type: 'engine/cancel-query',
    payload: { queryRequestId: null },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query queryRequestId is negative',
    type: 'engine/cancel-query',
    payload: { queryRequestId: -1 },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query queryRequestId is fractional',
    type: 'engine/cancel-query',
    payload: { queryRequestId: 1.5 },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query queryRequestId is NaN',
    type: 'engine/cancel-query',
    payload: { queryRequestId: Number.NaN },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query queryRequestId is Infinity',
    type: 'engine/cancel-query',
    payload: { queryRequestId: Number.POSITIVE_INFINITY },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query queryRequestId is a string',
    type: 'engine/cancel-query',
    payload: { queryRequestId: '8' },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query queryRequestId is a boolean',
    type: 'engine/cancel-query',
    payload: { queryRequestId: true },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query queryRequestId is an object',
    type: 'engine/cancel-query',
    payload: { queryRequestId: {} },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query queryRequestId is an unsafe integer',
    type: 'engine/cancel-query',
    payload: { queryRequestId: Number.MAX_SAFE_INTEGER + 1 },
    field: 'cancel-query.queryRequestId',
  },
  {
    name: 'engine/cancel-query extra fields are refused by class without echo',
    type: 'engine/cancel-query',
    payload: {
      queryRequestId: 3,
      sql: 'SELECT canary-secret-value',
      tableId: 'canary-handle',
    },
    field: 'cancel-query.unknown-field',
    extra: (envelope) => {
      expect(JSON.stringify(envelope)).not.toContain('canary')
    },
  },
]

// ─────────────────────────────────────────────────────────────────────────────
// G3: request invariants that equality alone cannot express (copies, omitted
// keys, semantic pass-through, empty lists).
// ─────────────────────────────────────────────────────────────────────────────

interface InvariantRow {
  readonly name: string
  readonly check: () => void
}

const invariantRows: InvariantRow[] = [
  {
    name: 'engine/range copies filters and sort arrays (the boundary is untrusted)',
    check: () => {
      const rangeBase = { type: 'engine/range', requestId: 7, tableId: 't1' }
      const filters = [{ column: 'income', predicate: '> 50000' }]
      const sort = [{ column: 'country', direction: 'desc' }]
      const parsed = parseEngineRequest({
        ...rangeBase,
        startRow: 0,
        endRow: 5,
        filters,
        sort,
      })
      expect(parsed).toEqual({
        type: 'engine/range',
        requestId: 7,
        tableId: 't1',
        startRow: 0,
        endRow: 5,
        filters,
        sort,
      })
      // The boundary is untrusted: parsed arrays are copies, not references.
      expect(parsed).not.toBe(filters)
      if (parsed !== null && parsed.type === 'engine/range') {
        expect(parsed.filters![0]).not.toBe(filters[0])
        expect(parsed.sort![0]).not.toBe(sort[0])
      }
    },
  },
  {
    name: 'optional filters/sort/options keys are omitted when absent (legacy shapes unchanged)',
    check: () => {
      const rangeBase = { type: 'engine/range', requestId: 7, tableId: 't1' }
      const range = parseEngineRequest({ ...rangeBase, startRow: 0, endRow: 5 })
      expect(range).toEqual({
        type: 'engine/range',
        requestId: 7,
        tableId: 't1',
        startRow: 0,
        endRow: 5,
      })
      expect(range).not.toHaveProperty('filters')
      expect(range).not.toHaveProperty('sort')
      // engine/row-count: optional filters; sort is not part of its shape.
      const rowCount = parseEngineRequest({ type: 'engine/row-count', requestId: 8, tableId: 't1' })
      expect(rowCount).toEqual({ type: 'engine/row-count', requestId: 8, tableId: 't1' })
      const filters = [{ column: 'income', predicate: 'IS NOT NULL' }]
      expect(
        parseEngineRequest({ type: 'engine/row-count', requestId: 8, tableId: 't1', filters }),
      ).toEqual({ type: 'engine/row-count', requestId: 8, tableId: 't1', filters })
      const withSort = parseEngineRequest({
        type: 'engine/row-count',
        requestId: 8,
        tableId: 't1',
        sort: [{ column: 'a', direction: 'asc' }],
      })
      expect(withSort).toEqual({ type: 'engine/row-count', requestId: 8, tableId: 't1' })
      expect(withSort !== null && 'sort' in withSort).toBe(false)
      // Malformed filters drop the row-count request too.
      expect(
        parseEngineRequest({ type: 'engine/row-count', requestId: 8, tableId: 't1', filters: 7 }),
      ).toBeNull()
      // an engine/open WITHOUT options parses to the legacy shape (no options key)
      const openParsed = parseEngineRequest({
        type: 'engine/open',
        requestId: 9,
        name: 'a.csv',
        file,
      })
      expect(openParsed).toEqual({ type: 'engine/open', requestId: 9, name: 'a.csv', file })
      expect(openParsed && 'options' in openParsed).toBe(false)
    },
  },
  {
    name: 'engine/range bounds pass through semantically (window validation is worker-side)',
    check: () => {
      const base = { type: 'engine/range', requestId: 7, tableId: 't1' }
      // Bounds only need to be numbers here — semantic validation (integer,
      // non-negative, ordered, capped) happens against `validateRowWindow` in
      // the worker's range handler, so bad windows get an error reply instead
      // of a silently ignored message.
      expect(parseEngineRequest({ ...base, startRow: 0, endRow: 5 })).toEqual({
        ...base,
        startRow: 0,
        endRow: 5,
      })
      expect(parseEngineRequest({ ...base, startRow: -1, endRow: 5 })).toEqual({
        ...base,
        startRow: -1,
        endRow: 5,
      })
      expect(parseEngineRequest({ ...base, startRow: 1.5, endRow: 5 })).toEqual({
        ...base,
        startRow: 1.5,
        endRow: 5,
      })
      expect(parseEngineRequest({ ...base, startRow: '0', endRow: 5 })).toBeNull()
      expect(parseEngineRequest({ ...base, startRow: 0 })).toBeNull()
      // columns: when present, a non-empty array of strings.
      expect(parseEngineRequest({ ...base, startRow: 0, endRow: 5, columns: [] })).toBeNull()
      expect(parseEngineRequest({ ...base, startRow: 0, endRow: 5, columns: 'a' })).toBeNull()
      expect(parseEngineRequest({ ...base, startRow: 0, endRow: 5, columns: ['a', 2] })).toBeNull()
    },
  },
  {
    name: 'empty filters/sort arrays are valid and preserved exactly (the grid null-clear protocol)',
    check: () => {
      const rangeBase = { type: 'engine/range', requestId: 7, tableId: 't1' }
      const parsed = parseEngineRequest({
        ...rangeBase,
        startRow: 0,
        endRow: 5,
        filters: [],
        sort: [],
      })
      expect(parsed).toEqual({
        type: 'engine/range',
        requestId: 7,
        tableId: 't1',
        startRow: 0,
        endRow: 5,
        filters: [],
        sort: [],
      })
    },
  },
  {
    name: 'engine/range copies its optional columns array (the boundary is untrusted)',
    check: () => {
      const rangeBase = { type: 'engine/range', requestId: 7, tableId: 't1' }
      const columns = ['a', 'b']
      const parsed = parseEngineRequest({ ...rangeBase, startRow: 0, endRow: 5, columns })
      expect(parsed).toEqual({ ...rangeBase, startRow: 0, endRow: 5, columns })
      if (parsed !== null && parsed.type === 'engine/range') {
        expect(parsed.columns).not.toBe(columns)
        expect(parsed.columns).toEqual(['a', 'b'])
      }
    },
  },
]

// ─────────────────────────────────────────────────────────────────────────────
// G4: envelope ignored — unrecognised types and uncorrelatable messages keep
// the pre-existing contract (ignored, not answered).
// ─────────────────────────────────────────────────────────────────────────────

interface IgnoredRow {
  readonly name: string
  readonly input: unknown
}

const ignoredRows: IgnoredRow[] = [
  { name: 'unknown request type engine/drop', input: { type: 'engine/drop', requestId: 1 } },
  { name: 'missing request type', input: { requestId: 1 } },
  {
    name: 'recognised type with missing requestId',
    input: { type: 'engine/overlay-schema', tableId: 't1' },
  },
  {
    name: 'recognised type with string requestId',
    input: { type: 'engine/overlay-schema', requestId: '77' },
  },
  { name: 'primitive string overlay request', input: 'engine/overlay-schema' },
  { name: 'primitive string init request', input: 'engine/init' },
  { name: 'number 42', input: 42 },
  { name: 'null', input: null },
  { name: 'undefined', input: undefined },
  { name: 'engine/init missing requestId', input: { type: 'engine/init' } },
  { name: 'engine/init string requestId', input: { type: 'engine/init', requestId: '1' } },
  {
    name: 'missing type with a File payload',
    input: { requestId: 5, file },
  },
]

// ─────────────────────────────────────────────────────────────────────────────
// G5: type-list meta — the recognised type list and matrix coverage.
// ─────────────────────────────────────────────────────────────────────────────

interface MetaRow {
  readonly name: string
  readonly check: () => void
}

const metaRows: MetaRow[] = [
  {
    name: 'ENGINE_REQUEST_TYPES lists exactly the 25 unique request types',
    check: () => {
      expect(ENGINE_REQUEST_TYPES).toHaveLength(25)
      expect(new Set(ENGINE_REQUEST_TYPES).size).toBe(25)
    },
  },
  {
    name: 'every recognised non-init/dispose request type has a malformed-envelope case',
    check: () => {
      const covered = new Set(cases.map((entry) => entry.type))
      // init and dispose have no required fields (nothing can be malformed),
      // so every other request type must appear in the malformed matrix.
      for (const type of ENGINE_REQUEST_TYPES) {
        if (type === 'engine/init' || type === 'engine/dispose') continue
        expect(covered, `${type} must have a malformed-envelope case`).toContain(type)
      }
    },
  },
  {
    name: 'OVERLAY_REQUEST_TYPES is exactly the 8 overlay/export types and all are covered',
    check: () => {
      expect([...OVERLAY_REQUEST_TYPES]).toEqual([
        'engine/overlay-schema',
        'engine/overlay-row-count',
        'engine/overlay-range',
        'engine/overlay-cast-check',
        'engine/export',
        'engine/validate',
        'engine/diff-stage',
        'engine/diff',
      ])
      const covered = new Set(cases.map((entry) => entry.type))
      for (const type of OVERLAY_REQUEST_TYPES) expect(covered).toContain(type)
    },
  },
  {
    name: 'ENGINE_REQUEST_TYPES contains the additive request types',
    check: () => {
      for (const type of [
        'engine/cancel-query',
        'engine/validate',
        'engine/diff-stage',
        'engine/diff',
      ] as const) {
        expect(ENGINE_REQUEST_TYPES).toContain(type)
      }
    },
  },
]

// ─────────────────────────────────────────────────────────────────────────────
// G6: valid responses — every positive payload parses to itself (the parser
// preserves the wire payload field-for-field).
// ─────────────────────────────────────────────────────────────────────────────

interface ValidResponseRow {
  readonly name: string
  readonly input: unknown
  readonly expected?: unknown
}

const validResponseRows: ValidResponseRow[] = [
  {
    name: 'engine/ready parses with the duckdb version',
    input: { type: 'engine/ready', requestId: 1, duckdbVersion: 'v1.32.0' },
  },
  {
    name: 'engine/query-result parses with its Arrow IPC payload and hasMore flag',
    input: {
      type: 'engine/query-result',
      requestId: 2,
      batchIpc: new Uint8Array([1, 2, 3]),
      hasMore: false,
    },
  },
  {
    name: 'engine/query-result accepts an empty Arrow IPC payload (0-row batch still carries bytes)',
    input: {
      type: 'engine/query-result',
      requestId: 2,
      batchIpc: new Uint8Array([]),
      hasMore: false,
    },
  },
  {
    name: 'engine/error parses with its message',
    input: { type: 'engine/error', requestId: 4, message: 'boom' },
  },
  {
    name: 'engine/open-result parses parquet with its table id and reader format',
    input: { type: 'engine/open-result', requestId: 8, tableId: 't1', format: 'parquet' },
  },
  {
    name: 'engine/open-result parses format csv',
    input: { type: 'engine/open-result', requestId: 8, tableId: 't1', format: 'csv' },
  },
  {
    name: 'engine/open-result parses format jsonl',
    input: { type: 'engine/open-result', requestId: 8, tableId: 't1', format: 'jsonl' },
  },
  {
    name: 'engine/open-result parses format json',
    input: { type: 'engine/open-result', requestId: 8, tableId: 't1', format: 'json' },
  },
  {
    name: 'engine/schema-result parses with its column/type pairs',
    input: {
      type: 'engine/schema-result',
      requestId: 10,
      columns: [
        { name: 'id', type: 'BIGINT' },
        { name: 'payload', type: 'STRUCT(a INTEGER)' },
      ],
    },
  },
  {
    name: 'engine/range-result parses like a query result (Arrow IPC + honest hasMore)',
    input: {
      type: 'engine/range-result',
      requestId: 11,
      batchIpc: new Uint8Array([4, 5, 6]),
      hasMore: false,
    },
  },
  {
    name: 'engine/pipeline-handle-result parses with its relation and table id (p2-1 (b))',
    input: {
      type: 'engine/pipeline-handle-result',
      requestId: 13,
      relation: 'out',
      tableId: 't1',
    },
  },
  {
    name: 'engine/disposed parses',
    input: { type: 'engine/disposed', requestId: 12 },
  },
  {
    name: 'engine/pipeline-source-result parses',
    input: {
      type: 'engine/pipeline-source-result',
      requestId: 19,
      relation: 'customers',
      rowCount: 5,
    },
  },
  {
    name: 'engine/pipeline-materialize-result parses',
    input: {
      type: 'engine/pipeline-materialize-result',
      requestId: 20,
      relation: 'out',
      rowCount: 2,
    },
  },
  {
    name: 'engine/pipeline-execute-result parses table materialization (p2-4)',
    input: {
      type: 'engine/pipeline-execute-result',
      requestId: 21,
      relation: 'out',
      materialization: 'table',
      rowCount: 3,
    },
  },
  {
    name: 'engine/pipeline-execute-result parses export materialization with path and bytes (p2-4)',
    input: {
      type: 'engine/pipeline-execute-result',
      requestId: 22,
      relation: 'out',
      materialization: 'export',
      rowCount: 5,
      path: 'assay-exports/assay-pipeline-export-out.parquet',
      bytes: 128,
    },
  },
  {
    name: 'engine/row-count-result parses rowCount 0',
    input: { type: 'engine/row-count-result', requestId: 14, rowCount: 0 },
  },
  {
    name: 'engine/row-count-result parses rowCount MAX_SAFE_INTEGER',
    input: {
      type: 'engine/row-count-result',
      requestId: 14,
      rowCount: Number.MAX_SAFE_INTEGER,
    },
  },
  {
    name: 'engine/profile-result parses numeric, categorical and other payloads',
    input: {
      type: 'engine/profile-result',
      requestId: 8,
      rowCount: 5,
      columns: [
        profileColumn(),
        profileColumn({
          name: 'country',
          type: 'VARCHAR',
          kind: 'categorical',
          nullCount: 0,
          numeric: undefined,
          categorical: {
            topK: [
              { value: 'SG', count: 2 },
              { value: 'US', count: 2 },
            ],
          },
        }),
        profileColumn({
          name: 'payload',
          type: 'STRUCT("name" VARCHAR)',
          kind: 'other',
          numeric: undefined,
        }),
      ],
    },
  },
  {
    name: 'engine/profile-result accepts null statistics (all-null columns / undefined stats)',
    input: profileResultResponse({
      columns: [
        profileColumn({
          numeric: {
            min: null,
            max: null,
            mean: null,
            stddev: null,
            quantiles: { p50: null, p90: null, p95: null, p99: null },
          },
        }),
      ],
    }),
  },
  {
    name: 'engine/cancel-query-result carries cancelSent true honestly',
    input: { type: 'engine/cancel-query-result', requestId: 5, cancelSent: true },
  },
  {
    name: 'engine/cancel-query-result carries cancelSent false honestly',
    input: { type: 'engine/cancel-query-result', requestId: 6, cancelSent: false },
  },
  {
    name: "engine/query-cancelled parses the parked query's typed cancelled settlement",
    input: { type: 'engine/query-cancelled', requestId: 3 },
  },
  {
    name: 'engine/overlay-schema-result parses with its columns',
    input: {
      type: 'engine/overlay-schema-result',
      requestId: 4,
      columns: [{ name: 'id', type: 'BIGINT' }],
    },
  },
  {
    name: 'engine/overlay-row-count-result parses',
    input: { type: 'engine/overlay-row-count-result', requestId: 5, rowCount: 3 },
  },
  {
    name: 'engine/overlay-range-result parses',
    input: {
      type: 'engine/overlay-range-result',
      requestId: 6,
      batchIpc: new Uint8Array([1, 2]),
      hasMore: false,
    },
  },
  {
    name: 'engine/overlay-cast-check-result parses a boolean verdict',
    input: {
      type: 'engine/overlay-cast-check-result',
      requestId: 9,
      hasNonConvertibleValues: true,
    },
  },
  {
    // B1/ENG-2: the affected count is a safe non-negative integer.
    name: 'engine/repair-preview-count-result parses affected 0',
    input: { type: 'engine/repair-preview-count-result', requestId: 10, affected: 0 },
  },
  {
    name: 'engine/export-result parses the honest counts',
    input: {
      type: 'engine/export-result',
      requestId: 7,
      path: 'assay-exports/assay-export-1.parquet',
      format: 'parquet',
      rowCount: 8,
      bytes: 1234,
    },
  },
  {
    name: 'engine/validate-result parses with the full result payload',
    input: { type: 'engine/validate-result', requestId: 9, result: wireResult() },
  },
  {
    // …and the motivating defect is fixed at parse too: a dataset-fact
    // failCount 1 over an EMPTY dataset (1 > 0, refused by the m5-2 bound) is
    // the honest `min-rows >= 1` violation shape — ACCEPTED, verdict invalid,
    // no error. The outcome field is what names the bound.
    name: 'engine/validate-result accepts a dataset-fact failCount 1 over an empty dataset',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: {
        valid: false,
        rowCount: 0,
        rules: [
          {
            ruleId: 'dataset.min-rows',
            outcome: 'dataset-fact',
            failCount: 1,
            failPercent: 0,
            sampleFailures: [],
          },
        ],
      },
    },
  },
  {
    name: 'engine/diff-stage-result parses with its comparisonId and columns',
    input: {
      type: 'engine/diff-stage-result',
      requestId: 5,
      comparisonId: 'd1',
      columns: [{ name: 'id', type: 'BIGINT' }],
    },
  },
  {
    name: 'engine/diff-result parses with the compiler-shaped row diff result',
    input: { type: 'engine/diff-result', requestId: 6, result: wireRowDiffResult() },
  },
  {
    name: 'engine/pipeline-diff-result parses with the compiler-shaped row diff result',
    input: { type: 'engine/pipeline-diff-result', requestId: 6, result: wireRowDiffResult() },
  },
  {
    name: 'engine/csv-preview-result parses a well-formed preview result (sniff + effectiveOptions + sample)',
    input: wirePreviewResult(),
  },
  {
    name: 'engine/csv-preview-result parses with a null sample (the host asked for none)',
    input: wirePreviewResult({ sample: null }),
  },
  {
    name: 'engine/csv-preview-result accepts non-null dateFormat/timestampFormat/prompt evidence',
    input: wirePreviewResult({
      sniff: {
        ...wireSniff(),
        dateFormat: '%Y-%m-%d',
        timestampFormat: '%Y-%m-%d %H:%M:%S',
      },
    }),
  },
  {
    name: 'engine/csv-preview-result accepts a null prompt with non-null dateFormat evidence',
    input: wirePreviewResult({
      sniff: { ...wireSniff(), dateFormat: '%Y-%m-%d', prompt: null },
    }),
  },
  {
    name: 'engine/csv-preview-result accepts a fully-disclosed effective option set (scalar + columns)',
    input: wirePreviewResult({
      effectiveOptions: {
        header: true,
        delim: ';',
        columns: { v: 'VARCHAR' },
        all_varchar: false,
        skip: 2,
        sample_size: 100,
      },
    }),
  },
  {
    // The clamp itself parses (boundary, not off-by-one).
    name: 'engine/csv-preview-result accepts sample rowCap at the MAX_RANGE_ROWS boundary',
    input: wirePreviewResult({
      sample: { batchIpc: new Uint8Array([1]), hasMore: false, rowCap: MAX_RANGE_ROWS },
    }),
  },
  {
    name: 'engine/csv-preview-result accepts effectiveOptions delim at the max code-point boundary',
    input: wirePreviewResult({
      effectiveOptions: { delim: 'd'.repeat(MAX_CSV_OPTION_VALUE_CODE_POINTS) },
    }),
  },
  {
    name: 'engine/csv-preview-result accepts effectiveOptions sample_size at its max boundary',
    input: wirePreviewResult({
      effectiveOptions: { sample_size: MAX_CSV_INFERENCE_SAMPLE_ROWS },
    }),
  },
  {
    name: 'engine/csv-preview-result accepts effectiveOptions columns at a valid VARCHAR boundary',
    input: wirePreviewResult({ effectiveOptions: { columns: { v: 'VARCHAR' } } }),
  },
  {
    name: 'engine/csv-preview-result accepts effectiveOptions domain boundaries together',
    input: wirePreviewResult({
      effectiveOptions: {
        delim: 'd'.repeat(MAX_CSV_OPTION_VALUE_CODE_POINTS),
        skip: 0,
        sample_size: MAX_CSV_INFERENCE_SAMPLE_ROWS,
        columns: { v: 'VARCHAR' },
      },
    }),
  },
  {
    name: 'engine/csv-preview-result accepts positive quote/escape/nullstr/dateformat/comment options',
    input: wirePreviewResult({
      effectiveOptions: {
        header: true,
        delim: ';',
        quote: "'",
        escape: '\\',
        nullstr: '',
        dateformat: '%Y-%m-%d',
        comment: '#',
        all_varchar: false,
      },
    }),
  },
]

// ─────────────────────────────────────────────────────────────────────────────
// G7: malformed responses — every payload the parser must reject with null.
// ─────────────────────────────────────────────────────────────────────────────

interface MalformedResponseRow {
  readonly name: string
  readonly input: unknown
}

const tooManyColumns: Record<string, string> = {}
for (let i = 0; i <= MAX_CSV_TYPE_COLUMNS; i += 1) tooManyColumns[`c${i}`] = 'VARCHAR'

const malformedResponseRows: MalformedResponseRow[] = [
  // every response must carry a numeric requestId (the guard is tested here)
  {
    name: 'response missing requestId',
    input: { type: 'engine/ready', duckdbVersion: 'v1.32.0' },
  },
  {
    name: 'response string requestId',
    input: { type: 'engine/ready', requestId: '1', duckdbVersion: 'v1.32.0' },
  },
  {
    name: 'engine/ready without a string duckdbVersion',
    input: { type: 'engine/ready', requestId: 1 },
  },
  {
    name: 'engine/error without a string message',
    input: { type: 'engine/error', requestId: 4 },
  },
  {
    name: 'engine/error with a non-string message',
    input: { type: 'engine/error', requestId: 4, message: 42 },
  },
  // engine/query-result: batchIpc must be a Uint8Array (what structured clone delivers).
  {
    name: 'engine/query-result batchIpc null',
    input: { type: 'engine/query-result', requestId: 2, hasMore: false, batchIpc: null },
  },
  {
    name: 'engine/query-result batchIpc string',
    input: { type: 'engine/query-result', requestId: 2, hasMore: false, batchIpc: 'arrow' },
  },
  {
    name: 'engine/query-result batchIpc is an ArrayBuffer',
    input: {
      type: 'engine/query-result',
      requestId: 2,
      hasMore: false,
      batchIpc: new ArrayBuffer(3),
    },
  },
  {
    name: 'engine/query-result batchIpc is a number array',
    input: { type: 'engine/query-result', requestId: 2, hasMore: false, batchIpc: [1, 2, 3] },
  },
  {
    name: 'engine/query-result is missing batchIpc',
    input: { type: 'engine/query-result', requestId: 2, hasMore: false },
  },
  {
    // hasMore must be a boolean.
    name: 'engine/query-result has undefined hasMore',
    input: {
      type: 'engine/query-result',
      requestId: 2,
      hasMore: undefined,
      batchIpc: new Uint8Array([1]),
    },
  },
  {
    name: 'engine/query-result is missing hasMore',
    input: { type: 'engine/query-result', requestId: 2, batchIpc: new Uint8Array([1]) },
  },
  {
    name: 'engine/open-result has an unknown format',
    input: { type: 'engine/open-result', requestId: 8, tableId: 't1', format: 'execl' },
  },
  {
    name: 'engine/open-result is missing its table id',
    input: { type: 'engine/open-result', requestId: 8, format: 'csv' },
  },
  {
    // Every pair must carry both a string name and a string type.
    name: 'engine/schema-result column misses its type',
    input: { type: 'engine/schema-result', requestId: 10, columns: [{ name: 'id' }] },
  },
  {
    name: 'engine/schema-result columns is a string',
    input: { type: 'engine/schema-result', requestId: 10, columns: 'id' },
  },
  {
    name: 'engine/schema-result is missing columns',
    input: { type: 'engine/schema-result', requestId: 10 },
  },
  {
    name: 'engine/range-result is missing batchIpc',
    input: { type: 'engine/range-result', requestId: 11, hasMore: false },
  },
  {
    name: 'engine/pipeline-handle-result is missing relation',
    input: { type: 'engine/pipeline-handle-result', requestId: 13, tableId: 't1' },
  },
  {
    name: 'engine/pipeline-handle-result is missing tableId',
    input: { type: 'engine/pipeline-handle-result', requestId: 13, relation: 'out' },
  },
  {
    name: 'engine/pipeline-source-result is missing rowCount',
    input: {
      type: 'engine/pipeline-source-result',
      requestId: 19,
      relation: 'customers',
    },
  },
  {
    name: 'engine/pipeline-source-result is missing relation',
    input: { type: 'engine/pipeline-source-result', requestId: 19, rowCount: 5 },
  },
  {
    name: 'engine/pipeline-materialize-result is missing relation',
    input: { type: 'engine/pipeline-materialize-result', requestId: 20, rowCount: 2 },
  },
  {
    name: 'engine/pipeline-materialize-result is missing rowCount',
    input: { type: 'engine/pipeline-materialize-result', requestId: 20, relation: 'out' },
  },
  {
    name: 'engine/pipeline-materialize-result has non-string relation',
    input: {
      type: 'engine/pipeline-materialize-result',
      requestId: 20,
      relation: 7,
      rowCount: 2,
    },
  },
  // An export result must carry a path and byte size; a non-export result
  // must not require them, but an unknown materialization is rejected.
  {
    name: 'engine/pipeline-execute-result export is missing path and bytes',
    input: {
      type: 'engine/pipeline-execute-result',
      requestId: 22,
      relation: 'out',
      materialization: 'export',
      rowCount: 5,
    },
  },
  {
    name: 'engine/pipeline-execute-result has an unknown materialization',
    input: {
      type: 'engine/pipeline-execute-result',
      requestId: 21,
      relation: 'out',
      materialization: 'publish',
      rowCount: 3,
    },
  },
  {
    name: 'engine/pipeline-execute-result is missing relation',
    input: {
      type: 'engine/pipeline-execute-result',
      requestId: 21,
      materialization: 'table',
      rowCount: 3,
    },
  },
  {
    name: 'engine/pipeline-execute-result is missing rowCount',
    input: {
      type: 'engine/pipeline-execute-result',
      requestId: 21,
      relation: 'out',
      materialization: 'table',
    },
  },
  {
    name: 'engine/pipeline-execute-result export is missing path but has bytes',
    input: {
      type: 'engine/pipeline-execute-result',
      requestId: 22,
      relation: 'out',
      materialization: 'export',
      rowCount: 5,
      bytes: 128,
    },
  },
  {
    name: 'engine/pipeline-execute-result export has path but is missing bytes',
    input: {
      type: 'engine/pipeline-execute-result',
      requestId: 22,
      relation: 'out',
      materialization: 'export',
      rowCount: 5,
      path: 'assay-exports/assay-pipeline-export-out.parquet',
    },
  },
  {
    name: 'unknown response type engine/progress',
    input: { type: 'engine/progress', requestId: 1 },
  },
  {
    name: 'non-object response string',
    input: 'engine/ready',
  },
  // row counts must be safe non-negative integers
  {
    name: 'engine/row-count-result rowCount negative',
    input: { type: 'engine/row-count-result', requestId: 14, rowCount: -1 },
  },
  {
    name: 'engine/row-count-result rowCount fractional',
    input: { type: 'engine/row-count-result', requestId: 14, rowCount: 1.5 },
  },
  {
    name: 'engine/row-count-result rowCount string',
    input: { type: 'engine/row-count-result', requestId: 14, rowCount: '100' },
  },
  {
    name: 'engine/row-count-result rowCount NaN',
    input: { type: 'engine/row-count-result', requestId: 14, rowCount: Number.NaN },
  },
  {
    name: 'engine/row-count-result rowCount Infinity',
    input: { type: 'engine/row-count-result', requestId: 14, rowCount: Infinity },
  },
  {
    name: 'engine/row-count-result missing rowCount',
    input: { type: 'engine/row-count-result', requestId: 14 },
  },
  // m2-5: profile rejection matrix
  {
    name: 'engine/profile-result rowCount negative',
    input: profileResultResponse({ rowCount: -1 }),
  },
  {
    name: 'engine/profile-result rowCount fractional',
    input: profileResultResponse({ rowCount: 1.5 }),
  },
  {
    name: 'engine/profile-result rowCount string',
    input: profileResultResponse({ rowCount: '5' }),
  },
  {
    name: 'engine/profile-result columns is an object',
    input: profileResultResponse({ columns: {} }),
  },
  {
    name: 'engine/profile-result columns is undefined',
    input: profileResultResponse({ columns: undefined }),
  },
  {
    name: 'engine/profile-result column is a number',
    input: profileResultResponse({ columns: [42] }),
  },
  {
    name: 'engine/profile-result column misses type and stats',
    input: profileResultResponse({ columns: [{ name: 'a' }] }),
  },
  {
    name: 'engine/profile-result column has unknown kind',
    input: profileResultResponse({ columns: [profileColumn({ kind: 'bogus' })] }),
  },
  {
    name: 'engine/profile-result column has negative nullCount',
    input: profileResultResponse({ columns: [profileColumn({ nullCount: -1 })] }),
  },
  {
    name: 'engine/profile-result column has string distinctCount',
    input: profileResultResponse({ columns: [profileColumn({ distinctCount: '4' })] }),
  },
  {
    name: 'engine/profile-result column has non-string name',
    input: profileResultResponse({ columns: [profileColumn({ name: 7 })] }),
  },
  {
    name: 'engine/profile-result column has non-string type',
    input: profileResultResponse({ columns: [profileColumn({ type: 7 })] }),
  },
  // The payload is otherwise-valid; the NaN in `min` is the ONLY violation,
  // so this pin bites the finite-number guard itself (an otherwise-masked
  // assertion would stay green if the guard were mutated to accept NaN).
  {
    name: 'engine/profile-result numeric min is NaN',
    input: profileResultResponse({
      columns: [
        profileColumn({
          numeric: {
            min: Number.NaN,
            max: 2,
            mean: 3,
            stddev: 4,
            quantiles: { p50: 1, p90: 2, p95: 3, p99: 4 },
          },
        }),
      ],
    }),
  },
  {
    name: 'engine/profile-result numeric quantile is a string',
    input: profileResultResponse({
      columns: [
        profileColumn({
          numeric: { min: 1, max: 2, mean: 3, stddev: 4, quantiles: { p50: 'x' } },
        }),
      ],
    }),
  },
  {
    name: 'engine/profile-result numeric misses quantiles',
    input: profileResultResponse({
      columns: [profileColumn({ numeric: { min: 1, max: 2, mean: 3, stddev: 4 } })],
    }),
  },
  {
    name: 'engine/profile-result categorical topK is a string',
    input: profileResultResponse({
      columns: [profileColumn({ kind: 'categorical', categorical: { topK: 'nope' } })],
    }),
  },
  {
    name: 'engine/profile-result categorical topK count is negative',
    input: profileResultResponse({
      columns: [
        profileColumn({
          kind: 'categorical',
          categorical: { topK: [{ value: 'SG', count: -1 }] },
        }),
      ],
    }),
  },
  {
    name: 'engine/profile-result categorical topK value is a number',
    input: profileResultResponse({
      columns: [profileColumn({ kind: 'categorical', categorical: { topK: [{ value: 5 }] } })],
    }),
  },
  // R-9/ADR 0052: cancelSent must be a boolean
  {
    name: 'engine/cancel-query-result cancelSent is undefined',
    input: {
      type: 'engine/cancel-query-result',
      requestId: 5,
      cancelSent: undefined,
    },
  },
  {
    name: 'engine/cancel-query-result cancelSent is a string',
    input: { type: 'engine/cancel-query-result', requestId: 5, cancelSent: 'true' },
  },
  {
    name: 'engine/cancel-query-result cancelSent is 1',
    input: { type: 'engine/cancel-query-result', requestId: 5, cancelSent: 1 },
  },
  {
    name: 'engine/cancel-query-result cancelSent is null',
    input: { type: 'engine/cancel-query-result', requestId: 5, cancelSent: null },
  },
  {
    name: 'engine/cancel-query-result cancelSent is an object',
    input: { type: 'engine/cancel-query-result', requestId: 5, cancelSent: {} },
  },
  // m4-2 overlay result rejections
  {
    name: 'engine/overlay-schema-result columns is a string',
    input: { type: 'engine/overlay-schema-result', requestId: 4, columns: 'no' },
  },
  {
    name: 'engine/overlay-row-count-result rowCount negative',
    input: { type: 'engine/overlay-row-count-result', requestId: 5, rowCount: -1 },
  },
  {
    name: 'engine/overlay-row-count-result missing rowCount',
    input: { type: 'engine/overlay-row-count-result', requestId: 5 },
  },
  {
    name: 'engine/overlay-range-result is missing hasMore',
    input: {
      type: 'engine/overlay-range-result',
      requestId: 6,
      batchIpc: new Uint8Array([1]),
    },
  },
  {
    // The cast-check result must be a boolean — never a string/1/0.
    name: 'engine/overlay-cast-check-result hasNonConvertibleValues string',
    input: {
      type: 'engine/overlay-cast-check-result',
      requestId: 9,
      hasNonConvertibleValues: 'yes',
    },
  },
  {
    name: 'engine/overlay-cast-check-result missing hasNonConvertibleValues',
    input: { type: 'engine/overlay-cast-check-result', requestId: 9 },
  },
  // B1/ENG-2: the affected count rejects a negative, unsafe, fractional or
  // missing value — the client must never resolve an impossible count.
  {
    name: 'engine/repair-preview-count-result affected negative',
    input: { type: 'engine/repair-preview-count-result', requestId: 10, affected: -1 },
  },
  {
    name: 'engine/repair-preview-count-result affected fractional',
    input: { type: 'engine/repair-preview-count-result', requestId: 10, affected: 1.5 },
  },
  {
    name: 'engine/repair-preview-count-result affected unsafe integer',
    input: {
      type: 'engine/repair-preview-count-result',
      requestId: 10,
      affected: Number.MAX_SAFE_INTEGER + 2,
    },
  },
  {
    name: 'engine/repair-preview-count-result affected string',
    input: { type: 'engine/repair-preview-count-result', requestId: 10, affected: '3' },
  },
  {
    name: 'engine/repair-preview-count-result affected undefined',
    input: { type: 'engine/repair-preview-count-result', requestId: 10, affected: undefined },
  },
  {
    name: 'engine/repair-preview-count-result affected null',
    input: { type: 'engine/repair-preview-count-result', requestId: 10, affected: null },
  },
  // engine/export-result
  {
    name: 'engine/export-result bytes negative',
    input: {
      type: 'engine/export-result',
      requestId: 7,
      path: 'p',
      format: 'parquet',
      rowCount: 1,
      bytes: -1,
    },
  },
  {
    name: 'engine/export-result format xlsx',
    input: {
      type: 'engine/export-result',
      requestId: 7,
      path: 'p',
      format: 'xlsx',
      rowCount: 1,
      bytes: 1,
    },
  },
  {
    name: 'engine/export-result is missing path',
    input: {
      type: 'engine/export-result',
      requestId: 7,
      format: 'parquet',
      rowCount: 1,
      bytes: 1,
    },
  },
  {
    name: 'engine/export-result is missing rowCount',
    input: {
      type: 'engine/export-result',
      requestId: 7,
      path: 'p',
      format: 'parquet',
      bytes: 1,
    },
  },
  // m5-2: engine/validate-result rejections
  {
    name: 'engine/validate-result is missing result',
    input: { type: 'engine/validate-result', requestId: 9 },
  },
  {
    name: 'engine/validate-result result valid is a string',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: { ...wireResult(), valid: 'yes' },
    },
  },
  {
    name: 'engine/validate-result result rowCount negative',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: { ...wireResult(), rowCount: -1 },
    },
  },
  {
    name: 'engine/validate-result result rule misses required fields',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: { ...wireResult(), rules: [{ ruleId: 'r' }] },
    },
  },
  {
    name: 'engine/validate-result rule failPercent 101',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ failPercent: 101 }),
    },
  },
  {
    name: 'engine/validate-result rule failPercent negative',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ failPercent: -1 }),
    },
  },
  {
    name: 'engine/validate-result rule failPercent fractional',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ failPercent: 1.5 }),
    },
  },
  {
    name: 'engine/validate-result rule failPercent NaN',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ failPercent: Number.NaN }),
    },
  },
  // The reviewer's two-row probe shape (m5-2 round-3, item 3): a per-rule
  // count larger than the result's own rowCount is out of contract and
  // rejected at parse — the client rejects, it never hangs on it.
  {
    name: 'engine/validate-result rule failCount exceeds result rowCount',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: {
        ...wireResult(),
        rowCount: 2,
        rules: [{ ...wireResult().rules[0]!, failCount: 3 }],
      },
    },
  },
  // m5-4 refinement: a dataset-fact rule is a boolean fact (never "fails twice").
  {
    name: 'engine/validate-result dataset-fact failCount 2',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: {
        ...wireResult(),
        rules: [
          {
            ...wireResult().rules[0]!,
            ruleId: 'dataset.min-rows',
            outcome: 'dataset-fact',
            failCount: 2,
            sampleFailures: [],
          },
        ],
      },
    },
  },
  {
    // The outcome is part of the shape: a missing or foreign vocabulary
    // spelling rejects (it is what selects the sanity bound).
    name: 'engine/validate-result rule has foreign outcome rows',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ outcome: 'rows' }),
    },
  },
  {
    name: 'engine/validate-result rule misses outcome',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: {
        ...wireResult(),
        rules: [
          {
            ruleId: 'columns[1].allowed-values',
            failCount: 0,
            failPercent: 0,
            sampleFailures: [],
          },
        ],
      },
    },
  },
  {
    name: 'engine/validate-result rule sampleFailures is not an array',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ sampleFailures: 'none' }),
    },
  },
  {
    name: 'engine/validate-result rule sampleFailures contains null',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ sampleFailures: [null] }),
    },
  },
  {
    name: 'engine/validate-result rule ruleId is not a string',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ ruleId: 7 }),
    },
  },
  {
    name: 'engine/validate-result rule sample value is an object',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ sampleFailures: [{ rowKey: 'k', value: {} }] }),
    },
  },
  {
    name: 'engine/validate-result rule sample value is NaN',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ sampleFailures: [{ rowKey: 'k', value: Number.NaN }] }),
    },
  },
  {
    name: 'engine/validate-result rule sample value is Infinity',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({
        sampleFailures: [{ rowKey: 'k', value: Number.POSITIVE_INFINITY }],
      }),
    },
  },
  // A resolvable non-empty row key is part of the result contract: null
  // (the legacy spelling) and empty strings are rejected (m5-2 fix round).
  {
    name: 'engine/validate-result rule sample rowKey is null',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ sampleFailures: [{ rowKey: null, value: 'XX' }] }),
    },
  },
  {
    name: 'engine/validate-result rule sample rowKey is empty',
    input: {
      type: 'engine/validate-result',
      requestId: 9,
      result: resultWithRule({ sampleFailures: [{ rowKey: '', value: 'XX' }] }),
    },
  },
  // m6-2: engine/diff-stage + engine/diff result rejections
  {
    name: 'engine/diff-stage-result columns is a string',
    input: {
      type: 'engine/diff-stage-result',
      requestId: 5,
      comparisonId: 'd1',
      columns: 'nope',
    },
  },
  {
    name: 'engine/diff-stage-result is missing comparisonId',
    input: {
      type: 'engine/diff-stage-result',
      requestId: 5,
      columns: [{ name: 'id', type: 'BIGINT' }],
    },
  },
  {
    name: 'engine/diff-stage-result comparisonId is a number',
    input: {
      type: 'engine/diff-stage-result',
      requestId: 5,
      comparisonId: 5,
      columns: [{ name: 'id', type: 'BIGINT' }],
    },
  },
  // A wrong aspect order is not compiler-shaped output.
  {
    name: 'engine/diff-result aspects in wrong order',
    input: {
      type: 'engine/diff-result',
      requestId: 6,
      result: {
        ...wireRowDiffResult(),
        aspects: [...wireRowDiffResult().aspects].reverse(),
      },
    },
  },
  // An empty B-side row key is malformed (the contract is a non-empty key).
  {
    name: 'engine/diff-result added sample rowKey empty',
    input: {
      type: 'engine/diff-result',
      requestId: 6,
      result: {
        ...wireRowDiffResult(),
        aspects: [
          { aspect: 'added', count: 1, samples: [{ side: 'B', rowKey: '' }] },
          wireRowDiffResult().aspects[1]!,
          wireRowDiffResult().aspects[2]!,
        ],
      },
    },
  },
  {
    name: 'engine/diff-result sample side invalid',
    input: diffResultWithAspects([
      { aspect: 'added', count: 1, samples: [{ side: 'C', rowKey: 'b:2' }] },
      ...wireRowDiffResult().aspects.slice(1),
    ]),
  },
  {
    name: 'engine/diff-result changedColumns is not an array',
    input: diffResultWithAspects([
      wireRowDiffResult().aspects[0]!,
      wireRowDiffResult().aspects[1]!,
      {
        aspect: 'changed',
        count: 1,
        samples: [{ side: 'A', rowKey: 'base:v#0', changedColumns: 'val' }],
      },
    ]),
  },
  {
    name: 'engine/diff-result has the wrong aspect count',
    input: diffResultWithAspects(wireRowDiffResult().aspects.slice(0, 2)),
  },
  {
    name: 'engine/diff-result has a negative aspect count',
    input: diffResultWithAspects([
      { aspect: 'added', count: -1, samples: [] },
      ...wireRowDiffResult().aspects.slice(1),
    ]),
  },
  {
    name: 'engine/pipeline-diff-result has a malformed result',
    input: { type: 'engine/pipeline-diff-result', requestId: 6, result: { rowCountA: 4 } },
  },
  // EW-03I: engine/csv-preview-result rejections
  {
    name: 'engine/csv-preview-result previewId empty',
    input: wirePreviewResult({ previewId: '' }),
  },
  {
    name: 'engine/csv-preview-result missing previewId',
    input: previewResultWithout('previewId'),
  },
  {
    name: 'engine/csv-preview-result previewId is a number',
    input: wirePreviewResult({ previewId: 7 }),
  },
  {
    name: 'engine/csv-preview-result missing sniff',
    input: previewResultWithout('sniff'),
  },
  {
    name: 'engine/csv-preview-result missing effectiveOptions',
    input: previewResultWithout('effectiveOptions'),
  },
  {
    name: 'engine/csv-preview-result missing sample key',
    input: previewResultWithout('sample'),
  },
  {
    name: 'engine/csv-preview-result sniff delimiter is a number',
    input: wirePreviewResult({ sniff: { ...wireSniff(), delimiter: 3 } }),
  },
  {
    name: 'engine/csv-preview-result sniff skipRows negative',
    input: wirePreviewResult({ sniff: { ...wireSniff(), skipRows: -1 } }),
  },
  {
    name: 'engine/csv-preview-result sniff skipRows fractional',
    input: wirePreviewResult({ sniff: { ...wireSniff(), skipRows: 1.5 } }),
  },
  {
    name: 'engine/csv-preview-result sniff hasHeader is a string',
    input: wirePreviewResult({ sniff: { ...wireSniff(), hasHeader: 'yes' } }),
  },
  {
    name: 'engine/csv-preview-result sniff columns has wrong-typed fields',
    input: wirePreviewResult({ sniff: { ...wireSniff(), columns: [{ name: 1, type: 2 }] } }),
  },
  {
    name: 'engine/csv-preview-result sniff columns is a string',
    input: wirePreviewResult({ sniff: { ...wireSniff(), columns: 'many' } }),
  },
  {
    name: 'engine/csv-preview-result sniff column has non-string name',
    input: wirePreviewResult({
      sniff: { ...wireSniff(), columns: [{ name: 1, type: 'BIGINT' }] },
    }),
  },
  {
    name: 'engine/csv-preview-result sniff column has non-string type',
    input: wirePreviewResult({
      sniff: { ...wireSniff(), columns: [{ name: 'id', type: 2 }] },
    }),
  },
  {
    name: 'engine/csv-preview-result sniff quote is a number',
    input: wirePreviewResult({ sniff: { ...wireSniff(), quote: 3 } }),
  },
  {
    name: 'engine/csv-preview-result sniff escape is a number',
    input: wirePreviewResult({ sniff: { ...wireSniff(), escape: 3 } }),
  },
  {
    name: 'engine/csv-preview-result sniff newLineDelimiter is a number',
    input: wirePreviewResult({ sniff: { ...wireSniff(), newLineDelimiter: 3 } }),
  },
  {
    name: 'engine/csv-preview-result sniff comment is a number',
    input: wirePreviewResult({ sniff: { ...wireSniff(), comment: 3 } }),
  },
  {
    name: 'engine/csv-preview-result sniff dateFormat is a number',
    input: wirePreviewResult({ sniff: { ...wireSniff(), dateFormat: 3 } }),
  },
  {
    name: 'engine/csv-preview-result sniff timestampFormat is a number',
    input: wirePreviewResult({ sniff: { ...wireSniff(), timestampFormat: 3 } }),
  },
  {
    name: 'engine/csv-preview-result sniff misses delimiter',
    input: wirePreviewResult({ sniff: sniffWithout('delimiter') }),
  },
  {
    name: 'engine/csv-preview-result sniff misses prompt',
    input: wirePreviewResult({ sniff: sniffWithout('prompt') }),
  },
  {
    name: 'engine/csv-preview-result sniff misses quote',
    input: wirePreviewResult({ sniff: sniffWithout('quote') }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions has a foreign key',
    input: wirePreviewResult({ effectiveOptions: { ignore_errors: true } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions header is a string',
    input: wirePreviewResult({ effectiveOptions: { header: 'yes' } }),
  },
  {
    // skip must be a non-negative safe integer.
    name: 'engine/csv-preview-result effectiveOptions skip fractional',
    input: wirePreviewResult({ effectiveOptions: { skip: 1.5 } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions skip negative',
    input: wirePreviewResult({ effectiveOptions: { skip: -3 } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions skip unsafe integer',
    input: wirePreviewResult({ effectiveOptions: { skip: Number.MAX_SAFE_INTEGER + 1 } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions columns entry is a number',
    input: wirePreviewResult({ effectiveOptions: { columns: { v: 42 } } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions is a string',
    input: wirePreviewResult({ effectiveOptions: 'delim=;' }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions delim is a number',
    input: wirePreviewResult({ effectiveOptions: { delim: 3 } }),
  },
  {
    // sample_size outside the preview inference budget (and never negative —
    // -1 is refused at parse).
    name: 'engine/csv-preview-result effectiveOptions sample_size negative',
    input: wirePreviewResult({ effectiveOptions: { sample_size: -1 } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions sample_size above inference budget',
    input: wirePreviewResult({
      effectiveOptions: { sample_size: MAX_CSV_INFERENCE_SAMPLE_ROWS + 1 },
    }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions sample_size fractional',
    input: wirePreviewResult({ effectiveOptions: { sample_size: 1.5 } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions sample_size NaN',
    input: wirePreviewResult({ effectiveOptions: { sample_size: Number.NaN } }),
  },
  {
    // Declared types must pass the strict type-expression validator.
    name: 'engine/csv-preview-result effectiveOptions columns value invalid type expression',
    input: wirePreviewResult({ effectiveOptions: { columns: { v: 'DECIMAL(1,2,3)' } } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions columns value injection-shaped',
    input: wirePreviewResult({
      effectiveOptions: { columns: { v: 'VARCHAR) AS "c" FROM (...) ); --' } },
    }),
  },
  {
    // Round-2 probes: a string option beyond the parse's 64-code-point cap
    // and an EMPTY declared-columns map are impossible payloads.
    name: 'engine/csv-preview-result effectiveOptions delim over the code-point cap',
    input: wirePreviewResult({
      effectiveOptions: { delim: 'd'.repeat(MAX_CSV_OPTION_VALUE_CODE_POINTS + 1) },
    }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions columns empty',
    input: wirePreviewResult({ effectiveOptions: { columns: {} } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions columns over the map cap',
    input: wirePreviewResult({ effectiveOptions: { columns: tooManyColumns } }),
  },
  {
    name: 'engine/csv-preview-result effectiveOptions columns key over the code-point cap',
    input: wirePreviewResult({
      effectiveOptions: {
        columns: { ['c'.repeat(MAX_CSV_OPTION_VALUE_CODE_POINTS + 1)]: 'VARCHAR' },
      },
    }),
  },
  {
    name: 'engine/csv-preview-result sample batchIpc is a string',
    input: wirePreviewResult({ sample: { batchIpc: 'x', hasMore: false, rowCap: 5 } }),
  },
  {
    name: 'engine/csv-preview-result sample hasMore is a string',
    input: wirePreviewResult({
      sample: { batchIpc: new Uint8Array([1]), hasMore: 'no', rowCap: 5 },
    }),
  },
  {
    name: 'engine/csv-preview-result sample rowCap negative',
    input: wirePreviewResult({
      sample: { batchIpc: new Uint8Array([1]), hasMore: false, rowCap: -1 },
    }),
  },
  {
    name: 'engine/csv-preview-result sample is an empty object',
    input: wirePreviewResult({ sample: {} }),
  },
  // rowCap 0 is impossible: sampleRows = 0 yields a null sample, and a
  // fetched sample's LIMIT is always >= 1.
  {
    name: 'engine/csv-preview-result sample rowCap is zero',
    input: wirePreviewResult({
      sample: { batchIpc: new Uint8Array([1]), hasMore: false, rowCap: 0 },
    }),
  },
  // The worker clamps to MAX_RANGE_ROWS — a cap beyond the clamp cannot exist.
  {
    name: 'engine/csv-preview-result sample rowCap beyond the window clamp',
    input: wirePreviewResult({
      sample: { batchIpc: new Uint8Array([1]), hasMore: false, rowCap: MAX_RANGE_ROWS + 1 },
    }),
  },
  {
    name: 'engine/csv-preview-result sample rowCap fractional',
    input: wirePreviewResult({
      sample: { batchIpc: new Uint8Array([1]), hasMore: false, rowCap: 1.5 },
    }),
  },
]

function named<Row extends { readonly name: string }>(rows: readonly Row[]): [string, Row][] {
  return rows.map((row) => [row.name, row])
}

describe('engine protocol parsers (ADR 0021: protocol owned by us)', () => {
  // G1: valid requests
  it.each(named(validRequestRows))('%s', (_name, { input, expected, extra }) => {
    const parsed = parseEngineRequest(input)
    expect(parsed).toStrictEqual(expected)
    expect(parseEngineRequestEnvelope(input)).toEqual({ status: 'request', request: expected })
    extra?.(parsed)
  })

  // G2: malformed requests (q-10 envelope matrix + folded unique rejections)
  it.each(named(cases))('%s', (_name, { type, payload, field, extra }) => {
    const message = { type, requestId, ...payload }
    // The strict shape-only parser keeps its documented null contract...
    expect(parseEngineRequest(message)).toBeNull()
    // ...and the envelope recognises the request and answers it with the
    // request class plus the value-free field path (never a silent drop).
    const envelope = parseEngineRequestEnvelope(message)
    expect(envelope).toEqual({
      status: 'malformed',
      malformed: { requestId, requestType: type, field },
    })
    extra?.(envelope)
  })

  // G3: request invariants (copies, omitted keys, semantic pass-through)
  it.each(named(invariantRows))('%s', (_name, { check }) => {
    check()
  })

  // G4: envelope ignored (unrecognised types / uncorrelatable messages)
  it.each(named(ignoredRows))('%s', (_name, { input }) => {
    expect(parseEngineRequest(input)).toBeNull()
    expect(parseEngineRequestEnvelope(input)).toEqual({ status: 'ignored' })
  })

  // G5: type-list meta
  it.each(named(metaRows))('%s', (_name, { check }) => {
    check()
  })

  // G6: valid responses
  it.each(named(validResponseRows))('%s', (_name, { input, expected }) => {
    expect(parseEngineResponse(input)).toStrictEqual(expected ?? input)
  })

  // G7: malformed responses
  it.each(named(malformedResponseRows))('%s', (_name, { input }) => {
    expect(parseEngineResponse(input)).toBeNull()
  })
})
