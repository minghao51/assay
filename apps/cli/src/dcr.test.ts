// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Unit tests for `assay dcr` (p3-3): option resolution, the exclusive-write
 * (ADR 0012) pin, the derivation core over FAKE runs (typed refusals, the
 * D19-OQ-5 dangling-materialization pin, the honest no-verdict roll-up),
 * and the export-report renderers' byte contracts. The end-to-end journeys
 * (including the golden byte pin) live in `dcr.integration.test.ts`.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { lstat, open, rename, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PipelineV1 } from '@assay/pipeline'
import type { PipelineRunNodeResult, PipelineRunResult } from '@assay/engine-duckdb/node'
import {
  deriveDcrArtifact,
  resolveDcrOptions,
  runDcrCommand,
  writeDcrArtifactNew,
  writeDcrArtifactNewWithFs,
} from './dcr.js'
import type { DcrOptions, DcrWriteFs, DcrWriteStat } from './dcr.js'
import { CliError } from './errors.js'
import type { CommandContext } from './context.js'
import { renderHumanDcrExportReport, renderJsonDcrExportReport } from './report-dcr.js'
import { REPORT_VERSION } from './report-shared.js'
import { plainStyle } from './style.js'

// A minimal well-typed IR: src → left (the base side) → right (the candidate side).
const PLAN: PipelineV1 = {
  version: 1,
  pipeline: 'unit_plan',
  nodes: [
    { id: 'src', type: 'source', source: { kind: 'file', path: 'secret-dataset.csv' } },
    {
      id: 'left',
      type: 'transform',
      inputs: ['src'],
      operation: { operation: 'rename', args: { columns: { a: 'b' } } },
    },
    {
      id: 'right',
      type: 'transform',
      inputs: ['left'],
      operation: { operation: 'filter', args: { predicates: [] } },
    },
  ],
}

function dataNode(
  nodeId: string,
  relation: string,
  rowCount: number,
  materialization: PipelineRunNodeResult['materialization'],
  gate?: PipelineRunNodeResult['gate'],
): PipelineRunNodeResult {
  return { nodeId, relation, rowCount, materialization, ...(gate === undefined ? {} : { gate }) }
}

/** A completed three-node run: src → left → right (no gates executed). */
const COMPLETED_RUN: PipelineRunResult = {
  status: 'completed',
  nodes: [
    dataNode('src', 'src', 5, 'source'),
    dataNode('left', 'left', 5, 'view'),
    dataNode('right', 'right', 2, 'view'),
  ],
}

/** The two materialized relations' schemas: a column leaves and one arrives. */
function unitSchemaOf(relation: string): readonly { name: string; type: string }[] {
  if (relation === 'left') {
    return [
      { name: 'country', type: 'VARCHAR' },
      { name: 'customer_ref', type: 'BIGINT' },
    ]
  }
  if (relation === 'right') {
    return [
      { name: 'country', type: 'VARCHAR' },
      { name: 'customers', type: 'BIGINT' },
    ]
  }
  return [
    { name: 'customer_id', type: 'BIGINT' },
    { name: 'country', type: 'VARCHAR' },
  ]
}

function deriveInput(overrides?: {
  readonly plan?: PipelineV1
  readonly run?: PipelineRunResult
  readonly schemaOf?: (relation: string) => Promise<readonly { name: string; type: string }[]>
  readonly baseNodeId?: string
  readonly candidateNodeId?: string
  readonly baseDatasetId?: string
}) {
  return {
    plan: overrides?.plan ?? PLAN,
    run: overrides?.run ?? COMPLETED_RUN,
    schemaOf: overrides?.schemaOf ?? (async (relation: string) => unitSchemaOf(relation)),
    baseNodeId: overrides?.baseNodeId ?? 'left',
    baseDatasetId: overrides?.baseDatasetId ?? 'unit_base',
    candidateNodeId: overrides?.candidateNodeId ?? 'right',
    candidateDatasetId: 'unit_candidate',
  }
}

describe('resolveDcrOptions', () => {
  const base = {
    positionals: ['pipeline.yaml'],
    out: 'artifact.yaml',
    baseNode: 'left',
    baseDatasetId: 'b',
    candidateNode: 'right',
    candidateDatasetId: 'c',
  }

  it('resolves the full flag set', () => {
    const options = resolveDcrOptions({ ...base, format: 'json', keys: ['k'] })
    expect(options).toMatchObject({
      pipelinePath: 'pipeline.yaml',
      outPath: 'artifact.yaml',
      baseNodeId: 'left',
      candidateNodeId: 'right',
      format: 'json',
      keys: ['k'],
    })
  })

  it('defaults the format to human and keys to empty', () => {
    const options = resolveDcrOptions({ ...base })
    expect(options.format).toBe('human')
    expect(options.keys).toEqual([])
  })

  it.each([
    ['missing the pipeline path', { positionals: [] }, 'dcr requires a pipeline file path'],
    ['missing --out', { ...base, out: undefined }, 'dcr requires --out <path>'],
    ['missing --base-node', { ...base, baseNode: undefined }, 'dcr requires --base-node'],
    [
      'missing --base-dataset-id',
      { ...base, baseDatasetId: undefined },
      'dcr requires --base-dataset-id',
    ],
    [
      'missing --candidate-node',
      { ...base, candidateNode: undefined },
      'dcr requires --candidate-node',
    ],
    [
      'missing --candidate-dataset-id',
      { ...base, candidateDatasetId: undefined },
      'dcr requires --candidate-dataset-id',
    ],
  ] as const)('%s (exit 2)', (_name, flags, message) => {
    let caught: unknown
    try {
      resolveDcrOptions(flags)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(CliError)
    expect((caught as CliError).exitCode).toBe(2)
    expect((caught as CliError).message).toContain(message)
  })

  it.each([
    [
      'refuses the same node for both sides',
      { ...base, candidateNode: 'left' },
      'must be different nodes',
    ],
    [
      'rejects --contract (cross-command flag, never silently ignored)',
      { ...base, contract: 'c.yaml' },
      'dcr does not take --contract',
    ],
    [
      'rejects --infer (cross-command flag, never silently ignored)',
      { ...base, infer: true },
      'dcr does not take --infer',
    ],
    [
      'rejects --sample-limit (cross-command flag, never silently ignored)',
      { ...base, sampleLimit: '5' },
      'dcr does not take --sample-limit',
    ],
    [
      'refuses an unknown --format spelling',
      { ...base, format: 'yaml' },
      "--format must be 'human' or 'json'",
    ],
  ] as const)('%s', (_name, flags, message) => {
    let caught: unknown
    try {
      resolveDcrOptions(flags)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(CliError)
    expect((caught as CliError).exitCode).toBe(2)
    expect((caught as CliError).message).toContain(message)
  })
})

describe('writeDcrArtifactNew — the ADR 0012 no-rewrite pin', () => {
  it('creates a new file with the exact bytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'artifact.yaml')
    const text = 'format: assay-dcr\n'
    const written = await writeDcrArtifactNew(out, text)
    expect(written).toEqual({ ok: true, bytes: Buffer.byteLength(text, 'utf8') })
    expect(readFileSync(out, 'utf8')).toBe('format: assay-dcr\n')
  })

  it('refuses an existing path and leaves its bytes untouched', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'artifact.yaml')
    writeFileSync(out, 'original bytes\n')
    const refused = await writeDcrArtifactNew(out, 'replacement bytes\n')
    expect(refused).toEqual({ ok: false, reason: 'path-exists' })
    expect(readFileSync(out, 'utf8')).toBe('original bytes\n')
  })

  it('returns the UTF-8 BYTE length, not the character count', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'unicode.yaml')
    const text = 'format: assay-dcr\nnote: café — naïve\n'
    const written = await writeDcrArtifactNew(out, text)
    expect(text.length).not.toBe(Buffer.byteLength(text, 'utf8'))
    expect(written).toEqual({ ok: true, bytes: Buffer.byteLength(text, 'utf8') })
    expect(readFileSync(out, 'utf8')).toBe(text)
  })
})

/**
 * The private fs seam for the exclusive write (B05): operation counters plus
 * optional fault injection over the real filesystem.
 */
interface ProbeFs {
  readonly fs: DcrWriteFs
  readonly calls: { stat: number; write: number; close: number; lstat: number; unlink: number }
}

function probeFs(overrides: Partial<DcrWriteFs> = {}): ProbeFs {
  const calls = { stat: 0, write: 0, close: 0, lstat: 0, unlink: 0 }
  const fs: DcrWriteFs = {
    open: (path, flags, mode) =>
      overrides.open === undefined ? open(path, flags, mode) : overrides.open(path, flags, mode),
    stat: async (handle) => {
      calls.stat += 1
      return overrides.stat === undefined ? await handle.stat() : await overrides.stat(handle)
    },
    write: async (handle, bytes, offset, length) => {
      calls.write += 1
      return overrides.write === undefined
        ? await handle.write(bytes, offset, length, null)
        : await overrides.write(handle, bytes, offset, length)
    },
    close: async (handle) => {
      calls.close += 1
      if (overrides.close !== undefined) await overrides.close(handle)
      else await handle.close()
    },
    lstat: async (path) => {
      calls.lstat += 1
      return overrides.lstat === undefined ? await lstat(path) : await overrides.lstat(path)
    },
    unlink: async (path) => {
      calls.unlink += 1
      if (overrides.unlink !== undefined) await overrides.unlink(path)
      else await unlink(path)
    },
  }
  return { fs, calls }
}

describe('writeDcrArtifactNew — failed-write residue (B05)', () => {
  it('leaves a concurrently created output untouched (wx stays authoritative)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'raced.yaml')
    const { fs, calls } = probeFs({
      // The other writer wins the race between our pre-flight and our open.
      open: async (path, flags, mode) => {
        await writeFile(path, 'concurrent bytes\n')
        return await open(path, flags, mode)
      },
    })
    const refused = await writeDcrArtifactNewWithFs(fs, out, 'ours\n')
    expect(refused).toEqual({ ok: false, reason: 'path-exists' })
    expect(readFileSync(out, 'utf8')).toBe('concurrent bytes\n')
    expect(calls.unlink).toBe(0)
    expect(calls.write).toBe(0)
  })

  it('completes short writes and reports the exact byte count', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'short-writes.yaml')
    const text = 'format: assay-dcr\nnote: café\n'
    const { fs, calls } = probeFs({
      write: async (handle, bytes, offset, length) =>
        await handle.write(bytes, offset, Math.min(3, length), null),
    })
    const written = await writeDcrArtifactNewWithFs(fs, out, text)
    expect(written).toEqual({ ok: true, bytes: Buffer.byteLength(text, 'utf8') })
    expect(calls.write).toBeGreaterThan(1)
    expect(readFileSync(out, 'utf8')).toBe(text)
  })

  it('rejects nonpositive write progress and removes its own residue', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    for (const bytesWritten of [0, -1]) {
      const out = join(dir, `zero-${String(bytesWritten)}.yaml`)
      const { fs, calls } = probeFs({ write: async () => ({ bytesWritten }) })
      const failure = await writeDcrArtifactNewWithFs(fs, out, 'format: assay-dcr\n').catch(
        (error: unknown) => error,
      )
      expect(failure).toBeInstanceOf(CliError)
      expect((failure as CliError).exitCode).toBe(2)
      expect((failure as CliError).message).toContain('dcr output could not be written: ')
      expect((failure as CliError).message).toContain(out)
      expect((failure as CliError).message).toContain('the incomplete new artifact was removed')
      expect(calls.close).toBe(1)
      expect(calls.unlink).toBe(1)
      expect(existsSync(out)).toBe(false)
    }
  })

  it('keeps the primary failure when the close fails, and removes the residue', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'close-broken.yaml')
    const { fs, calls } = probeFs({
      close: async (handle) => {
        await handle.close()
        throw new Error('close-failed')
      },
    })
    const failure = await writeDcrArtifactNewWithFs(fs, out, 'format: assay-dcr\n').catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(CliError)
    expect((failure as CliError).message).toContain('dcr output could not be written: ')
    expect((failure as CliError).message).toContain('the incomplete new artifact was removed')
    // No cross-app/raw error text and no double close.
    expect((failure as CliError).message).not.toContain('close-failed')
    expect(calls.close).toBe(1)
    expect(calls.unlink).toBe(1)
    expect(existsSync(out)).toBe(false)
  })

  it('leaves residue and says the artifact may be incomplete when unlinking fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'unlink-failed.yaml')
    const { fs, calls } = probeFs({
      write: async (handle) => {
        await handle.write(Buffer.from('partial'), 0, 7, null)
        throw new Error('disk full')
      },
      unlink: async () => {
        throw new Error('unlink-failed')
      },
    })
    const failure = await writeDcrArtifactNewWithFs(fs, out, 'format: assay-dcr\n').catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(CliError)
    const message = (failure as CliError).message
    expect(message).toContain('dcr output could not be written: ')
    expect(message).toContain('may be incomplete')
    // Honest wording: never "nothing was written".
    expect(message).not.toContain('no DCR artifact exists')
    expect(message).not.toContain('nothing was written')
    expect(message).not.toContain('disk full')
    expect(calls.unlink).toBe(1)
    expect(readFileSync(out, 'utf8')).toBe('partial')
  })

  it('never unlinks a replacement that appeared before the identity check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'replaced.yaml')
    const staging = join(dir, 'staging.yaml')
    writeFileSync(staging, 'replacement bytes\n')
    const { fs, calls } = probeFs({
      write: async () => {
        throw new Error('write-failed')
      },
      lstat: async (path) => {
        await rename(staging, path)
        return await lstat(path)
      },
    })
    const failure = await writeDcrArtifactNewWithFs(fs, out, 'format: assay-dcr\n').catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(CliError)
    expect((failure as CliError).message).toContain('may be incomplete')
    expect(calls.lstat).toBe(1)
    expect(calls.unlink).toBe(0)
    expect(readFileSync(out, 'utf8')).toBe('replacement bytes\n')
  })

  it('leaves residue when the ownership identity cannot be established', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'unverified.yaml')
    const { fs, calls } = probeFs({
      stat: async () => {
        throw new Error('stat-failed')
      },
      write: async () => {
        throw new Error('write-failed')
      },
    })
    const failure = await writeDcrArtifactNewWithFs(fs, out, 'format: assay-dcr\n').catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(CliError)
    expect((failure as CliError).message).toContain('may be incomplete')
    expect(calls.lstat).toBe(0)
    expect(calls.unlink).toBe(0)
    expect(existsSync(out)).toBe(true)
  })

  it('refuses a destination that is not a single-link regular file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'not-file.yaml')
    const stat: DcrWriteStat = { dev: 1, ino: 2, nlink: 2, isFile: () => true }
    const { fs, calls } = probeFs({
      stat: async () => stat,
      write: async () => {
        throw new Error('write-failed')
      },
    })
    const failure = await writeDcrArtifactNewWithFs(fs, out, 'format: assay-dcr\n').catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(CliError)
    expect((failure as CliError).message).toContain('may be incomplete')
    expect(calls.unlink).toBe(0)
    expect(existsSync(out)).toBe(true)
    rmSync(dir, { recursive: true, force: true })
  })

  it('reports the open failure as the unchanged authored category when no file was created', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-unit-'))
    const out = join(dir, 'open-failed.yaml')
    const { fs, calls } = probeFs({
      open: async () => {
        const error = new Error('EACCES: permission denied') as Error & { code?: string }
        error.code = 'EACCES'
        throw error
      },
    })
    const failure = await writeDcrArtifactNewWithFs(fs, out, 'format: assay-dcr\n').catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(CliError)
    expect((failure as CliError).exitCode).toBe(2)
    // Unchanged primary category and text: nothing existed to clean up.
    expect((failure as CliError).message).toBe(`dcr output could not be written: ${out}`)
    expect(calls.close).toBe(0)
    expect(calls.unlink).toBe(0)
  })
})

describe('deriveDcrArtifact — the one construction path over the p3-2 refs', () => {
  it('derives both sides and drift into the artifact', async () => {
    const derived = await deriveDcrArtifact(deriveInput())
    expect(derived.ok).toBe(true)
    if (!derived.ok) return
    const { artifact, base, candidate } = derived
    expect(base.datasetId).toBe('unit_base')
    expect(candidate.datasetId).toBe('unit_candidate')
    // The two CLI flags bind to their own sides (left is the base, right the candidate).
    expect(base.materialization).toEqual({ node: 'left' })
    expect(candidate.materialization).toEqual({ node: 'right' })
    expect(artifact.base).toEqual(base)
    expect(artifact.candidate).toEqual(candidate)
    // The structural drift the fake schemas encode: customer_ref leaves, customers arrives.
    expect(derived.schemaDriftFindings).toBe(2)
  })

  const validateGate = (valid: boolean): PipelineRunNodeResult['gate'] => ({
    class: 'validate',
    input: 'right',
    valid,
    violatedRules: valid ? 0 : 1,
  })
  const gatedRun: PipelineRunResult = {
    status: 'gated',
    gatedAt: 'quality',
    gate: 'validation-failed',
    nextNodeId: null,
    nodes: [
      dataNode('src', 'src', 5, 'source'),
      dataNode('left', 'left', 5, 'view'),
      dataNode('right', 'right', 2, 'view'),
      dataNode('quality', 'right', 2, 'gate', {
        class: 'validate',
        input: 'right',
        valid: false,
        violatedRules: 1,
      }),
    ],
  }
  const mixedRun: PipelineRunResult = {
    status: 'completed',
    nodes: [
      dataNode('left', 'left', 5, 'view'),
      dataNode('right', 'right', 2, 'view'),
      dataNode('q1', 'right', 2, 'gate', validateGate(true)),
      dataNode('q2', 'right', 2, 'gate', validateGate(false)),
    ],
  }
  const passingRun: PipelineRunResult = {
    status: 'completed',
    nodes: [
      dataNode('left', 'left', 5, 'view'),
      dataNode('right', 'right', 2, 'view'),
      dataNode('q1', 'right', 2, 'gate', validateGate(true)),
      dataNode('q2', 'right', 2, 'gate', validateGate(true)),
    ],
  }

  it.each([
    [
      'a gated run carries the executed validate verdicts and their honest roll-up',
      gatedRun,
      {
        validationVerdicts: 1,
        validationValid: false,
        validation: [
          { nodeId: 'quality', input: 'right', valid: false, violatedRules: 1, rowCount: 2 },
        ],
      },
    ],
    [
      'mixed verdicts roll up to false',
      mixedRun,
      {
        validationVerdicts: 2,
        validationValid: false,
        validation: [
          { nodeId: 'q1', input: 'right', valid: true, violatedRules: 0, rowCount: 2 },
          { nodeId: 'q2', input: 'right', valid: false, violatedRules: 1, rowCount: 2 },
        ],
      },
    ],
    [
      'all-passing verdicts roll up to true',
      passingRun,
      {
        validationVerdicts: 2,
        validationValid: true,
        validation: [
          { nodeId: 'q1', input: 'right', valid: true, violatedRules: 0, rowCount: 2 },
          { nodeId: 'q2', input: 'right', valid: true, violatedRules: 0, rowCount: 2 },
        ],
      },
    ],
    [
      'no validate gates says NO VERDICT honestly: no validation, null roll-up',
      COMPLETED_RUN,
      { validationVerdicts: 0, validationValid: null },
    ],
  ] as const)('%s', async (_name, run, expected) => {
    const derived = await deriveDcrArtifact(deriveInput({ run }))
    expect(derived.ok).toBe(true)
    if (!derived.ok) return
    expect({
      validationVerdicts: derived.validationVerdicts,
      validationValid: derived.validationValid,
      ...(derived.artifact.validation === undefined
        ? {}
        : { validation: derived.artifact.validation }),
    }).toEqual(expected)
  })

  it('refuses a canceled run as run-state (never derives from a canceled partial)', async () => {
    const canceled: PipelineRunResult = {
      status: 'canceled',
      nextNodeId: 'right',
      nodes: [dataNode('src', 'src', 5, 'source'), dataNode('left', 'left', 5, 'view')],
    }
    const derived = await deriveDcrArtifact(deriveInput({ run: canceled }))
    expect(derived).toMatchObject({ ok: false, kind: 'run-state', reason: 'run-canceled' })
  })
})

describe('deriveDcrArtifact — the D19-OQ-5 export-time liveness pin', () => {
  it('refuses loudly when a materialization reference dangles after derivation', async () => {
    // Calls 1–2 (the p3-2 derivations) succeed; from call 3 on (the explicit
    // export-time verification) the relation is gone. Removing the explicit
    // verification would let this derivation succeed — the pin fails.
    let calls = 0
    const schemaOf = async (relation: string) => {
      calls += 1
      if (calls >= 3) throw new Error('the relation was dropped')
      return unitSchemaOf(relation)
    }
    const derived = await deriveDcrArtifact(deriveInput({ schemaOf }))
    expect(derived).toEqual({
      ok: false,
      kind: 'run-state',
      reason: 'dangling-materialization',
      nodeId: 'left',
    })
  })

  it('refuses when a materialized relation introspects to an empty schema', async () => {
    const schemaOf = async (relation: string) =>
      relation === 'right' ? [] : unitSchemaOf(relation)
    const derived = await deriveDcrArtifact(deriveInput({ schemaOf }))
    expect(derived).toMatchObject({
      ok: false,
      kind: 'run-state',
      reason: 'dangling-materialization',
      nodeId: 'right',
    })
  })
})

describe('deriveDcrArtifact — reference refusals map to the CLI exit classes', () => {
  it('an unknown node is usage-class, naming the flag', async () => {
    const derived = await deriveDcrArtifact(deriveInput({ baseNodeId: 'ghost' }))
    expect(derived).toMatchObject({ ok: false, kind: 'usage' })
    if (derived.ok || derived.kind !== 'usage') return
    expect(derived.message).toContain('--base-node')
    expect(derived.message).toContain('ghost')
  })

  it('a source node is usage-class (sources are not dataset versions)', async () => {
    const derived = await deriveDcrArtifact(deriveInput({ baseNodeId: 'src' }))
    expect(derived).toMatchObject({ ok: false, kind: 'usage' })
    if (derived.ok || derived.kind !== 'usage') return
    expect(derived.message).toContain('not dataset versions')
  })

  it('a node the run never reached is usage-class (name a node the run executed)', async () => {
    const gatedRun: PipelineRunResult = {
      status: 'gated',
      gatedAt: 'quality',
      gate: 'validation-failed',
      nextNodeId: 'right',
      nodes: [
        dataNode('src', 'src', 5, 'source'),
        dataNode('left', 'left', 5, 'view'),
        dataNode('quality', 'left', 5, 'gate', {
          class: 'validate',
          input: 'left',
          valid: false,
          violatedRules: 1,
        }),
      ],
    }
    const derived = await deriveDcrArtifact(
      deriveInput({ run: gatedRun, candidateNodeId: 'right' }),
    )
    expect(derived).toMatchObject({ ok: false, kind: 'usage' })
    if (derived.ok || derived.kind !== 'usage') return
    expect(derived.message).toContain('did not execute in this run')
  })

  it('publish-mode materialization is refused at the DCR boundary (ADR 0033/0035)', async () => {
    const publishPlan: PipelineV1 = {
      version: 1,
      pipeline: 'publish_plan',
      nodes: [
        { id: 'src', type: 'source', source: { kind: 'file', path: 's.csv' } },
        {
          id: 'out',
          type: 'transform',
          inputs: ['src'],
          materialization: 'publish',
          operation: { operation: 'rename', args: { columns: { a: 'b' } } },
        },
      ],
    }
    const run: PipelineRunResult = {
      status: 'completed',
      nodes: [dataNode('src', 'src', 5, 'source')],
    }
    // The plan names 'out' (publish-mode) for the base: the declared-mode
    // guard fires before any run-state question. (The run above is
    // hand-built; the runner could never produce it — the guard is exactly
    // what keeps that impossible.)
    const derived = await deriveDcrArtifact(
      deriveInput({ plan: publishPlan, run, baseNodeId: 'out', candidateNodeId: 'src' }),
    )
    expect(derived).toMatchObject({ ok: false, kind: 'usage' })
    if (derived.ok || derived.kind !== 'usage') return
    expect(derived.message).toContain('publish')
  })

  it('a NUL-bearing dataset id is refused before any build (CLI usage-class, value-free)', async () => {
    // datasetId is user data (the reserved namespace applies to node ids),
    // so the reachable id refusal is the p3-2 identity check — it fires
    // before the builder ever runs and maps to the CLI usage class.
    const derived = await deriveDcrArtifact(deriveInput({ baseDatasetId: 'unit\u0000base' }))
    expect(derived).toMatchObject({ ok: false, kind: 'usage' })
    if (derived.ok || derived.kind !== 'usage') return
    expect(derived.message).toContain("the base reference for node 'left' was refused")
    expect(derived.message).toContain('(candidate-identity-invalid)')
    expect(derived.message).not.toContain('unit_base')
  })
})

describe('export report renderers — byte contracts', () => {
  const written: Parameters<typeof renderHumanDcrExportReport>[0] = {
    pipeline: 'unit_plan',
    runStatus: 'gated',
    gatedAt: 'quality',
    gate: 'validation-failed',
    refusal: null,
    base: { datasetId: 'unit_base', versionId: 'unit_base@abcd', node: 'left' },
    candidate: { datasetId: 'unit_candidate', versionId: 'unit_candidate@abcd', node: 'right' },
    schemaDriftFindings: 2,
    validationVerdicts: 1,
    validationValid: false,
    artifact: { file: 'artifact.yaml', bytes: 1234 },
  }

  it('renders the gated-written human report byte-exactly', () => {
    expect(renderHumanDcrExportReport(written, plainStyle)).toBe(
      [
        'pipeline: unit_plan',
        'run: gated — stopped at validation-failed gate "quality"',
        'base: unit_base (unit_base@abcd) — node "left"',
        'candidate: unit_candidate (unit_candidate@abcd) — node "right"',
        'schema drift: 2 findings carried',
        'validation: 1 verdict carried — invalid',
        'artifact: artifact.yaml — 1234 bytes — new file (never overwritten)',
        'verdict: GATED — the artifact is written; the run stopped at the gate, and the artifact carries exactly the evidence the run executed',
        '',
      ].join('\n'),
    )
  })

  type ExportReport = Parameters<typeof renderHumanDcrExportReport>[0]
  const refusalShape = {
    base: null,
    candidate: null,
    schemaDriftFindings: null,
    validationVerdicts: null,
    validationValid: null,
    artifact: null,
  } as const

  it.each<[string, Partial<ExportReport>, readonly string[]]>([
    [
      'says none-carried when no validate verdicts existed (never fabricates)',
      { validationVerdicts: 0, validationValid: null },
      ['validation: none carried — the run executed no validate gates'],
    ],
    [
      'renders the dangling-materialization refusal (nothing written)',
      {
        ...refusalShape,
        runStatus: 'gated',
        refusal: { reason: 'dangling-materialization', nodeId: 'left' },
      },
      [
        'verdict: REFUSED — the materialization reference for node "left" no longer resolves in the run session; nothing was written (dangling-materialization)',
      ],
    ],
    [
      'renders the canceled run lines honestly',
      {
        ...refusalShape,
        runStatus: 'canceled',
        gatedAt: null,
        gate: null,
        refusal: { reason: 'run-canceled', nodeId: null },
      },
      [
        'run: canceled — abandoned before completion',
        'verdict: REFUSED — the run was canceled; nothing was written',
      ],
    ],
    [
      'renders the failed run lines honestly',
      {
        ...refusalShape,
        runStatus: 'failed',
        gatedAt: null,
        gate: null,
        refusal: { reason: 'run-failed', nodeId: 'broken' },
      },
      [
        'run: failed — a node could not be materialized',
        'verdict: REFUSED — the run failed; nothing was written',
      ],
    ],
    [
      'renders the refused run lines honestly',
      {
        ...refusalShape,
        runStatus: 'refused',
        gatedAt: null,
        gate: null,
        refusal: { reason: 'run-refused', nodeId: null },
      },
      [
        'run: refused — nothing was executed',
        'verdict: REFUSED — the run was refused before execution; nothing was written',
      ],
    ],
  ])('%s', (_name, overrides, expectedLines) => {
    const text = renderHumanDcrExportReport({ ...written, ...overrides }, plainStyle)
    for (const line of expectedLines) expect(text).toContain(line)
  })

  it('sanitizes hostile node ids in the refusal line (no raw control bytes)', () => {
    const text = renderHumanDcrExportReport(
      {
        ...written,
        refusal: { reason: 'dangling-materialization', nodeId: 'x\u001b[31my' },
        base: null,
        candidate: null,
        schemaDriftFindings: null,
        validationVerdicts: null,
        validationValid: null,
        artifact: null,
      },
      plainStyle,
    )
    // The escape is inert text (\u001b[…), never a raw control byte.
    expect(text).toContain('x\\u001b[31my')
    for (const char of text) {
      expect(char.codePointAt(0)).not.toBe(0x1b)
    }
  })

  it('renders the JSON refusal branch with the typed reason', () => {
    const json = renderJsonDcrExportReport({
      ...written,
      refusal: { reason: 'dangling-materialization', nodeId: 'left' },
      base: null,
      candidate: null,
      schemaDriftFindings: null,
      validationVerdicts: null,
      validationValid: null,
      artifact: null,
    })
    const parsed = JSON.parse(json) as {
      refusal: { reason: string; nodeId: string | null }
      artifact: unknown
    }
    expect(parsed.refusal).toEqual({ reason: 'dangling-materialization', nodeId: 'left' })
    expect(parsed.artifact).toBe(null)
  })

  it('renders the JSON envelope with the fixed key order and stamp', () => {
    const json = renderJsonDcrExportReport(written)
    const parsed = JSON.parse(json) as Record<string, unknown>
    expect(parsed['report']).toBe('assay-dcr-export')
    expect(parsed['reportVersion']).toBe(REPORT_VERSION)
    expect(Object.keys(parsed)).toEqual([
      'report',
      'reportVersion',
      'pipeline',
      'runStatus',
      'gatedAt',
      'gate',
      'refusal',
      'base',
      'candidate',
      'schemaDriftFindings',
      'validationVerdicts',
      'validationValid',
      'artifact',
    ])
    expect(json.endsWith('\n')).toBe(true)
    expect(json).not.toMatch(/\/tmp\//) // paths stay out of stdout (basename only)
  })

  it('keeps dataset values out of every message (ADR 0025)', async () => {
    const derived = await deriveDcrArtifact(
      deriveInput({ baseNodeId: 'src', candidateNodeId: 'right' }),
    )
    // The plan's source path is authored content that must never leak.
    expect(derived.ok).toBe(false)
    if (derived.ok || derived.kind !== 'usage') throw new Error('expected a usage refusal')
    expect(derived.message.length).toBeGreaterThan(0)
    expect(derived.message).not.toContain('secret-dataset.csv')
  })
})

describe('runDcrCommand — the pre-engine arms (no connection is ever opened)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'assay-dcr-cmd-'))
  /** A capturing context: stdout/stderr recorded, progress silent. */
  function capture(): { readonly context: CommandContext; readonly stdout: () => string } {
    const chunks: string[] = []
    return {
      context: {
        out: (text) => {
          chunks.push(text)
        },
        style: plainStyle,
        progress: { enabled: false, step: () => {}, done: () => {} },
      },
      stdout: () => chunks.join(''),
    }
  }

  function options(pipelinePath: string, overrides?: Partial<DcrOptions>): DcrOptions {
    return {
      pipelinePath,
      outPath: join(tmpdir(), `assay-dcr-cmd-${String(process.pid)}.yaml`),
      baseNodeId: 'left',
      baseDatasetId: 'b',
      candidateNodeId: 'right',
      candidateDatasetId: 'c',
      format: 'human',
      keys: [],
      ...overrides,
    }
  }

  it('refuses an existing --out before anything runs (ADR 0012 pre-flight)', async () => {
    const existing = join(dir, 'already-there.yaml')
    writeFileSync(existing, 'do not touch\n')
    const pipeline = join(dir, 'cmd-valid.yaml')
    writeFileSync(
      pipeline,
      [
        'version: 1',
        'pipeline: cmd_valid',
        'nodes:',
        '  a:',
        '    type: source',
        '    source:',
        '      kind: file',
        '      path: ./no-such-dataset.csv',
        '  b:',
        '    type: transform',
        '    inputs: [a]',
        '    operation:',
        '      rename:',
        '        columns:',
        '          customer_id: customer_ref',
      ].join('\n'),
    )
    const { context } = capture()
    await expect(runDcrCommand(options(pipeline, { outPath: existing }), context)).rejects.toThrow(
      'never overwritten',
    )
    expect(readFileSync(existing, 'utf8')).toBe('do not touch\n')
  })

  it('refuses an unreadable pipeline file', async () => {
    const { context } = capture()
    await expect(
      runDcrCommand(options(join(dir, 'no-such-pipeline.yaml')), context),
    ).rejects.toThrow('pipeline file not readable')
  })

  it('reports a malformed IR with located errors (exit 2)', async () => {
    const malformed = join(dir, 'cmd-malformed.yaml')
    writeFileSync(malformed, 'version: 1\npipeline: broken\nnodes: [ unclosed\n')
    const { context } = capture()
    await expect(runDcrCommand(options(malformed), context)).rejects.toThrow(
      'pipeline could not be parsed',
    )
  })

  it('renders the validate report for a structurally broken DAG (exit 1, nothing executed)', async () => {
    const dagBroken = join(dir, 'cmd-dag-broken.yaml')
    writeFileSync(
      dagBroken,
      [
        'version: 1',
        'pipeline: cmd_dag_broken',
        'nodes:',
        '  a:',
        '    type: sql',
        '    inputs: [ghost]',
        '    sql: SELECT 1',
      ].join('\n'),
    )
    const { context, stdout } = capture()
    const exit = await runDcrCommand(options(dagBroken), context)
    expect(exit).toBe(1)
    expect(stdout()).toContain('INVALID')
  })

  it('refuses unresolvable validate-node contracts before any execution (exit 2)', async () => {
    const missingContract = join(dir, 'cmd-missing-contract.yaml')
    writeFileSync(
      missingContract,
      [
        'version: 1',
        'pipeline: cmd_missing_contract',
        'nodes:',
        '  a:',
        '    type: source',
        '    source:',
        '      kind: file',
        '      path: ./no-such-dataset.csv',
        '  q:',
        '    type: validate',
        '    input: a',
        '    contract: contracts/missing.yaml',
      ].join('\n'),
    )
    const { context } = capture()
    await expect(runDcrCommand(options(missingContract), context)).rejects.toThrow(
      'dcr gates could not be resolved',
    )
  })

  it('refuses an unbound diff key before any execution (C2, exit 2)', async () => {
    const diffNoKeys = join(dir, 'cmd-diff-no-keys.yaml')
    writeFileSync(
      diffNoKeys,
      [
        'version: 1',
        'pipeline: cmd_diff_no_keys',
        'nodes:',
        '  a:',
        '    type: source',
        '    source:',
        '      kind: file',
        '      path: ./no-such-dataset.csv',
        '  cmp:',
        '    type: diff',
        '    input: a',
        '    against: a',
      ].join('\n'),
    )
    const { context } = capture()
    // The source also does not resolve — both refusals are collected; the
    // gate-binding refusal fires before sources are resolved.
    const failure = await runDcrCommand(options(diffNoKeys), context).catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(CliError)
    expect((failure as CliError).exitCode).toBe(2)
    expect((failure as CliError).message).toContain(
      'dcr gates could not be resolved (nothing was executed):',
    )
    expect((failure as CliError).message).toContain(
      'cmp: a diff node requires an explicit key set (--key <column>); keys are never inferred',
    )
  })
})
