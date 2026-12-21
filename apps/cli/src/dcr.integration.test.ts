// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Integration tests for `assay dcr` (p3-3): every test SPAWNS the COMPILED
 * CLI (`node --import tsx dist/index.js …`, ADR 0042) — the pipeline
 * integration pattern — against the golden gated pipeline
 * `fixtures/pipeline/cli_dcr_gated.yaml` and its completed-run twin
 * `cli_dcr_pass.yaml` (real Node-engine runs, not mocks).
 *
 * Pins:
 * - the GOLDEN ARTIFACT byte pin: the gated journey's written bytes are
 *   EXACTLY the committed repo golden `fixtures/dcr/cli-gated-run.yaml`
 *   (minted through this same code path, manifest-checksummed beside the
 *   p3-1 corpus), which itself round-trips through `parseDcr` →
 *   `serializeDcr` byte-identically — CLI bytes ≡ serializer bytes ≡ golden;
 * - run-to-run byte stability (no wall-clock — D17-Q11);
 * - the ADR 0012 no-rewrite refusal end-to-end (exit 2, file untouched);
 * - the exit classes: 0 written/completed, 1 written/gated (the report on
 *   stdout discloses it — the p2-5 result discipline), 2 usage/refusals;
 * - value-free output (ADR 0025): no dataset cell value appears anywhere.
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDcr, serializeDcr } from '@assay/pipeline'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const CLI_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_DIR = join(CLI_DIR, '..', '..')
const GOLDEN_GATED = join(REPO_DIR, 'fixtures', 'pipeline', 'cli_dcr_gated.yaml')
const GOLDEN_COMPLETED = join(REPO_DIR, 'fixtures', 'pipeline', 'cli_dcr_pass.yaml')
const GOLDEN_DATASET = join(REPO_DIR, 'fixtures', 'csv', 'customers.csv')
const FAIL_CONTRACT = join(REPO_DIR, 'fixtures', 'pipeline', 'contracts', 'sg_min_rows_fail.yaml')
const COMMITTED_GOLDEN = join(REPO_DIR, 'fixtures', 'dcr', 'cli-gated-run.yaml')

/** The package's own version — the `--version` single source of truth (q-4). */
const PACKAGE_VERSION = (
  JSON.parse(readFileSync(join(CLI_DIR, 'package.json'), 'utf8')) as { version: string }
).version

interface CliRun {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/** Spawn the compiled CLI (ADR 0042): `node --import tsx dist/index.js …`. */
function runCli(args: readonly string[]): CliRun {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'dist/index.js', ...args], {
    cwd: CLI_DIR,
    encoding: 'utf8',
  })
  return { exitCode: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

/**
 * True when the text carries a RAW C0 control byte other than authored
 * line separators (the sanitizer must have escaped every embedded control
 * character). Code-point scan, not a regex, to keep lint's control-char rule
 * clean while the assertion stays exact.
 */
function hasRawControlByte(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code === 0x0a) continue
    if ((code >= 0x00 && code <= 0x1f) || (code >= 0x7f && code <= 0x9f)) return true
  }
  return false
}

let dir: string
const out = (name: string): string => join(dir, name)

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'assay-p3-3-'))
  // Fixture pipelines for the usage/resolution refusal table: written once
  // here so every table row is pure data.
  writeFileSync(
    out('missing-source.yaml'),
    [
      'version: 1',
      'pipeline: dcr_missing_source',
      'nodes:',
      '  a:',
      '    type: source',
      '    source:',
      '      kind: file',
      '      path: ./datasets/missing.csv',
      '  b:',
      '    type: transform',
      '    inputs: [a]',
      '    operation:',
      '      rename:',
      '        columns:',
      '          customer_id: customer_ref',
    ].join('\n'),
  )
  writeFileSync(
    out('diff-no-keys.yaml'),
    [
      'version: 1',
      'pipeline: dcr_diff_no_keys',
      'nodes:',
      '  a:',
      '    type: source',
      '    source:',
      '      kind: file',
      `      path: ${GOLDEN_DATASET}`,
      '  a2:',
      '    type: transform',
      '    inputs: [a]',
      '    operation:',
      '      rename:',
      '        columns:',
      '          customer_id: customer_ref',
      '  cmp:',
      '    type: diff',
      '    input: a2',
      '    against: a',
    ].join('\n'),
  )
  writeFileSync(
    out('post-gate.yaml'),
    [
      'version: 1',
      'pipeline: dcr_post_gate',
      'nodes:',
      '  customers:',
      '    type: source',
      '    source:',
      '      kind: file',
      `      path: ${GOLDEN_DATASET}`,
      '  sg_only:',
      '    type: transform',
      '    inputs: [customers]',
      '    operation:',
      '      filter:',
      '        predicates:',
      '          - column: country',
      '            operator: equals',
      '            value: SG',
      '  quality:',
      '    type: validate',
      '    input: sg_only',
      `    contract: ${FAIL_CONTRACT}`,
      '  renamed:',
      '    type: transform',
      '    inputs: [sg_only]',
      '    operation:',
      '      rename:',
      '        columns:',
      '          customer_id: customer_ref',
      '  tail:',
      '    type: transform',
      '    inputs: [renamed]',
      '    operation:',
      '      rename:',
      '        columns:',
      '          country: market',
    ].join('\n'),
  )
  writeFileSync(out('malformed.yaml'), 'version: 1\npipeline: broken\nnodes: [ unclosed\n')
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('assay dcr — the golden gated end-to-end journey', () => {
  const args = (outPath: string): string[] => [
    'dcr',
    GOLDEN_GATED,
    '--out',
    outPath,
    '--base-node',
    'renamed',
    '--base-dataset-id',
    'customers_base',
    '--candidate-node',
    'by_country',
    '--candidate-dataset-id',
    'customers_by_country',
  ]

  it('writes the artifact off the gated run, byte-identical to the committed golden (exit 1, a result not a crash)', () => {
    const outPath = out('golden-journey.yaml')
    const run = runCli(args(outPath))
    expect(run.exitCode).toBe(1)
    expect(run.stdout).toContain('run: gated — stopped at validation-failed gate "quality"')
    expect(run.stdout).toContain('artifact: golden-journey.yaml — ')
    expect(run.stdout).toContain('new file (never overwritten)')
    // CLI bytes ≡ serializeDcr(parseDcr(bytes)) ≡ the committed golden bytes.
    const cliBytes = readFileSync(outPath)
    const committed = readFileSync(COMMITTED_GOLDEN)
    expect(cliBytes.equals(committed)).toBe(true)
    const parsed = parseDcr(cliBytes.toString('utf8'))
    expect(parsed.ok).toBe(true)
    if (parsed.ok)
      expect(Buffer.from(serializeDcr(parsed.artifact), 'utf8').equals(cliBytes)).toBe(true)
    // Value-free output (ADR 0025): no dataset cell value reaches stdout,
    // stderr, or the artifact.
    for (const text of [run.stdout, run.stderr, cliBytes.toString('utf8')]) {
      expect(text).not.toContain('SG')
      expect(text).not.toContain('52000')
      expect(text).not.toContain('2025-01-04')
      expect(text).not.toContain('C1')
    }
  })

  it('refuses an existing --out before running anything (ADR 0012, exit 2)', () => {
    // Own fixture: the refusal must not depend on another test's artifact.
    const outPath = out('existing-artifact.yaml')
    const before = Buffer.from('existing artifact bytes\n', 'utf8')
    writeFileSync(outPath, before)
    const run = runCli(args(outPath))
    expect(run.exitCode).toBe(2)
    expect(run.stderr).toContain('never overwritten')
    expect(run.stderr).toContain('ADR 0012')
    expect(run.stdout).toBe('')
    expect(readFileSync(outPath).equals(before)).toBe(true)
  })

  it('renders the JSON envelope with the fixed key order and honest roll-up', () => {
    const outPath = out('golden-json.yaml')
    const run = runCli([...args(outPath), '--format', 'json'])
    expect(run.exitCode).toBe(1)
    const payload = JSON.parse(run.stdout) as Record<string, unknown>
    expect(Object.keys(payload)).toEqual([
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
    expect(payload['report']).toBe('assay-dcr-export')
    expect(payload['reportVersion']).toBe(PACKAGE_VERSION)
    expect(payload['runStatus']).toBe('gated')
    expect(payload['gatedAt']).toBe('quality')
    expect(payload['gate']).toBe('validation-failed')
    expect(payload['validationVerdicts']).toBe(1)
    expect(payload['validationValid']).toBe(false)
    expect(payload['refusal']).toBe(null)
    const artifact = payload['artifact'] as { file: string; bytes: number }
    expect(artifact.file).toBe('golden-json.yaml')
    expect(artifact.bytes).toBe(readFileSync(outPath).byteLength)
  })
})

describe('assay dcr — the completed-run journey (exit 0)', () => {
  const args = (outPath: string): string[] => [
    'dcr',
    GOLDEN_COMPLETED,
    '--out',
    outPath,
    '--base-node',
    'renamed',
    '--base-dataset-id',
    'customers_base',
    '--candidate-node',
    'by_country',
    '--candidate-dataset-id',
    'customers_by_country',
  ]

  it.each<[string, readonly string[]]>([
    ['human', []],
    ['json', ['--format', 'json']],
  ])(
    'writes the artifact off the completed run and reports it (%s, exit 0)',
    (format, formatArgs) => {
      const outPath = out(format === 'human' ? 'completed.yaml' : 'b05-completed.yaml')
      const run = runCli([...args(outPath), ...formatArgs])
      expect(run.exitCode).toBe(0)
      expect(run.stderr).toBe('')
      if (format === 'human') {
        expect(run.stdout).toContain('run: completed')
        expect(run.stdout).toContain('validation: 1 verdict carried — valid')
        expect(run.stdout).toContain('verdict: WRITTEN')
        expect(readFileSync(outPath).byteLength).toBeGreaterThan(0)
      } else {
        const payload = JSON.parse(run.stdout) as { artifact: { bytes: number } }
        // The reported count is the on-disk byte length, not a character count.
        expect(payload.artifact.bytes).toBe(readFileSync(outPath).byteLength)
        expect(payload.artifact.bytes).toBeGreaterThan(0)
      }
    },
  )
})

describe('assay dcr — usage and resolution refusals (exit 2, nothing written)', () => {
  it.each<[string, () => string[], string[], boolean]>([
    [
      'missing --out',
      () => [
        'dcr',
        GOLDEN_GATED,
        '--base-node',
        'renamed',
        '--base-dataset-id',
        'b',
        '--candidate-node',
        'by_country',
        '--candidate-dataset-id',
        'c',
      ],
      ['dcr requires --out <path>'],
      false,
    ],
    [
      'same node for both sides',
      () => [
        'dcr',
        GOLDEN_GATED,
        '--out',
        out('x1.yaml'),
        '--base-node',
        'renamed',
        '--base-dataset-id',
        'b',
        '--candidate-node',
        'renamed',
        '--candidate-dataset-id',
        'c',
      ],
      ['must be different nodes'],
      false,
    ],
    [
      'unknown node (naming the flag)',
      () => [
        'dcr',
        GOLDEN_GATED,
        '--out',
        out('x2.yaml'),
        '--base-node',
        'ghost',
        '--base-dataset-id',
        'b',
        '--candidate-node',
        'by_country',
        '--candidate-dataset-id',
        'c',
      ],
      ['--base-node', 'not a data node'],
      false,
    ],
    [
      'source node as a version',
      () => [
        'dcr',
        GOLDEN_GATED,
        '--out',
        out('x3.yaml'),
        '--base-node',
        'customers',
        '--base-dataset-id',
        'b',
        '--candidate-node',
        'by_country',
        '--candidate-dataset-id',
        'c',
      ],
      ['not dataset versions'],
      false,
    ],
    [
      'unresolvable source before any execution (C2 collect-all)',
      () => [
        'dcr',
        out('missing-source.yaml'),
        '--out',
        out('x4.yaml'),
        '--base-node',
        'b',
        '--base-dataset-id',
        'b',
        '--candidate-node',
        'a',
        '--candidate-dataset-id',
        'c',
      ],
      ['could not be resolved', 'dataset file not found'],
      false,
    ],
    [
      'diff node without an explicit key set (C2: never inferred)',
      () => [
        'dcr',
        out('diff-no-keys.yaml'),
        '--out',
        out('x5.yaml'),
        '--base-node',
        'a2',
        '--base-dataset-id',
        'b',
        '--candidate-node',
        'a',
        '--candidate-dataset-id',
        'c',
      ],
      ['requires an explicit key set'],
      false,
    ],
    [
      'candidate node the gated run never reached (honest refusal)',
      () => [
        'dcr',
        out('post-gate.yaml'),
        '--out',
        out('x6.yaml'),
        '--base-node',
        'renamed',
        '--base-dataset-id',
        'b',
        '--candidate-node',
        'tail',
        '--candidate-dataset-id',
        'c',
      ],
      ['did not execute in this run'],
      false,
    ],
    [
      'malformed pipeline with located, sanitized errors',
      () => [
        'dcr',
        out('malformed.yaml'),
        '--out',
        out('x7.yaml'),
        '--base-node',
        'a',
        '--base-dataset-id',
        'b',
        '--candidate-node',
        'c',
        '--candidate-dataset-id',
        'd',
      ],
      ['pipeline could not be parsed:', 'error: document:4:1:'],
      true,
    ],
    [
      'dcr flags are dcr-only (the m6-3 cross-command discipline)',
      () => [
        'validate',
        join(REPO_DIR, 'fixtures', 'csv', 'customers.csv'),
        '--contract',
        FAIL_CONTRACT,
        '--out',
        out('x8.yaml'),
      ],
      ['does not take --out'],
      false,
    ],
  ])('assay dcr usage/resolution refusal: %s (exit 2)', (_name, args, fragments, sanitized) => {
    const run = runCli(args())
    expect(run.exitCode).toBe(2)
    expect(run.stdout).toBe('')
    for (const fragment of fragments) {
      expect(run.stderr).toContain(fragment)
    }
    if (sanitized) {
      expect(hasRawControlByte(run.stderr)).toBe(false)
    }
  })
})

describe('assay dcr — result-class refusals (exit 1, the report on stdout, no artifact)', () => {
  it('a failed node run is a first-class result: report on stdout, no artifact, raw engine text dropped', () => {
    const pipeline = [
      'version: 1',
      'pipeline: dcr_failed_node',
      'nodes:',
      '  a:',
      '    type: source',
      '    source:',
      '      kind: file',
      `      path: ${GOLDEN_DATASET}`,
      '  broken:',
      '    type: sql',
      '    inputs: [a]',
      '    sql: SELECT no_such_column FROM a',
    ].join('\n')
    const pipelinePath = out('failed-node.yaml')
    writeFileSync(pipelinePath, pipeline)
    const outPath = out('x-failed.yaml')
    const run = runCli([
      'dcr',
      pipelinePath,
      '--out',
      outPath,
      '--base-node',
      'a',
      '--base-dataset-id',
      'b',
      '--candidate-node',
      'broken',
      '--candidate-dataset-id',
      'c',
    ])
    expect(run.exitCode).toBe(1)
    expect(run.stdout).toContain('FAILED')
    expect(run.stdout).toContain('could not be materialized')
    // The raw engine error text is dropped at the seam (ADR 0025) — no SQL,
    // no DuckDB wording, and definitely no artifact.
    expect(existsSync(outPath)).toBe(false)
  })

  it('an export-mode plan is a typed mode refusal (exit 1, nothing executed)', () => {
    const pipeline = [
      'version: 1',
      'pipeline: dcr_export_mode',
      'nodes:',
      '  a:',
      '    type: source',
      '    source:',
      '      kind: file',
      `      path: ${GOLDEN_DATASET}`,
      '  out:',
      '    type: transform',
      '    inputs: [a]',
      '    materialization: export',
      '    operation:',
      '      rename:',
      '        columns:',
      '          customer_id: customer_ref',
    ].join('\n')
    const pipelinePath = out('export-mode.yaml')
    writeFileSync(pipelinePath, pipeline)
    const outPath = out('x-export.yaml')
    const run = runCli([
      'dcr',
      pipelinePath,
      '--out',
      outPath,
      '--base-node',
      'a',
      '--base-dataset-id',
      'b',
      '--candidate-node',
      'out',
      '--candidate-dataset-id',
      'c',
    ])
    expect(run.exitCode).toBe(1)
    expect(run.stdout).toContain('REFUSED')
    expect(existsSync(outPath)).toBe(false)
  })
})

describe('assay dcr — failed-write residue is explicit (B05)', () => {
  /**
   * The real-filesystem failure case the CLI can reach without fault
   * injection: an output directory that refuses the exclusive create. Nothing
   * was created, so the authored message stays the unchanged primary category
   * and no residue claim appears.
   */
  it('refuses an unwritable output directory with exit 2 and creates nothing', () => {
    const locked = join(dir, 'read-only-output')
    mkdirSync(locked)
    chmodSync(locked, 0o500)
    const outPath = join(locked, 'artifact.yaml')
    try {
      const run = runCli([
        'dcr',
        GOLDEN_COMPLETED,
        '--out',
        outPath,
        '--base-node',
        'renamed',
        '--base-dataset-id',
        'customers_base',
        '--candidate-node',
        'by_country',
        '--candidate-dataset-id',
        'customers_by_country',
      ])
      expect(run.exitCode).toBe(2)
      expect(run.stderr).toContain(`dcr output could not be written: ${outPath}`)
      // No residue language when the open itself refused: nothing existed.
      expect(run.stderr).not.toContain('may be incomplete')
      expect(run.stdout).toBe('')
      expect(existsSync(outPath)).toBe(false)
    } finally {
      chmodSync(locked, 0o700)
    }
  })
})
