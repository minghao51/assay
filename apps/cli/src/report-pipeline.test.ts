// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Unit tests for the p-4 pipeline report model + renderers: the control-
 * character sanitizer (the p-2 carry-over boundary), the validate/run report
 * builders, and byte-pinned human/JSON rendering. The JSON envelopes are
 * pinned on shape and key ORDER (the reportVersion is the package version,
 * read at module load); the integration suite pins the spawned CLI's full
 * bytes end-to-end.
 */
import { parsePipeline, compilePipeline, validatePipeline } from '@assay/pipeline'
import type { PipelineV1 } from '@assay/pipeline'
import { describe, expect, it } from 'vitest'
import { createReportStyle } from './style.js'
import {
  buildPipelineRunReport,
  buildPipelineValidateReport,
  describePipelineErrorLine,
  pipelineOutputNodeIds,
  renderHumanPipelineRunReport,
  renderHumanPipelineValidateReport,
  renderJsonPipelineRunReport,
  renderJsonPipelineValidateReport,
} from './report-pipeline.js'

/** Parse a pipeline from YAML text (the tests' IR source). */
function parse(text: string): PipelineV1 {
  const parsed = parsePipeline(text)
  if (!parsed.ok) throw new Error(`test pipeline must parse: ${JSON.stringify(parsed.errors)}`)
  return parsed.pipeline
}

/**
 * True when the text carries a RAW C0 control byte other than the renderer's
 * own line separator (the sanitizer must have escaped every embedded control
 * character). Written as a code-point scan, not a regex, so the lint rule
 * against control characters IN regexes stays clean while the assertion
 * stays exact.
 */
function hasRawControlByte(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code === 0x0a) continue // the report's own line breaks
    if ((code >= 0x00 && code <= 0x1f) || (code >= 0x7f && code <= 0x9f)) {
      return true
    }
  }
  return false
}

describe('describePipelineErrorLine', () => {
  it('renders the canonical located one-liner, sanitized', () => {
    const line = describePipelineErrorLine({
      code: 'yaml-syntax',
      message: 'YAML syntax error: excerpt\u001b[31mwith escapes\u000a',
      path: 'document',
      line: 4,
      column: 1,
    })
    expect(line).toBe('document:4:1: YAML syntax error: excerpt\\u001b[31mwith escapes\\u000a')
  })

  it('drops the location for AST-position errors and accepts the row projection', () => {
    const line = describePipelineErrorLine({
      code: 'unresolved-reference',
      message: 'nodes.a: data input "ghost" names no declared node',
      path: 'nodes.a',
      line: null,
      column: null,
      nodeId: 'a',
    })
    expect(line).toBe('nodes.a: nodes.a: data input "ghost" names no declared node')
  })
})

const VALID_PIPELINE = parse(`version: 1
pipeline: unit_pipeline
nodes:
  aggregated:
    type: sql
    inputs: [filtered]
    sql: SELECT country, count(*) AS n FROM filtered GROUP BY country
  customers:
    type: source
    source:
      kind: file
      path: ../csv/customers.csv
  filtered:
    type: transform
    inputs: [customers]
    operation:
      filter:
        predicates:
          - column: country
            operator: equals
            value: SG
`)

const DAG_ERROR_PIPELINE = parse(`version: 1
pipeline: dag_error
nodes:
  a:
    type: sql
    inputs: [ghost]
    sql: SELECT 1
`)

const COMPILE_REFUSAL_PIPELINE = parse(`version: 1
pipeline: compile_refusal
nodes:
  a:
    type: source
    source:
      kind: file
      path: ./x.csv
  b:
    type: transform
    inputs: [a]
    operation:
      no_such_op: {}
`)

describe('buildPipelineValidateReport', () => {
  const summarize = (report: ReturnType<typeof buildPipelineValidateReport>) => ({
    pipeline: report.pipeline,
    valid: report.valid,
    order: report.order,
    nodes: report.nodes.map((node) => [
      node.nodeId,
      node.kind,
      node.operation,
      node.sourceKind,
      node.sourcePath,
    ]),
    errors: report.errors.map((error) => error.code),
  })

  it.each([
    [
      'the valid case lists the compiled plan in order with IR disclosures',
      VALID_PIPELINE,
      true,
      {
        pipeline: 'unit_pipeline',
        valid: true,
        order: ['customers', 'filtered', 'aggregated'],
        nodes: [
          ['customers', 'source', null, 'file', '../csv/customers.csv'],
          ['filtered', 'transform', 'filter', null, null],
          ['aggregated', 'sql', null, null, null],
        ],
        errors: [],
      },
    ],
    [
      'a DAG failure reports empty order/nodes and the located errors',
      DAG_ERROR_PIPELINE,
      false,
      {
        pipeline: 'dag_error',
        valid: false,
        order: [],
        nodes: [],
        errors: ['unresolved-reference'],
      },
    ],
    [
      'a compile refusal keeps the IR-derived plan listing and reports the refusals',
      COMPILE_REFUSAL_PIPELINE,
      true,
      {
        pipeline: 'compile_refusal',
        valid: false,
        order: ['a', 'b'],
        nodes: [
          ['a', 'source', null, 'file', './x.csv'],
          ['b', 'transform', 'no_such_op', null, null],
        ],
        errors: ['unknown-operation'],
      },
    ],
  ] as const)('%s', (_name, pipeline, validationOk, expected) => {
    const validation = validatePipeline(pipeline)
    expect(validation.ok).toBe(validationOk)
    const compile = validationOk ? compilePipeline(pipeline) : null
    const report = buildPipelineValidateReport({ pipeline, validation, compile })
    expect(summarize(report)).toEqual(expected)
  })
})

describe('pipelineOutputNodeIds', () => {
  it.each([
    [
      'selects the terminal nodes of a diamond (nothing consumes them)',
      `version: 1
pipeline: diamond
nodes:
  a:
    type: source
    source:
      kind: file
      path: ./a.csv
  b:
    type: sql
    inputs: [a]
    sql: SELECT * FROM a
  c:
    type: sql
    inputs: [a]
    sql: SELECT * FROM a
  d:
    type: sql
    inputs: [b, c]
    sql: SELECT * FROM b
`,
      ['a', 'b', 'c', 'd'],
      ['d'],
    ],
    [
      'keeps a data node consumed only by a gate as an output',
      `version: 1
pipeline: gated
nodes:
  a:
    type: source
    source:
      kind: file
      path: ./a.csv
  gate:
    type: validate
    input: a
    contract: contracts/x.yaml
`,
      ['a', 'gate'],
      ['a'],
    ],
  ] as const)('%s', (_name, yaml, order, expected) => {
    // The gate reads `a` but materializes no new relation; `a` stays the
    // addressable output.
    expect(pipelineOutputNodeIds(parse(yaml), order)).toEqual(expected)
  })
})

describe('buildPipelineRunReport', () => {
  const order = ['customers', 'filtered', 'aggregated']
  type RunInput = Parameters<typeof buildPipelineRunReport>[0]
  type RunError = NonNullable<RunInput['error']>
  interface RunReportSummary {
    readonly status: string
    readonly failingNode: string | null
    readonly nextNodeId: string | null
    readonly nodes: readonly (readonly [string, string, number | null])[]
    readonly outputs: readonly {
      readonly nodeId: string
      readonly relation: string
      readonly rowCount: number
    }[]
  }
  function runError(
    nodeId: string,
    partial: readonly { readonly nodeId: string; readonly relation: string }[],
  ): RunError {
    return {
      name: 'PipelineRunError',
      message: 'the pipeline node could not be materialized',
      nodeId,
      partial,
    } as RunError
  }
  const summarizeRun = (report: ReturnType<typeof buildPipelineRunReport>): RunReportSummary => ({
    status: report.status,
    failingNode: report.failingNode,
    nextNodeId: report.nextNodeId,
    nodes: report.nodes.map((node) => [node.nodeId, node.status, node.rowCount] as const),
    outputs: report.outputs.map((output) => ({
      nodeId: output.nodeId,
      relation: output.relation,
      rowCount: output.rowCount,
    })),
  })

  it.each<[string, RunInput['result'], RunInput['error'], RunReportSummary]>([
    [
      'a completed run maps every node with its row count and computes outputs',
      {
        status: 'completed',
        nodes: [
          { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'view' },
          { nodeId: 'filtered', relation: 'filtered', rowCount: 2, materialization: 'view' },
          { nodeId: 'aggregated', relation: 'aggregated', rowCount: 1, materialization: 'view' },
        ],
      },
      null,
      {
        status: 'completed',
        failingNode: null,
        nextNodeId: null,
        nodes: [
          ['customers', 'materialized', 5],
          ['filtered', 'materialized', 2],
          ['aggregated', 'materialized', 1],
        ],
        outputs: [{ nodeId: 'aggregated', relation: 'aggregated', rowCount: 1 }],
      },
    ],
    [
      'a failed run names the failing node and marks the untouched tail not-run',
      null,
      runError('filtered', [{ nodeId: 'customers', relation: 'customers' }]),
      {
        status: 'failed',
        failingNode: 'filtered',
        nextNodeId: null,
        nodes: [
          ['customers', 'materialized', null],
          ['filtered', 'failed', null],
          ['aggregated', 'not-run', null],
        ],
        outputs: [],
      },
    ],
    [
      'a canceled run keeps the named partial state and the next node',
      {
        status: 'canceled',
        nodes: [
          { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'view' },
        ],
        nextNodeId: 'filtered',
      },
      null,
      {
        status: 'canceled',
        failingNode: null,
        nextNodeId: 'filtered',
        nodes: [
          ['customers', 'materialized', 5],
          ['filtered', 'not-run', null],
          ['aggregated', 'not-run', null],
        ],
        outputs: [],
      },
    ],
    [
      'the defensive zero state (no outcome passed) is an empty canceled shape',
      null,
      null,
      {
        status: 'canceled',
        failingNode: null,
        nextNodeId: null,
        nodes: [],
        outputs: [],
      },
    ],
  ])('%s', (_name, result, error, expected) => {
    const report = buildPipelineRunReport({ pipeline: VALID_PIPELINE, order, result, error })
    expect(summarizeRun(report)).toEqual(expected)
  })
})

describe('human renderers — byte pins (plain style)', () => {
  it('the validate report (valid case)', () => {
    const validation = validatePipeline(VALID_PIPELINE)
    if (!validation.ok) throw new Error('fixture must validate')
    const compile = compilePipeline(VALID_PIPELINE)
    if (!compile.ok) throw new Error('fixture must compile')
    const report = buildPipelineValidateReport({ pipeline: VALID_PIPELINE, validation, compile })
    expect(renderHumanPipelineValidateReport(report)).toBe(
      `pipeline: unit_pipeline
nodes: 3
plan:
  1. customers — source — relation "customers" — view (file: ../csv/customers.csv)
  2. filtered — transform — relation "filtered" — view (op: filter)
  3. aggregated — sql — relation "aggregated" — view
verdict: VALID — the DAG validates and the plan compiles (nothing was executed)
`,
    )
  })

  it('the validate report (DAG failure)', () => {
    const validation = validatePipeline(DAG_ERROR_PIPELINE)
    expect(validation.ok).toBe(false)
    const report = buildPipelineValidateReport({
      pipeline: DAG_ERROR_PIPELINE,
      validation,
      compile: null,
    })
    expect(renderHumanPipelineValidateReport(report)).toBe(
      `pipeline: dag_error
nodes: 0
errors: 1
  nodes.a: nodes.a: data input "ghost" names no declared node
verdict: INVALID — 1 error
`,
    )
  })

  it('the validate report (compile refusal lists the IR-derived plan)', () => {
    const validation = validatePipeline(COMPILE_REFUSAL_PIPELINE)
    if (!validation.ok) throw new Error('fixture must validate')
    const compile = compilePipeline(COMPILE_REFUSAL_PIPELINE)
    expect(compile.ok).toBe(false)
    const report = buildPipelineValidateReport({
      pipeline: COMPILE_REFUSAL_PIPELINE,
      validation,
      compile,
    })
    const lines = renderHumanPipelineValidateReport(report).split('\n')
    // The plan listing and headers are the CLI renderer's contract; the
    // package-owned compile message prose is owned by the @assay/pipeline
    // compile tests, so only its located prefix is pinned here.
    expect(lines.slice(0, 6)).toEqual([
      'pipeline: compile_refusal',
      'nodes: 2',
      'plan:',
      '  1. a — source — relation "a" — view (file: ./x.csv)',
      '  2. b — transform — relation "b" — view (op: no_such_op)',
      'errors: 1',
    ])
    expect(lines[6]).toMatch(
      /^ {2}nodes\.b\.operation: nodes\.b\.operation: unknown transform operation "no_such_op"/,
    )
    expect(lines.slice(7)).toEqual(['verdict: INVALID — 1 error', ''])
  })

  it('the run report (completed)', () => {
    const report = buildPipelineRunReport({
      pipeline: VALID_PIPELINE,
      order: ['customers', 'filtered', 'aggregated'],
      result: {
        status: 'completed',
        nodes: [
          { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'view' },
          { nodeId: 'filtered', relation: 'filtered', rowCount: 2, materialization: 'view' },
          { nodeId: 'aggregated', relation: 'aggregated', rowCount: 1, materialization: 'view' },
        ],
      },
      error: null,
    })
    expect(renderHumanPipelineRunReport(report)).toBe(
      `pipeline: unit_pipeline
nodes: 3
run:
  1. customers — source — materialized — 5 rows
  2. filtered — transform — materialized — 2 rows
  3. aggregated — sql — materialized — 1 row
outputs (addressable relations):
  aggregated — 1 row
note: relations live in this run's in-memory session and end when the process exits
verdict: COMPLETED — 3 of 3 nodes materialized
`,
    )
  })

  it('the run report (failed node)', () => {
    const report = buildPipelineRunReport({
      pipeline: VALID_PIPELINE,
      order: ['customers', 'filtered', 'aggregated'],
      result: null,
      error: {
        name: 'PipelineRunError',
        message: 'the pipeline node could not be materialized',
        nodeId: 'filtered',
        partial: [{ nodeId: 'customers', relation: 'customers' }],
      } as InstanceType<typeof import('@assay/engine-duckdb/node').PipelineRunError>,
    })
    expect(renderHumanPipelineRunReport(report)).toBe(
      `pipeline: unit_pipeline
nodes: 3
run:
  1. customers — source — materialized
  2. filtered — transform — FAILED
  3. aggregated — sql — not run
note: the failing node left no relation; earlier nodes left named relations in this run's in-memory session, which end when the process exits
verdict: FAILED — node "filtered" could not be materialized
`,
    )
  })

  it('the run report (canceled — unreachable from the CLI, renderer-honest)', () => {
    const report = buildPipelineRunReport({
      pipeline: VALID_PIPELINE,
      order: ['customers', 'filtered', 'aggregated'],
      result: { status: 'canceled', nodes: [], nextNodeId: 'customers' },
      error: null,
    })
    expect(renderHumanPipelineRunReport(report)).toBe(
      `pipeline: unit_pipeline
nodes: 3
run:
  1. customers — source — not run
  2. filtered — transform — not run
  3. aggregated — sql — not run
verdict: CANCELED — the run was abandoned before completion at node "customers"
`,
    )
  })

  it('hostile node ids are sanitized in every rendered line', () => {
    const hostile = parse(`version: 1
pipeline: "hostile\\u001b[31m"
nodes:
  "bad\\u0009id":
    type: source
    source:
      kind: file
      path: "x.csv\\u001b"
`)
    const validation = validatePipeline(hostile)
    if (!validation.ok) throw new Error('fixture must validate')
    const compile = compilePipeline(hostile)
    if (!compile.ok) throw new Error('fixture must compile')
    const report = buildPipelineValidateReport({ pipeline: hostile, validation, compile })
    const rendered = renderHumanPipelineValidateReport(report)
    expect(rendered).toContain('bad\\u0009id')
    expect(rendered).toContain('hostile\\u001b[31m')
    expect(rendered).toContain('x.csv\\u001b')
    // No raw control byte survives rendering.
    expect(hasRawControlByte(rendered)).toBe(false)
  })

  it('the enabled style wraps only the verdict/status words and counts', () => {
    const validation = validatePipeline(DAG_ERROR_PIPELINE)
    expect(validation.ok).toBe(false)
    const report = buildPipelineValidateReport({
      pipeline: DAG_ERROR_PIPELINE,
      validation,
      compile: null,
    })
    const styled = renderHumanPipelineValidateReport(report, createReportStyle(true))
    expect(styled).toContain('\u001b[31mINVALID\u001b[0m')
    expect(styled).toContain('\u001b[36m1\u001b[0m')
  })
})

describe('json renderers — envelope shape and key order', () => {
  it('the validate envelope carries the fixed keys in the documented order', () => {
    const validation = validatePipeline(VALID_PIPELINE)
    if (!validation.ok) throw new Error('fixture must validate')
    const compile = compilePipeline(VALID_PIPELINE)
    if (!compile.ok) throw new Error('fixture must compile')
    const report = buildPipelineValidateReport({ pipeline: VALID_PIPELINE, validation, compile })
    const payload = JSON.parse(renderJsonPipelineValidateReport(report)) as Record<string, unknown>
    expect(Object.keys(payload)).toEqual([
      'report',
      'reportVersion',
      'pipeline',
      'nodeCount',
      'valid',
      'order',
      'nodes',
      'gates',
      'gateErrors',
      'errors',
    ])
    expect(payload.report).toBe('assay-pipeline-validate-report')
    expect(typeof payload.reportVersion).toBe('string')
    expect(payload.nodeCount).toBe(3)
    expect(payload.valid).toBe(true)
    // Per-node fixed key order.
    const nodes = payload.nodes as Record<string, unknown>[]
    expect(Object.keys(nodes[1] ?? {})).toEqual([
      'nodeId',
      'kind',
      'relation',
      'sourceKind',
      'sourcePath',
      'operation',
      'materialization',
    ])
    expect(renderJsonPipelineValidateReport(report).endsWith('\n')).toBe(true)
  })

  it('the run envelope carries the fixed keys in the documented order', () => {
    const report = buildPipelineRunReport({
      pipeline: VALID_PIPELINE,
      order: ['customers', 'filtered', 'aggregated'],
      result: {
        status: 'completed',
        nodes: [
          { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'view' },
          { nodeId: 'filtered', relation: 'filtered', rowCount: 2, materialization: 'view' },
          { nodeId: 'aggregated', relation: 'aggregated', rowCount: 1, materialization: 'view' },
        ],
      },
      error: null,
    })
    const rendered = renderJsonPipelineRunReport(report)
    const payload = JSON.parse(rendered) as Record<string, unknown>
    expect(Object.keys(payload)).toEqual([
      'report',
      'reportVersion',
      'pipeline',
      'sessionLifetime',
      'nodeCount',
      'status',
      'order',
      'nodes',
      'outputs',
      'failingNode',
      'nextNodeId',
      'gatedAt',
      'gate',
      'refusal',
      'refusalNode',
    ])
    expect(payload.report).toBe('assay-pipeline-run-report')
    expect(payload.sessionLifetime).toBe('process')
    expect(payload.status).toBe('completed')
    expect(payload.failingNode).toBe(null)
    expect(payload.nextNodeId).toBe(null)
    const nodes = payload.nodes as Record<string, unknown>[]
    expect(Object.keys(nodes[0] ?? {})).toEqual([
      'nodeId',
      'kind',
      'relation',
      'status',
      'rowCount',
      'materialization',
      'gate',
    ])
    expect(rendered.endsWith('\n')).toBe(true)
  })

  it('the run envelope marks a failed run with failingNode and null rowCounts', () => {
    const report = buildPipelineRunReport({
      pipeline: VALID_PIPELINE,
      order: ['customers', 'filtered', 'aggregated'],
      result: null,
      error: {
        name: 'PipelineRunError',
        message: 'the pipeline node could not be materialized',
        nodeId: 'filtered',
        partial: [{ nodeId: 'customers', relation: 'customers' }],
      } as InstanceType<typeof import('@assay/engine-duckdb/node').PipelineRunError>,
    })
    const payload = JSON.parse(renderJsonPipelineRunReport(report)) as Record<string, unknown>
    expect(payload.status).toBe('failed')
    expect(payload.failingNode).toBe('filtered')
    expect(payload.outputs).toEqual([])
    const nodes = payload.nodes as { nodeId: string; status: string; rowCount: number | null }[]
    expect(nodes.map((node) => [node.nodeId, node.status, node.rowCount])).toEqual([
      ['customers', 'materialized', null],
      ['filtered', 'failed', null],
      ['aggregated', 'not-run', null],
    ])
  })
})

// ---------------------------------------------------------------------------
// p2-5 — gate visibility (validate), gated runs, mode refusals
// ---------------------------------------------------------------------------

const GATE_PIPELINE = parse(`version: 1
pipeline: gated
nodes:
  clean:
    type: sql
    inputs: [raw]
    sql: SELECT * FROM raw
  compare:
    type: diff
    against: raw
    input: clean
  gate:
    type: validate
    input: clean
    contract: contracts/clean.yaml
  out:
    type: publish
    input: clean
    requires: [gate]
  raw:
    type: source
    source:
      kind: file
      path: ./raw.csv
`)

/** Gate visibility rows for GATE_PIPELINE (all bound / one unbound). */
function gateRows(bound: boolean): Parameters<typeof buildPipelineValidateReport>[0]['gates'] {
  return [
    {
      nodeId: 'compare',
      kind: 'diff',
      input: 'clean',
      against: 'raw',
      contract: null,
      contractStatus: null,
      requires: null,
      bound,
    },
    {
      nodeId: 'gate',
      kind: 'validate',
      input: 'clean',
      against: null,
      contract: 'contracts/clean.yaml',
      contractStatus: bound ? 'resolved' : 'missing',
      requires: null,
      bound,
    },
    {
      nodeId: 'out',
      kind: 'publish',
      input: 'clean',
      against: null,
      requires: ['gate'],
      contract: null,
      contractStatus: null,
      bound: true,
    },
  ]
}

describe('buildPipelineValidateReport — p2-5 gate visibility', () => {
  it('lists every node with effective materialization and every gate binding', () => {
    const validation = validatePipeline(GATE_PIPELINE)
    if (!validation.ok) throw new Error('fixture must validate')
    const compile = compilePipeline({
      ...GATE_PIPELINE,
      nodes: GATE_PIPELINE.nodes.filter(
        (node) => node.type === 'source' || node.type === 'transform' || node.type === 'sql',
      ),
    })
    if (!compile.ok) throw new Error('data subgraph must compile')
    const report = buildPipelineValidateReport({
      pipeline: GATE_PIPELINE,
      validation,
      compile,
      gates: gateRows(true),
    })
    expect(report.valid).toBe(true)
    expect(report.gates.map((gate) => [gate.nodeId, gate.kind, gate.bound])).toEqual([
      ['compare', 'diff', true],
      ['gate', 'validate', true],
      ['out', 'publish', true],
    ])
    const clean = report.nodes.find((node) => node.nodeId === 'clean')
    expect(clean?.materialization).toBe('view')
    const gate = report.nodes.find((node) => node.nodeId === 'gate')
    expect(gate?.materialization).toBe(null)
  })

  it('an unbound gate makes the report invalid and discloses the failures', () => {
    const validation = validatePipeline(GATE_PIPELINE)
    if (!validation.ok) throw new Error('fixture must validate')
    const report = buildPipelineValidateReport({
      pipeline: GATE_PIPELINE,
      validation,
      compile: null,
      gates: gateRows(false),
      gateErrors: ['gate: contract file not found: /tmp/contracts/clean.yaml'],
    })
    expect(report.valid).toBe(false)
    expect(report.gateErrors.length).toBeGreaterThan(0)
  })

  it('the human report renders materialization, a gates section, and gate errors', () => {
    const validation = validatePipeline(GATE_PIPELINE)
    if (!validation.ok) throw new Error('fixture must validate')
    const rendered = renderHumanPipelineValidateReport(
      buildPipelineValidateReport({
        pipeline: GATE_PIPELINE,
        validation,
        compile: null,
        gates: gateRows(false),
        gateErrors: ['gate: contract file not found: contracts/clean.yaml'],
      }),
    )
    expect(rendered).toContain('2. clean — sql — relation "clean" — view')
    expect(rendered).toContain('  gate — validate — contract "contracts/clean.yaml" (missing)')
    expect(rendered).toContain('  compare — diff — against "raw" (keys not bound)')
    expect(rendered).toContain('  out — publish — requires gate')
    expect(rendered).toContain('gate errors: 1')
    expect(rendered).toContain('  gate: contract file not found: contracts/clean.yaml')
    expect(rendered).toContain('verdict: INVALID — 1 error')
  })
})

describe('buildPipelineRunReport — p2-5 gated and refused runs', () => {
  it('a gated run is a first-class result with the gate verdict and partial state', () => {
    const report = buildPipelineRunReport({
      pipeline: GATE_PIPELINE,
      order: ['raw', 'clean', 'compare', 'gate', 'out'],
      result: {
        status: 'gated',
        gatedAt: 'gate',
        gate: 'validation-failed',
        nextNodeId: 'out',
        nodes: [
          { nodeId: 'raw', relation: 'raw', rowCount: 5, materialization: 'source' },
          { nodeId: 'clean', relation: 'clean', rowCount: 5, materialization: 'view' },
          {
            nodeId: 'gate',
            relation: 'clean',
            rowCount: 5,
            materialization: 'gate',
            gate: {
              class: 'validate',
              input: 'clean',
              valid: false,
              violatedRules: 1,
            },
          },
        ],
      },
      error: null,
    })
    expect(report.status).toBe('gated')
    expect(report.gatedAt).toBe('gate')
    expect(report.gate).toBe('validation-failed')
    expect(report.nextNodeId).toBe(null)
    expect(report.nodes.map((node) => [node.nodeId, node.status, node.materialization])).toEqual([
      ['raw', 'materialized', 'source'],
      ['clean', 'materialized', 'view'],
      ['compare', 'not-run', null],
      ['gate', 'gated', 'gate'],
      ['out', 'not-run', null],
    ])
    const gate = report.nodes.find((node) => node.nodeId === 'gate')?.gate
    expect(gate).toEqual({
      class: 'validate',
      input: 'clean',
      against: null,
      valid: false,
      violatedRules: 1,
      added: null,
      removed: null,
      changed: null,
      blockedGates: null,
    })
    const human = renderHumanPipelineRunReport(report)
    expect(human).toContain('4. gate — validate — GATED — 1 rule violated')
    expect(human).toContain('verdict: GATED — the run stopped at validation-failed gate "gate"')
  })

  it('a diff gate surfaces its value-free aspect counts', () => {
    const report = buildPipelineRunReport({
      pipeline: GATE_PIPELINE,
      order: ['raw', 'clean', 'compare', 'gate', 'out'],
      result: {
        status: 'completed',
        nodes: [
          { nodeId: 'raw', relation: 'raw', rowCount: 5, materialization: 'source' },
          { nodeId: 'clean', relation: 'clean', rowCount: 5, materialization: 'view' },
          {
            nodeId: 'compare',
            relation: 'clean',
            rowCount: 5,
            materialization: 'gate',
            gate: {
              class: 'diff',
              input: 'clean',
              against: 'raw',
              added: 0,
              removed: 3,
              changed: 2,
            },
          },
          {
            nodeId: 'gate',
            relation: 'clean',
            rowCount: 5,
            materialization: 'gate',
            gate: { class: 'validate', input: 'clean', valid: true, violatedRules: 0 },
          },
          {
            nodeId: 'out',
            relation: 'clean',
            rowCount: 5,
            materialization: 'gate',
            gate: { class: 'publish', input: 'clean', blockedGates: [] },
          },
        ],
      },
      error: null,
    })
    expect(report.status).toBe('completed')
    const human = renderHumanPipelineRunReport(report)
    expect(human).toContain('3. compare — diff — passed — added 0, removed 3, changed 2')
    expect(human).toContain('5. out — publish — passed')
  })

  it('a publish blocked on its gate names the missing gates', () => {
    const report = buildPipelineRunReport({
      pipeline: GATE_PIPELINE,
      order: ['raw', 'clean', 'gate', 'out'],
      result: {
        status: 'gated',
        gatedAt: 'out',
        gate: 'publish-blocked',
        nextNodeId: null,
        nodes: [
          { nodeId: 'raw', relation: 'raw', rowCount: 5, materialization: 'source' },
          { nodeId: 'clean', relation: 'clean', rowCount: 5, materialization: 'view' },
          {
            nodeId: 'gate',
            relation: 'clean',
            rowCount: 5,
            materialization: 'gate',
            gate: { class: 'validate', input: 'clean', valid: false, violatedRules: 1 },
          },
          {
            nodeId: 'out',
            relation: 'clean',
            rowCount: 5,
            materialization: 'gate',
            gate: { class: 'publish', input: 'clean', blockedGates: ['gate'] },
          },
        ],
      },
      error: null,
    })
    expect(report.status).toBe('gated')
    expect(report.gate).toBe('publish-blocked')
    const human = renderHumanPipelineRunReport(report)
    expect(human).toContain('3. gate — validate — FAILED — 1 rule violated')
    expect(human).toContain('4. out — publish — GATED — blocked by gate')
    expect(human).toContain('verdict: GATED — the run stopped at publish-blocked gate "out"')
  })

  it('a mode refusal is a result: refused status, value-free reason, no nodes', () => {
    const report = buildPipelineRunReport({
      pipeline: GATE_PIPELINE,
      order: ['raw', 'clean', 'gate', 'out'],
      result: null,
      error: null,
      refusal: { reason: 'unsupported-materialization', nodeId: 'clean' },
    })
    expect(report.status).toBe('refused')
    expect(report.refusal).toBe('unsupported-materialization')
    expect(report.refusalNode).toBe('clean')
    expect(report.nodes).toEqual([])
    const payload = JSON.parse(renderJsonPipelineRunReport(report)) as Record<string, unknown>
    expect(payload.status).toBe('refused')
    expect(payload.refusal).toBe('unsupported-materialization')
    expect(payload.refusalNode).toBe('clean')
    const human = renderHumanPipelineRunReport(report)
    expect(human).toContain(
      'verdict: REFUSED — node "clean": the pipeline declares a materialization mode this surface cannot execute (export/publish); nothing was executed',
    )
  })

  it.each([
    [
      'a gate the runner completed without a recorded verdict',
      {
        result: {
          status: 'completed' as const,
          nodes: [
            { nodeId: 'raw', relation: 'raw', rowCount: 5, materialization: 'source' as const },
            { nodeId: 'clean', relation: 'clean', rowCount: 5, materialization: 'view' as const },
            { nodeId: 'gate', relation: 'clean', rowCount: 5, materialization: 'gate' as const },
            {
              nodeId: 'out',
              relation: 'clean',
              rowCount: 5,
              materialization: 'gate' as const,
              gate: { class: 'publish' as const, input: 'clean', blockedGates: [] },
            },
          ],
        },
        error: null,
      },
      'completed',
    ],
    [
      'a gate in a failed run whose partial entry omitted a verdict',
      {
        result: null,
        error: {
          name: 'PipelineRunError',
          message: 'the pipeline node could not be materialized',
          nodeId: 'out',
          partial: [
            { nodeId: 'raw', relation: 'raw' },
            { nodeId: 'clean', relation: 'clean' },
            { nodeId: 'gate', relation: 'clean' },
          ],
        } as InstanceType<typeof import('@assay/engine-duckdb/node').PipelineRunError>,
      },
      'failed',
    ],
  ] as const)('%s is `no-verdict`, never `passed`', (_name, input, expectedStatus) => {
    // Symmetry riders: neither the success branch nor the failure partial
    // branch may fabricate `passed` for a gate whose `gate` field the runner
    // omitted — unreachable while the runner always sets gate results, but
    // the fallthrough must stay honest.
    const report = buildPipelineRunReport({
      pipeline: GATE_PIPELINE,
      order: ['raw', 'clean', 'gate', 'out'],
      result: input.result,
      error: input.error,
    })
    expect(report.status).toBe(expectedStatus)
    const gate = report.nodes.find((node) => node.nodeId === 'gate')
    expect(gate?.status).toBe('no-verdict')
    expect(gate?.gate).toBe(null)
    const payload = JSON.parse(renderJsonPipelineRunReport(report)) as {
      nodes: { nodeId: string; status: string }[]
    }
    expect(payload.nodes.find((node) => node.nodeId === 'gate')?.status).toBe('no-verdict')
    expect(renderHumanPipelineRunReport(report)).toContain(
      '3. gate — validate — ran (no verdict recorded)',
    )
  })

  type EngineError = InstanceType<typeof import('@assay/engine-duckdb/node').PipelineRunError>
  const failureError = (nodeId: string, partial: readonly Record<string, unknown>[]): EngineError =>
    ({
      name: 'PipelineRunError',
      message: 'the pipeline node could not be materialized',
      nodeId,
      partial,
    }) as unknown as EngineError
  const FAIL_AFTER_GATES = parse(`version: 1
pipeline: fail_after_gates
nodes:
  raw:
    type: source
    source:
      kind: file
      path: ./raw.csv
  clean:
    type: sql
    inputs: [raw]
    sql: SELECT * FROM raw
  compare:
    type: diff
    against: raw
    input: clean
  gate:
    type: validate
    input: clean
    contract: contracts/clean.yaml
  out:
    type: publish
    input: clean
    requires: [gate]
  zz_boom:
    type: sql
    inputs: [clean]
    sql: SELECT no_such_column FROM clean
`)

  it.each<
    [
      string,
      PipelineV1,
      readonly string[],
      EngineError,
      readonly (readonly [string, string])[],
      readonly string[],
      Record<string, unknown> | null,
    ]
  >([
    [
      // The failed-then-node-error interleaving: a validate gate a publish
      // requires evaluates (and fails) without stopping the run, then a later
      // data node errors. p2c-1: `PipelineRunError.partial` carries the executed
      // gate's value-free verdict, so the report renders the real failure —
      // never a blanket `no-verdict` and never a fabricated `passed`.
      'a gate that executed before a later node failure keeps its real verdict',
      GATE_PIPELINE,
      ['raw', 'clean', 'gate', 'out'],
      failureError('out', [
        { nodeId: 'raw', relation: 'raw' },
        { nodeId: 'clean', relation: 'clean' },
        {
          nodeId: 'gate',
          relation: 'clean',
          gate: { class: 'validate', input: 'clean', valid: false, violatedRules: 1 },
        },
      ]),
      [
        ['raw', 'materialized'],
        ['clean', 'materialized'],
        ['gate', 'failed'],
        ['out', 'failed'],
      ],
      ['3. gate — validate — FAILED — 1 rule violated'],
      {
        class: 'validate',
        input: 'clean',
        against: null,
        valid: false,
        violatedRules: 1,
        added: null,
        removed: null,
        changed: null,
        blockedGates: null,
      },
    ],
    [
      // The other gate classes on the failure path: a diff gate's aspect counts
      // and a publish gate's `blockedGates` survive the partial state too.
      'a passing diff/publish gate before a later failure keeps its value-free counts',
      FAIL_AFTER_GATES,
      ['raw', 'clean', 'compare', 'gate', 'out', 'zz_boom'],
      failureError('zz_boom', [
        { nodeId: 'raw', relation: 'raw' },
        { nodeId: 'clean', relation: 'clean' },
        {
          nodeId: 'compare',
          relation: 'clean',
          gate: {
            class: 'diff',
            input: 'clean',
            against: 'raw',
            added: 3,
            removed: 1,
            changed: 2,
          },
        },
        {
          nodeId: 'gate',
          relation: 'clean',
          gate: { class: 'validate', input: 'clean', valid: true, violatedRules: 0 },
        },
        {
          nodeId: 'out',
          relation: 'clean',
          gate: { class: 'publish', input: 'clean', blockedGates: [] },
        },
      ]),
      [
        ['raw', 'materialized'],
        ['clean', 'materialized'],
        ['compare', 'passed'],
        ['gate', 'passed'],
        ['out', 'passed'],
        ['zz_boom', 'failed'],
      ],
      ['3. compare — diff — passed — added 3, removed 1, changed 2', '5. out — publish — passed'],
      null,
    ],
  ])('%s', (_name, pipeline, order, error, expectedNodes, expectedHumanLines, expectedGate) => {
    const report = buildPipelineRunReport({ pipeline, order, result: null, error })
    expect(report.status).toBe('failed')
    expect(report.nodes.map((node) => [node.nodeId, node.status])).toEqual(expectedNodes)
    const human = renderHumanPipelineRunReport(report)
    for (const line of expectedHumanLines) expect(human).toContain(line)
    if (expectedGate !== null) {
      const gate = report.nodes.find((node) => node.nodeId === 'gate')
      expect(gate?.materialization).toBe('gate')
      expect(gate?.gate).toEqual(expectedGate)
      const payload = JSON.parse(renderJsonPipelineRunReport(report)) as {
        nodes: { nodeId: string; status: string; gate: { valid: boolean } | null }[]
      }
      const gatePayload = payload.nodes.find((node) => node.nodeId === 'gate')
      expect(gatePayload?.status).toBe('failed')
      expect(gatePayload?.gate?.valid).toBe(false)
    }
  })
})
