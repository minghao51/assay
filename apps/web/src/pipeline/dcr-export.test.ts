// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Unit pins for the p3-4 web DCR export (`./dcr-export`).
 *
 * The LOAD-BEARING PIN: the web derivation — the real `parsePipeline` over
 * the committed golden gated pipeline, the real p3-2
 * `candidateVersionRefFromRun`, the real `@assay/diff` classifier, the real
 * p3-1 `buildDcrArtifact` + `serializeDcr`, with ONLY the engine
 * introspection faked (the session seam; the real-engine path is the
 * playwright journey) — produces bytes IDENTICAL to the committed golden
 * `fixtures/dcr/cli-gated-run.yaml` the p3-3 CLI path minted. That is the
 * web≡CLI byte-agreement, asserted byte-for-byte, plus run-to-run stability.
 *
 * Also pinned here: the D19-OQ-5 export-time liveness refusal (typed data,
 * nothing built), the full typed refusal taxonomy, the value-free scan
 * (ADR 0025), and the m5-3/m6-4 delivery discipline (messages + both save
 * strategies + the same-source refusal). The liveness, refusal-taxonomy,
 * delivery-write and destination matrices are table-driven `it.each` blocks;
 * every row names itself in the test title so a failure identifies the row.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parsePipeline } from '@assay/pipeline'
import type { PipelineV1 } from '@assay/pipeline'
import type { PipelineRunColumn, PipelineRunResult } from '@assay/engine-duckdb'
import { describe, expect, it } from 'vitest'
import {
  DCR_EXPORT_CANCELLED_MESSAGE,
  DCR_EXPORT_SAME_SOURCE_MESSAGE,
  dcrArtifactFileName,
  dcrExportableNodeIds,
  dcrExportFailureMessage,
  dcrExportSuccessMessage,
  dcrRefusalMessage,
  deriveDcrArtifact,
  requestDcrDestination,
  writeDcrCopy,
} from './dcr-export'
import type { SaveDestination, SaveStrategy } from '../export/save-destination'
import type {
  DcrExportRefusal,
  DcrExportRun,
  DcrExportSpec,
  RequestDcrDestinationDeps,
} from './dcr-export'

const REPO_ROOT = process.cwd()
const GOLDEN_PIPELINE_PATH = join(REPO_ROOT, 'fixtures', 'pipeline', 'cli_dcr_gated.yaml')
const COMMITTED_GOLDEN_PATH = join(REPO_ROOT, 'fixtures', 'dcr', 'cli-gated-run.yaml')

/** The committed golden gated pipeline (the CLI byte-pin's own input). */
function goldenPipelineText(): string {
  expect(existsSync(GOLDEN_PIPELINE_PATH), 'the golden gated pipeline fixture must exist').toBe(
    true,
  )
  return readFileSync(GOLDEN_PIPELINE_PATH, 'utf8')
}

/** The committed golden artifact the p3-3 CLI path minted (byte-pin target). */
function committedGoldenBytes(): Buffer {
  expect(existsSync(COMMITTED_GOLDEN_PATH), 'the committed golden artifact must exist').toBe(true)
  return readFileSync(COMMITTED_GOLDEN_PATH)
}

/**
 * The executed golden gated run, exactly as the engine produces it: the run
 * stops at the failing `quality` validate gate after `by_country`
 * materialized (1 SG group), so the executed prefix is the lineage.
 */
function goldenGatedRun(): Extract<PipelineRunResult, { status: 'gated' }> {
  return {
    status: 'gated',
    gatedAt: 'quality',
    gate: 'validation-failed',
    nextNodeId: null,
    nodes: [
      { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'source' },
      { nodeId: 'renamed', relation: 'renamed', rowCount: 5, materialization: 'view' },
      { nodeId: 'sg_only', relation: 'sg_only', rowCount: 2, materialization: 'view' },
      { nodeId: 'by_country', relation: 'by_country', rowCount: 1, materialization: 'view' },
      {
        nodeId: 'quality',
        relation: 'by_country',
        rowCount: 1,
        materialization: 'gate',
        gate: { class: 'validate', input: 'by_country', valid: false, violatedRules: 1 },
      },
    ],
  }
}

/**
 * The two materialized relations' schemas — the engine introspection the
 * golden run produced (types as DuckDB spells them for the CSV fixture).
 * This is the ONE fake: the session seam (`schemaOf`), same boundary the
 * CLI unit tests fake.
 */
function goldenSchemaOf(relation: string): readonly PipelineRunColumn[] {
  if (relation === 'renamed') {
    return [
      { name: 'customer_ref', type: 'BIGINT' },
      { name: 'country', type: 'VARCHAR' },
      { name: 'income', type: 'BIGINT' },
      { name: 'signup_date', type: 'DATE' },
    ]
  }
  if (relation === 'by_country') {
    return [
      { name: 'country', type: 'VARCHAR' },
      { name: 'customers', type: 'BIGINT' },
    ]
  }
  return [{ name: 'customer_id', type: 'BIGINT' }]
}

/** The golden journey's side spec (the CLI's --base/--candidate flags). */
function goldenSpec(): DcrExportSpec {
  return {
    baseNodeId: 'renamed',
    baseDatasetId: 'customers_base',
    candidateNodeId: 'by_country',
    candidateDatasetId: 'customers_by_country',
  }
}

function deriveGolden(): ReturnType<typeof deriveDcrArtifact> {
  const parsed = parsePipeline(goldenPipelineText())
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) throw new Error('the golden pipeline must parse')
  return deriveDcrArtifact({
    run: goldenGatedRun(),
    plan: parsed.pipeline,
    schemaOf: async (relation) => goldenSchemaOf(relation),
    spec: goldenSpec(),
  })
}

/** Distinctive synthetic cell values of the golden CSV fixture (never real). */
const GOLDEN_CELL_VALUES = [
  'SG',
  'US',
  'DE',
  '52000',
  '61000',
  '48000',
  '75000',
  '2025-01-04',
  '2025-02-02',
  '2025-02-19',
  '2025-03-01',
]

describe('deriveDcrArtifact — the web≡CLI byte-agreement pin (load-bearing)', () => {
  it('web bytes ≡ the committed CLI-minted golden bytes, byte-for-byte', async () => {
    const derived = await deriveGolden()
    expect(derived.ok).toBe(true)
    if (!derived.ok) return
    const webBytes = Buffer.from(derived.yaml, 'utf8')
    expect(webBytes.equals(committedGoldenBytes())).toBe(true)
  })

  it('is byte-stable across derivations (no wall-clock)', async () => {
    const first = await deriveGolden()
    const second = await deriveGolden()
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(first.yaml).toBe(second.yaml)
  })

  it('the summary carries the value-free counts (findings, verdicts, honest roll-up)', async () => {
    const derived = await deriveGolden()
    expect(derived.ok).toBe(true)
    if (!derived.ok) return
    expect(derived.summary).toEqual({
      baseDatasetId: 'customers_base',
      candidateDatasetId: 'customers_by_country',
      baseNodeId: 'renamed',
      candidateNodeId: 'by_country',
      schemaDriftFindings: 4,
      validationVerdicts: 1,
      validationValid: false,
    })
  })

  it('is value-free: no dataset cell value reaches the artifact bytes (ADR 0025)', async () => {
    const derived = await deriveGolden()
    expect(derived.ok).toBe(true)
    if (!derived.ok) return
    for (const value of GOLDEN_CELL_VALUES) {
      expect(derived.yaml).not.toContain(value)
    }
  })
})

describe('deriveDcrArtifact — the D19-OQ-5 export-time liveness refusal', () => {
  // Call order in deriveDcrArtifact: 1 = base derive (renamed), 2 = candidate
  // derive (by_country), 3 = export-time verify of the base, 4 = export-time
  // verify of the candidate. The call count pins that the verify-time rows
  // actually reach `verifyMaterializationLive` rather than failing earlier.
  const LIVENESS_CASES: readonly {
    readonly label: string
    readonly nodeId: string
    readonly schemaCalls: number
    readonly resolve: (call: number, relation: string) => readonly PipelineRunColumn[]
  }[] = [
    {
      label: 'the base derivation introspection throws (call 1)',
      nodeId: 'renamed',
      schemaCalls: 1,
      resolve: () => {
        throw new Error('the view was dropped')
      },
    },
    {
      label: 'the base derivation introspection returns an empty schema (call 1)',
      nodeId: 'renamed',
      schemaCalls: 1,
      resolve: () => [],
    },
    {
      label: 'the export-time verify of the base throws after derivation (call 3)',
      nodeId: 'renamed',
      schemaCalls: 3,
      resolve: (call, relation) => {
        if (call === 3) throw new Error('the view was dropped after derivation')
        return goldenSchemaOf(relation)
      },
    },
    {
      label: 'the export-time verify of the candidate is an empty schema (call 4)',
      nodeId: 'by_country',
      schemaCalls: 4,
      resolve: (call, relation) => (call === 4 ? [] : goldenSchemaOf(relation)),
    },
  ]

  it.each(LIVENESS_CASES)(
    'a relation that cannot be resolved at export time refuses loudly — dangling, typed, nothing built: $label',
    async ({ label, nodeId, schemaCalls, resolve }) => {
      const parsed = parsePipeline(goldenPipelineText())
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) return
      let calls = 0
      const derived = await deriveDcrArtifact({
        run: goldenGatedRun(),
        plan: parsed.pipeline,
        schemaOf: async (relation) => {
          calls += 1
          return resolve(calls, relation)
        },
        spec: goldenSpec(),
      })
      expect(calls, `${label}: schemaOf call count`).toBe(schemaCalls)
      expect(derived).toEqual({
        ok: false,
        refusal: { reason: 'dangling-materialization', nodeId },
      })
    },
  )
})

describe('deriveDcrArtifact — the typed refusal taxonomy', () => {
  const parsed = parsePipeline(goldenPipelineText())
  const plan = parsed.ok ? parsed.pipeline : null

  interface RefusalInput {
    readonly run: DcrExportRun
    readonly plan: PipelineV1
    readonly spec: DcrExportSpec
  }

  type RefusalRow = {
    readonly label: string
    readonly expected: DcrExportRefusal
    readonly patch: (input: RefusalInput) => RefusalInput
  }

  const withSpec =
    (over: Partial<DcrExportSpec>): RefusalRow['patch'] =>
    ({ run, plan: basePlan, spec }) => ({ run, plan: basePlan, spec: { ...spec, ...over } })

  const withPlannedMaterialization =
    (nodeId: string, materialization: 'publish' | 'cache'): RefusalRow['patch'] =>
    ({ run, plan: basePlan, spec }) => ({
      run,
      plan: {
        ...basePlan,
        nodes: basePlan.nodes.map((node) =>
          node.id === nodeId && node.type === 'transform' ? { ...node, materialization } : node,
        ),
      },
      spec,
    })

  const REFUSAL_ROWS: readonly RefusalRow[] = [
    {
      label: 'an unknown node id is node-unknown',
      patch: withSpec({ baseNodeId: 'ghost' }),
      expected: { reason: 'node-unknown', nodeId: 'ghost' },
    },
    {
      label: 'a node the run never executed is node-absent',
      patch: ({ run, plan: basePlan, spec }) => ({
        run: { ...run, nodes: run.nodes.slice(0, 2) },
        plan: basePlan,
        spec,
      }),
      expected: { reason: 'node-absent', nodeId: 'by_country' },
    },
    {
      label: 'a gate node is node-unknown (gates are not data nodes of the plan)',
      patch: withSpec({ candidateNodeId: 'quality' }),
      expected: { reason: 'node-unknown', nodeId: 'quality' },
    },
    {
      label: 'a source node is node-not-materialized too',
      patch: withSpec({ baseNodeId: 'customers' }),
      expected: { reason: 'node-not-materialized', nodeId: 'customers' },
    },
    {
      label: 'an empty base dataset id is identity-invalid',
      patch: withSpec({ baseDatasetId: '' }),
      expected: { reason: 'identity-invalid', nodeId: 'renamed' },
    },
    {
      label: 'an empty candidate dataset id is identity-invalid',
      patch: withSpec({ candidateDatasetId: '' }),
      expected: { reason: 'identity-invalid', nodeId: 'by_country' },
    },
    {
      label: 'a publish-mode node is publish-materialization (ADR 0033/0035 boundary)',
      patch: withPlannedMaterialization('by_country', 'publish'),
      expected: { reason: 'publish-materialization', nodeId: 'by_country' },
    },
    {
      label: 'a non-local cache-mode node is unsupported-materialization',
      patch: withPlannedMaterialization('by_country', 'cache'),
      expected: { reason: 'unsupported-materialization', nodeId: 'by_country' },
    },
    {
      label: 'a canceled run is run-canceled even when the node executed',
      patch: ({ plan: basePlan, spec }) => ({
        // The panel never passes a canceled run (DcrExportRun is total by
        // construction); this reaches mapRefusal's canceled mapping directly.
        run: { status: 'canceled', nodes: [], nextNodeId: 'customers' } as unknown as DcrExportRun,
        plan: basePlan,
        spec,
      }),
      expected: { reason: 'run-canceled', nodeId: 'renamed' },
    },
  ]

  it.each(REFUSAL_ROWS)(
    'maps the refusal to typed data: $label',
    async ({ label, patch, expected }) => {
      if (plan === null) throw new Error('the golden pipeline must parse')
      const input = patch({ run: goldenGatedRun(), plan, spec: goldenSpec() })
      const derived = await deriveDcrArtifact({
        run: input.run,
        plan: input.plan,
        schemaOf: async (relation) => goldenSchemaOf(relation),
        spec: input.spec,
      })
      expect(derived, label).toEqual({ ok: false, refusal: expected })
    },
  )

  it('every refusal message states that nothing was written', () => {
    for (const reason of [
      'dangling-materialization',
      'run-canceled',
      'node-unknown',
      'node-absent',
      'node-not-materialized',
      'publish-materialization',
      'unsupported-materialization',
      'identity-invalid',
      'builder-refused',
      'same-node',
    ] as const) {
      expect(dcrRefusalMessage({ reason, nodeId: null })).toContain('Nothing was written')
    }
    // The dangling body copy (the OQ-5 in-panel line) names the resolution
    // failure itself, not just the common no-write promise.
    expect(
      dcrRefusalMessage({ reason: 'dangling-materialization', nodeId: 'by_country' }),
    ).toContain('no longer')
  })
})

describe('dcrExportableNodeIds — the offered side options', () => {
  it('offers materialized data nodes in execution order, never source/gate nodes (export nodes included)', () => {
    expect(dcrExportableNodeIds(goldenGatedRun())).toEqual(['renamed', 'sg_only', 'by_country'])

    // An export node is offered (the derivation refuses it loudly if it dangles).
    const run = goldenGatedRun()
    const withExport: Extract<PipelineRunResult, { status: 'gated' }> = {
      ...run,
      nodes: [
        ...run.nodes,
        {
          nodeId: 'dump',
          relation: 'dump',
          rowCount: 1,
          materialization: 'export',
          exportPath: '/pipeline-exports/dump.parquet',
        },
      ],
    }
    expect(dcrExportableNodeIds(withExport)).toContain('dump')
  })
})

describe('the m5-3/m6-4 delivery discipline', () => {
  const YAML = 'format: assay-dcr\nversion: 1\n'

  const WRITE_ROWS: readonly {
    readonly label: string
    readonly expectedStrategy: SaveStrategy
    readonly exercise: (yaml: string, expectedStrategy: SaveStrategy) => Promise<void>
  }[] = [
    {
      label:
        'download delivers the exact blob bytes with the YAML type and new-file artifact name (never a source name)',
      expectedStrategy: 'download',
      exercise: async (yaml, expectedStrategy) => {
        const delivered: { readonly blob: Blob; readonly fileName: string }[] = []
        const strategy = await writeDcrCopy(
          { via: 'download' },
          { yaml },
          {
            deliverDownload: (blob, fileName) => {
              delivered.push({ blob, fileName })
            },
          },
        )
        expect(strategy).toBe(expectedStrategy)
        expect(delivered).toHaveLength(1)
        const entry = delivered[0]
        if (entry === undefined) throw new Error('the download was not delivered')
        expect(entry.fileName).toBe('assay-dcr.yaml')
        expect(entry.fileName).toBe(dcrArtifactFileName())
        expect(entry.blob.type).toBe('application/yaml')
        expect(Buffer.from(await entry.blob.arrayBuffer()).toString('utf8')).toBe(yaml)
      },
    },
    {
      label: 'file-system-access writes the exact bytes to the picked handle and closes it',
      expectedStrategy: 'file-system-access',
      exercise: async (yaml, expectedStrategy) => {
        const written: Uint8Array<ArrayBuffer>[] = []
        let closeCalls = 0
        const strategy = await writeDcrCopy(
          {
            via: 'file-system-access',
            handle: {
              createWritable: async () => ({
                write: async (chunk) => {
                  written.push(chunk)
                },
                close: async () => {
                  closeCalls += 1
                },
              }),
            },
          },
          { yaml },
        )
        expect(strategy).toBe(expectedStrategy)
        expect(Buffer.from(written[0] ?? []).toString('utf8')).toBe(yaml)
        expect(closeCalls).toBe(1)
      },
    },
  ]

  it.each(WRITE_ROWS)('writeDcrCopy delivery: $label', async ({ exercise, expectedStrategy }) => {
    await exercise(YAML, expectedStrategy)
  })

  it('without a retained source identity the save picker is never offered', async () => {
    const destination = await requestDcrDestination({
      showSaveFilePicker: async () => {
        throw new Error('the picker must never be offered')
      },
    })
    expect(destination).toEqual({ via: 'download' })
  })

  interface DestinationRow {
    readonly label: string
    readonly deps: RequestDcrDestinationDeps
    readonly expected?: SaveDestination | null
    readonly rejects?: string
  }

  const DESTINATION_ROWS: readonly DestinationRow[] = [
    {
      label: 'a picked handle that IS the opened source is refused before any write',
      deps: {
        capabilities: { fileSavePicker: true },
        showSaveFilePicker: async () => ({
          createWritable: async () => {
            throw new Error('must never reach a write')
          },
        }),
        sourceIdentity: { isSameEntry: async () => true },
      },
      expected: { via: 'refused-source' },
    },
    {
      label: 'an isSameEntry check that throws fails closed to refused-source',
      deps: {
        capabilities: { fileSavePicker: true },
        showSaveFilePicker: async () => ({
          createWritable: async () => {
            throw new Error('must never reach a write')
          },
        }),
        sourceIdentity: {
          isSameEntry: async () => {
            throw new Error('identity unprovable')
          },
        },
      },
      expected: { via: 'refused-source' },
    },
    {
      label: 'a picker that fails for a real reason propagates (surfaced by the caller)',
      deps: {
        capabilities: { fileSavePicker: true },
        showSaveFilePicker: async () => {
          throw new Error('picker crashed')
        },
        sourceIdentity: { isSameEntry: async () => false },
      },
      rejects: 'picker crashed',
    },
    {
      label: 'a dismissed picker resolves null (a real cancel, not a failure)',
      deps: {
        capabilities: { fileSavePicker: true },
        showSaveFilePicker: async () => {
          throw Object.assign(new Error('user dismissed'), { name: 'AbortError' })
        },
        sourceIdentity: { isSameEntry: async () => false },
      },
      expected: null,
    },
    {
      label: 'an unsupported fileSavePicker capability routes to download (picker never offered)',
      deps: {
        capabilities: { fileSavePicker: false },
        showSaveFilePicker: async () => {
          throw new Error('the picker must never be offered')
        },
        sourceIdentity: { isSameEntry: async () => false },
      },
      expected: { via: 'download' },
    },
  ]

  it.each(DESTINATION_ROWS)('requestDcrDestination: $label', async (row) => {
    if (row.rejects !== undefined) {
      await expect(requestDcrDestination(row.deps)).rejects.toThrow(row.rejects)
      return
    }
    const destination = await requestDcrDestination(row.deps)
    expect(destination).toEqual(row.expected)
  })

  it('the result lines are honest about strategy and the unchanged source', () => {
    const summary = {
      baseDatasetId: 'b',
      candidateDatasetId: 'c',
      baseNodeId: 'x',
      candidateNodeId: 'y',
      schemaDriftFindings: 4,
      validationVerdicts: 1,
      validationValid: false,
    }
    expect(dcrExportSuccessMessage(summary, 'download')).toContain('new file')
    expect(dcrExportSuccessMessage(summary, 'download')).toContain('The opened file is unchanged')
    expect(dcrExportSuccessMessage(summary, 'file-system-access')).toContain('to a new file')
    expect(DCR_EXPORT_CANCELLED_MESSAGE).toContain('no new file was written')
    expect(DCR_EXPORT_SAME_SOURCE_MESSAGE).toContain('Nothing was written')
    expect(dcrExportFailureMessage(new Error('boom\nSQL: select *'))).toContain('boom')
    expect(dcrExportFailureMessage(new Error('boom\nSQL: select *'))).not.toContain('SQL')
    expect(dcrExportFailureMessage(new Error('boom'))).toContain('No file was written')
  })
})
