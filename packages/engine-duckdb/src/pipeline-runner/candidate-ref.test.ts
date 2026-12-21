// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Candidate-reference derivation tests (p3-2): the Q4 quartet mapping off a
 * completed/gated run, the typed refusal discipline, the publish-boundary
 * pin (failing-before-fix), and the value-free checks — all pure, against
 * fake introspection, mirroring the runner test discipline.
 */
import { describe, expect, it } from 'vitest'
import { buildDcrArtifact } from '@assay/pipeline'
import type { PipelineV1 } from '@assay/pipeline'
import { PipelineRunRefusalError } from './errors.js'
import {
  candidateVersionRefFromRun,
  CANDIDATE_SCHEMA_FINGERPRINT_ALGORITHM,
} from './candidate-ref.js'
import { executePipeline } from './runner.js'
import type { PipelineRunCompleted, PipelineRunEngineOps, PipelineRunSourceFile } from './runner.js'
import type { PipelineRunColumn } from './plan.js'
import type { EngineValidationPlan, EngineValidationResult } from '../validate-plan-wire.js'

const SOURCE_FILE: PipelineRunSourceFile = {
  name: 'customers.parquet',
  getFile: async () => new File([new Uint8Array([1])], 'customers.parquet'),
}

function sourceOptions(nodeIds: readonly string[] = ['customers']): readonly {
  nodeId: string
  source: PipelineRunSourceFile
}[] {
  return nodeIds.map((nodeId) => ({ nodeId, source: SOURCE_FILE }))
}

/** source → transform(SG filter) → sql out (view). */
function outPipeline(): PipelineV1 {
  return {
    version: 1,
    pipeline: 'test',
    nodes: [
      { id: 'customers', type: 'source', source: { kind: 'file' } },
      {
        id: 'sg',
        type: 'transform',
        inputs: ['customers'],
        operation: {
          operation: 'filter',
          args: { predicates: [{ column: 'country', operator: 'equals', value: 'SG' }] },
        },
      },
      { id: 'out', type: 'sql', inputs: ['sg'], sql: 'SELECT customer_id FROM sg' },
    ],
  }
}

/** source → transform(SG filter, table) — a single producing node. */
function tablePipeline(): PipelineV1 {
  return {
    version: 1,
    pipeline: 'table',
    nodes: [
      { id: 'customers', type: 'source', source: { kind: 'file' } },
      {
        id: 'sg',
        type: 'transform',
        materialization: 'table',
        inputs: ['customers'],
        operation: {
          operation: 'filter',
          args: { predicates: [{ column: 'country', operator: 'equals', value: 'SG' }] },
        },
      },
    ],
  }
}

/** source → sql out (export). */
function exportPipeline(): PipelineV1 {
  return {
    version: 1,
    pipeline: 'export',
    nodes: [
      { id: 'customers', type: 'source', source: { kind: 'file' } },
      {
        id: 'out',
        type: 'sql',
        materialization: 'export',
        inputs: ['customers'],
        sql: 'SELECT customer_id FROM customers',
      },
    ],
  }
}

/** The export pipeline with its sql node id replaced by `nodeId`. */
function exportPipelineWithNodeId(nodeId: string): PipelineV1 {
  return {
    ...exportPipeline(),
    nodes: exportPipeline().nodes.map((node) =>
      node.type === 'sql' && node.id === 'out' ? { ...node, id: nodeId } : node,
    ),
  }
}

/** source → transform(SG) → sql with publish-mode materialization — the boundary. */
function publishModePipeline(): PipelineV1 {
  return {
    version: 1,
    pipeline: 'publish-mode',
    nodes: [
      { id: 'customers', type: 'source', source: { kind: 'file' } },
      {
        id: 'out',
        type: 'sql',
        materialization: 'publish',
        inputs: ['customers'],
        sql: 'SELECT customer_id FROM customers',
      },
    ],
  }
}

/** Two sources joined — parents derive from both plan inputs. */
function joinPipeline(): PipelineV1 {
  return {
    version: 1,
    pipeline: 'join',
    nodes: [
      { id: 'a', type: 'source', source: { kind: 'file' } },
      { id: 'b', type: 'source', source: { kind: 'file' } },
      {
        id: 'out',
        type: 'sql',
        inputs: ['b', 'a'],
        sql: 'SELECT a.customer_id FROM a JOIN b USING (customer_id)',
      },
    ],
  }
}

/** source → sg → gate(validate sg, fails) → out: a terminal gate leaves `out` unexecuted. */
function lateNodeGatePipeline(): PipelineV1 {
  return {
    version: 1,
    pipeline: 'late-gate',
    nodes: [
      { id: 'customers', type: 'source', source: { kind: 'file' } },
      {
        id: 'sg',
        type: 'transform',
        inputs: ['customers'],
        operation: {
          operation: 'filter',
          args: { predicates: [{ column: 'country', operator: 'equals', value: 'SG' }] },
        },
      },
      { id: 'gate', type: 'validate', input: 'sg', contract: 'contracts/gate.yaml' },
      { id: 'out', type: 'sql', inputs: ['sg'], sql: 'SELECT customer_id FROM sg' },
    ],
  }
}

/** A minimal but realistic engine-op fake (no engine involved). */
class FakeOps implements PipelineRunEngineOps {
  schema: readonly { readonly name: string; readonly type: string }[] = [
    { name: 'customer_id', type: 'BIGINT' },
  ]
  validationValid = true
  schemaError: Error | null = null

  async registerSource(): Promise<number> {
    return 5
  }

  async materialize(): Promise<number> {
    return 2
  }

  async exportRelation(
    _relation: string,
    _sql: string,
    path: string,
  ): Promise<{ path: string; rowCount: number; bytes: number }> {
    return { path, rowCount: 5, bytes: 3 }
  }

  async schemaOf(
    relation: string,
  ): Promise<readonly { readonly name: string; readonly type: string }[]> {
    // The fake introspects every relation identically; referenced so the
    // parameter is used.
    void relation
    if (this.schemaError !== null) throw this.schemaError
    return this.schema
  }

  async validate(): Promise<EngineValidationResult> {
    return {
      valid: this.validationValid,
      rowCount: 2,
      rules: [
        {
          ruleId: 'columns[0].required',
          outcome: 'row-samples',
          failCount: this.validationValid ? 0 : 1,
          failPercent: 0,
          sampleFailures: [],
        },
      ],
    }
  }
}

const GATE_COMPILERS = {
  validate: () => ({ ok: true, plan: {} as EngineValidationPlan }),
}

async function completedOf(
  pipeline: PipelineV1,
  ops: FakeOps = new FakeOps(),
  sourceIds: readonly string[] = ['customers'],
) {
  const result = await executePipeline(pipeline, { sources: sourceOptions(sourceIds) }, ops)
  if (result.status !== 'completed')
    throw new Error(`expected a completed run, got ${result.status}`)
  return result
}

const GATE_CONTRACTS = [{ nodeId: 'gate', contract: { synthetic: true } }]

async function gatedOf(pipeline: PipelineV1, ops: FakeOps = new FakeOps()) {
  const result = await executePipeline(
    pipeline,
    { sources: sourceOptions(), compilers: GATE_COMPILERS, contracts: GATE_CONTRACTS },
    ops,
  )
  if (result.status !== 'gated') throw new Error(`expected a gated run, got ${result.status}`)
  return result
}

/** Independent SHA-256 of the canonical rendering (does not trust the implementation). */
async function independentFingerprint(
  columns: readonly { name: string; type: string }[],
): Promise<string> {
  const rendering = [...columns]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((column) => `${column.name}:${column.type}`)
    .join(',')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rendering))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function refusalOf(promise: Promise<unknown>): Promise<PipelineRunRefusalError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof PipelineRunRefusalError) return error
    throw error
  }
  throw new Error('expected the derivation to refuse')
}

describe('candidateVersionRefFromRun — completed runs (happy path)', () => {
  it('derives the Q4 quartet from a completed run’s materialized output', async () => {
    const ops = new FakeOps()
    const run = await completedOf(outPipeline(), ops)
    const ref = await candidateVersionRefFromRun({
      run,
      plan: outPipeline(),
      nodeId: 'out',
      datasetId: 'customers-clean',
      schemaOf: (relation) => ops.schemaOf(relation),
    })
    const fingerprint = await independentFingerprint(ops.schema)
    expect(ref).toEqual({
      datasetId: 'customers-clean',
      versionId: `customers-clean@${fingerprint.slice(0, 16)}`,
      schemaFingerprint: { algorithm: CANDIDATE_SCHEMA_FINGERPRINT_ALGORITHM, value: fingerprint },
      provenance: { transformationRecipe: 'test|out', parentVersionIds: ['sg'] },
      materialization: { node: 'out' },
    })
  })

  it('an explicit version id, recipe, and parents override the derived defaults', async () => {
    const ops = new FakeOps()
    const run = await completedOf(outPipeline(), ops)
    const ref = await candidateVersionRefFromRun({
      run,
      plan: outPipeline(),
      nodeId: 'out',
      datasetId: 'customers-clean',
      versionId: 'v42',
      transformationRecipe: 'recipes/clean.sql',
      parentVersionIds: ['v1', 'v1', 'v0'],
      schemaOf: (relation) => ops.schemaOf(relation),
    })
    expect(ref.versionId).toBe('v42')
    expect(ref.provenance?.transformationRecipe).toBe('recipes/clean.sql')
    expect(ref.provenance?.parentVersionIds).toEqual(['v0', 'v1'])
  })

  it('parents derive from the plan inputs, canonicalized (sorted, deduplicated)', async () => {
    const ops = new FakeOps()
    const run = await completedOf(joinPipeline(), ops, ['a', 'b'])
    const ref = await candidateVersionRefFromRun({
      run,
      plan: joinPipeline(),
      nodeId: 'out',
      datasetId: 'joined',
      schemaOf: (relation) => ops.schemaOf(relation),
    })
    expect(ref.provenance?.parentVersionIds).toEqual(['a', 'b'])
    expect(ref.provenance?.transformationRecipe).toBe('join|out')
  })

  it('the derived reference builds through the pure DCR builder (builder-clean)', async () => {
    const ops = new FakeOps()
    const run = await completedOf(exportPipeline(), ops)
    const candidate = await candidateVersionRefFromRun({
      run,
      plan: exportPipeline(),
      nodeId: 'out',
      datasetId: 'customers-clean',
      schemaOf: (relation) => ops.schemaOf(relation),
    })
    const base = {
      datasetId: 'customers-clean',
      versionId: 'v1',
      schemaFingerprint: {
        algorithm: CANDIDATE_SCHEMA_FINGERPRINT_ALGORITHM,
        value: 'a'.repeat(64),
      },
      materialization: { node: 'base' },
    }
    const built = buildDcrArtifact({ base, candidate, deltas: {} })
    expect(built.ok).toBe(true)
  })
})

describe('candidateVersionRefFromRun — gated runs', () => {
  it('derives the candidate from a gated run’s executed producing node', async () => {
    const ops = new FakeOps()
    ops.validationValid = false
    const run = await gatedOf(lateNodeGatePipeline(), ops)
    expect(run.gatedAt).toBe('gate')
    const ref = await candidateVersionRefFromRun({
      run,
      plan: lateNodeGatePipeline(),
      nodeId: 'sg',
      datasetId: 'customers-clean',
      schemaOf: (relation) => ops.schemaOf(relation),
    })
    expect(ref.materialization).toEqual({ node: 'sg' })
    expect(ref.datasetId).toBe('customers-clean')
  })

  it('refuses a gated run whose candidate node never executed', async () => {
    const ops = new FakeOps()
    ops.validationValid = false
    const run = await gatedOf(lateNodeGatePipeline(), ops)
    const refusal = await refusalOf(
      candidateVersionRefFromRun({
        run,
        plan: lateNodeGatePipeline(),
        nodeId: 'out',
        datasetId: 'customers-clean',
        schemaOf: (relation) => ops.schemaOf(relation),
      }),
    )
    expect(refusal.reason).toBe('candidate-node-absent')
    expect(refusal.nodeId).toBe('out')
  })
})

const EXPORT_PATH_CASES: readonly {
  readonly label: string
  readonly nodeId: string
  readonly expected: string
}[] = [
  {
    label: 'safe node id',
    nodeId: 'out',
    expected: 'assay-exports/assay-pipeline-export-out.parquet',
  },
  {
    label: 'non-ASCII node id',
    nodeId: 'out ré sumé',
    expected: 'assay-exports/assay-pipeline-export-out~0020r~00e9~0020sum~00e9.parquet',
  },
  {
    label: 'hostile node id',
    nodeId: 'out \u0007 ["<script>]',
    expected:
      'assay-exports/assay-pipeline-export-out~0020~0007~0020~005b~0022~003cscript~003e~005d.parquet',
  },
]

const NOT_MATERIALIZED_CASES: readonly {
  readonly label: string
  readonly plan: PipelineV1
  readonly nodeId: string
  readonly mutateRun: (run: PipelineRunCompleted) => PipelineRunCompleted
}[] = [
  {
    label: 'export result without its artifact path',
    plan: exportPipeline(),
    nodeId: 'out',
    mutateRun: (run) => ({
      ...run,
      nodes: run.nodes.map((node) =>
        node.nodeId === 'out' ? { ...node, exportPath: undefined } : node,
      ),
    }),
  },
  {
    label: 'gate-materialized result',
    plan: outPipeline(),
    nodeId: 'out',
    mutateRun: (run) => ({
      ...run,
      nodes: run.nodes.map((node) =>
        node.nodeId === 'out'
          ? { ...node, materialization: 'gate' as const, gate: undefined }
          : node,
      ),
    }),
  },
  {
    label: 'source result',
    plan: outPipeline(),
    nodeId: 'customers',
    mutateRun: (run) => run,
  },
]

describe('candidateVersionRefFromRun — the export form (value-free paths)', () => {
  it.each(EXPORT_PATH_CASES)(
    'an export node carries the runner’s value-free OPFS artifact path: $label',
    async (row) => {
      const pipeline = exportPipelineWithNodeId(row.nodeId)
      const ops = new FakeOps()
      const run = await completedOf(pipeline, ops)
      const ref = await candidateVersionRefFromRun({
        run,
        plan: pipeline,
        nodeId: row.nodeId,
        datasetId: 'customers-clean',
        schemaOf: (relation) => ops.schemaOf(relation),
      })
      expect(ref.materialization).toEqual({ export: row.expected })
      if (!('export' in ref.materialization)) throw new Error('expected the export form')
      expect(ref.materialization.export).toMatch(
        /^assay-exports\/assay-pipeline-export-[A-Za-z0-9_~-]+\.parquet$/,
      )
      expect(ref.materialization.export).not.toMatch(/[^\x20-\x7e]/)
    },
  )

  it.each(NOT_MATERIALIZED_CASES)(
    'refuses a candidate with no materialized output (candidate-not-materialized): $label',
    async (row) => {
      const ops = new FakeOps()
      const run = row.mutateRun(await completedOf(row.plan, ops))
      const refusal = await refusalOf(
        candidateVersionRefFromRun({
          run,
          plan: row.plan,
          nodeId: row.nodeId,
          datasetId: 'd',
          schemaOf: (relation) => ops.schemaOf(relation),
        }),
      )
      expect(refusal.reason).toBe('candidate-not-materialized')
      expect(refusal.nodeId).toBe(row.nodeId)
    },
  )
})

describe('candidateVersionRefFromRun — refusals (typed, located, value-free)', () => {
  it.each([
    {
      label: 'unknown node id',
      plan: outPipeline(),
      nodeId: 'nope',
      gated: false,
    },
    {
      label: 'gate-not-in-plan node id',
      plan: outPipeline(),
      nodeId: 'gate-not-in-plan',
      gated: false,
    },
    {
      label: 'in-plan validate gate node is not a data node',
      plan: lateNodeGatePipeline(),
      nodeId: 'gate',
      gated: true,
    },
  ] as const)(
    'refuses a node that is not a data node (candidate-node-unknown): $label',
    async (row) => {
      const ops = new FakeOps()
      if (row.gated) ops.validationValid = false
      const run = row.gated ? await gatedOf(row.plan, ops) : await completedOf(row.plan, ops)
      const refusal = await refusalOf(
        candidateVersionRefFromRun({
          run,
          plan: row.plan,
          nodeId: row.nodeId,
          datasetId: 'd',
          schemaOf: (relation) => ops.schemaOf(relation),
        }),
      )
      expect(refusal.reason).toBe('candidate-node-unknown')
      expect(refusal.nodeId).toBe(row.nodeId)
    },
  )

  it('refuses a canceled run even when the node executed (candidate-run-canceled)', async () => {
    const { PipelineRunGuard } = await import('./guard.js')
    const ops = new FakeOps()
    const guard = new PipelineRunGuard()
    const run = await executePipeline(
      outPipeline(),
      {
        sources: sourceOptions(),
        guard,
        onNode: () => guard.invalidate(),
      },
      ops,
    )
    if (run.status !== 'canceled') throw new Error('expected a canceled run')
    const refusal = await refusalOf(
      candidateVersionRefFromRun({
        run,
        plan: outPipeline(),
        nodeId: 'customers',
        datasetId: 'd',
        schemaOf: (relation) => ops.schemaOf(relation),
      }),
    )
    expect(refusal.reason).toBe('candidate-run-canceled')
  })

  it.each([
    {
      label: 'no introspection op was supplied',
      sanitized: [] as readonly string[],
    },
    {
      label: 'the relation is gone (dropped view) — the raw error never crosses the seam',
      schemaOf: async (): Promise<readonly PipelineRunColumn[]> => {
        throw new Error('Catalog Error: relation "secret/internal-table" does not exist')
      },
      sanitized: ['secret', 'Catalog Error'],
    },
    {
      label: 'an empty introspected schema mints no fingerprint',
      schemaOf: async (): Promise<readonly PipelineRunColumn[]> => [],
      sanitized: [],
    },
  ] as const)(
    'refuses when the schema is unavailable (candidate-schema-unavailable): $label',
    async (row) => {
      const ops = new FakeOps()
      const run = await completedOf(outPipeline(), ops)
      const schemaOf = 'schemaOf' in row ? row.schemaOf : undefined
      const refusal = await refusalOf(
        candidateVersionRefFromRun({
          run,
          plan: outPipeline(),
          nodeId: 'out',
          datasetId: 'd',
          ...(schemaOf === undefined ? {} : { schemaOf }),
        }),
      )
      expect(refusal.reason).toBe('candidate-schema-unavailable')
      for (const text of row.sanitized) expect(refusal.message).not.toContain(text)
    },
  )

  it('refuses unusable identity strings (candidate-identity-invalid)', async () => {
    const ops = new FakeOps()
    const run = await completedOf(outPipeline(), ops)
    const derive = (over: {
      datasetId?: string
      versionId?: string
      transformationRecipe?: string
      parentVersionIds?: readonly string[]
    }) =>
      candidateVersionRefFromRun({
        run,
        plan: outPipeline(),
        nodeId: 'out',
        datasetId: 'd',
        schemaOf: (relation) => ops.schemaOf(relation),
        ...over,
      })
    for (const datasetId of ['', 'bad\u0000id']) {
      const refusal = await refusalOf(derive({ datasetId }))
      expect(refusal.reason).toBe('candidate-identity-invalid')
    }
    for (const versionId of ['', 'bad\u0000id']) {
      const refusal = await refusalOf(derive({ versionId }))
      expect(refusal.reason).toBe('candidate-identity-invalid')
    }
    for (const transformationRecipe of ['', 'bad\u0000recipe']) {
      const refusal = await refusalOf(derive({ transformationRecipe }))
      expect(refusal.reason).toBe('candidate-identity-invalid')
    }
    const refusal = await refusalOf(derive({ parentVersionIds: ['ok', ''] }))
    expect(refusal.reason).toBe('candidate-identity-invalid')
  })

  it('refuses a caller-supplied plan with a non-local mode (unsupported-materialization)', async () => {
    const ops = new FakeOps()
    const run = await completedOf(outPipeline(), ops)
    const cachePlan = {
      order: ['out'],
      nodes: [
        {
          nodeId: 'out',
          kind: 'sql' as const,
          relation: 'out',
          quotedRelation: '"out"',
          sql: 'SELECT 1',
          materialization: 'cache' as const,
        },
      ],
    }
    const refusal = await refusalOf(
      candidateVersionRefFromRun({
        run,
        plan: cachePlan,
        nodeId: 'out',
        datasetId: 'd',
        schemaOf: (relation) => ops.schemaOf(relation),
      }),
    )
    expect(refusal.reason).toBe('unsupported-materialization')
  })
})

describe('candidateVersionRefFromRun — the publish boundary (p3-2 pin)', () => {
  // The synthetic run stands in for a hypothetical future runner that
  // executed publish mode: the derivation must still refuse, because the
  // publish boundary is explicit (ADR 0033/0035). Wiring publish would have
  // to delete this pin (P3 queue §2 STOP boundary).
  async function publishModeWorld() {
    const ops = new FakeOps()
    const run = await completedOf(outPipeline(), ops)
    return { run, ops }
  }

  it('a publish-mode producing node refuses (publish-materialization) before any introspection', async () => {
    const { run } = await publishModeWorld()
    let introspected = 0
    const refusal = await refusalOf(
      candidateVersionRefFromRun({
        run,
        plan: publishModePipeline(),
        nodeId: 'out',
        datasetId: 'd',
        schemaOf: () => {
          introspected += 1
          return Promise.resolve([{ name: 'x', type: 'BIGINT' }])
        },
      }),
    )
    expect(refusal.name).toBe('PipelineRunRefusalError')
    expect(refusal.reason).toBe('publish-materialization')
    expect(refusal.nodeId).toBe('out')
    expect(introspected).toBe(0)
  })
})

describe('candidateVersionRefFromRun — value-free discipline (ADR 0025)', () => {
  it('no column identity enters the reference — only the hash of it', async () => {
    const ops = new FakeOps()
    ops.schema = [
      { name: 'salary_cc', type: 'DECIMAL(18,2)' },
      { name: 'customer_id', type: 'BIGINT' },
    ]
    const run = await completedOf(tablePipeline(), ops)
    const ref = await candidateVersionRefFromRun({
      run,
      plan: tablePipeline(),
      nodeId: 'sg',
      datasetId: 'd',
      schemaOf: (relation) => ops.schemaOf(relation),
    })
    const rendered = JSON.stringify(ref)
    expect(rendered).not.toContain('salary_cc')
    expect(rendered).not.toContain('DECIMAL')
    expect(ref.schemaFingerprint.value).toMatch(/^[0-9a-f]{64}$/)
  })

  it.each([
    {
      label: 'not-materialized source result',
      nodeId: 'customers',
      datasetId: 'SENTINEL-identity-xyz',
      canceled: false,
      reason: 'candidate-not-materialized',
    },
    {
      label: 'unknown node',
      nodeId: 'SENTINEL-node-xyz',
      datasetId: 'SENTINEL-identity-xyz',
      canceled: false,
      reason: 'candidate-node-unknown',
    },
    {
      label: 'unusable identity string (empty version id)',
      nodeId: 'out',
      datasetId: 'SENTINEL-identity-xyz',
      versionId: '',
      canceled: false,
      reason: 'candidate-identity-invalid',
    },
    {
      label: 'canceled run',
      nodeId: 'out',
      datasetId: 'SENTINEL-identity-xyz',
      canceled: true,
      reason: 'candidate-run-canceled',
    },
  ] as const)('every refusal message is a fixed value-free class: $label', async (row) => {
    const ops = new FakeOps()
    const run = await completedOf(outPipeline(), ops)
    const versionId = 'versionId' in row ? row.versionId : undefined
    const refusal = await refusalOf(
      candidateVersionRefFromRun({
        run: row.canceled ? { ...run, status: 'canceled', nextNodeId: null } : run,
        plan: outPipeline(),
        nodeId: row.nodeId,
        datasetId: row.datasetId,
        ...(versionId === undefined ? {} : { versionId }),
        schemaOf: (relation) => ops.schemaOf(relation),
      }),
    )
    expect(refusal.reason).toBe(row.reason)
    expect(refusal.message).toBeTypeOf('string')
    // Messages name the class of the problem, never the caller's strings.
    expect(refusal.message).not.toContain('SENTINEL-identity-xyz')
    expect(refusal.message).not.toContain('SENTINEL-node-xyz')
  })
})
