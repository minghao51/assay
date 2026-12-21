// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Integration tests for `assay profile` (ar-5; AR-C4): every test SPAWNS the
 * COMPILED CLI (`node --import tsx dist/index.js …`, ADR 0042) against temp
 * files built at runtime and never committed. The human report pins its exact
 * structure (with a float tolerance on the numeric stats); the JSON report
 * pins the envelope shape and fixed key order with the same float tolerance,
 * and its canonical pretty-print bytes. The `tsx` loader is a test-harness
 * concession (workspace packages still export `src/*.ts`); the CLI's own
 * entry is the compiled artifact.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'

const CLI_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The package's own version — the `reportVersion` single source of truth (q-4). */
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

const SMALL_CSV = 'id,region\n1,DE\n2,XX\n3,DE\n4,\n'

let files: { readonly small: string }

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), 'assay-profile-'))
  files = {
    small: join(dir, 'profile-sm.csv'),
  }
  writeFileSync(files.small, SMALL_CSV)
})

describe('profile — pinned happy paths', () => {
  it('human report: the 4-row dataset renders the pinned report (exit 0)', () => {
    const run = runCli(['profile', files.small])
    expect(run.exitCode).toBe(0)
    expect(run.stderr).toBe('')
    const lines = run.stdout.split('\n')
    expect(lines.slice(0, 4)).toEqual([
      'dataset: profile-sm.csv (csv) — base view only (the raw file; no edits)',
      'rows: 4',
      'columns: 2',
      'column id (BIGINT) — numeric — nulls 0, distinct 4',
    ])
    // The numeric stats line is pinned structurally, with a float tolerance
    // for stddev/p95/p99 so last-digit rounding noise is tolerated while a
    // genuine value regression still fails.
    const numericLine = lines[4] ?? ''
    const stats = numericLine.match(
      /^ {2}min ([^,]+), max ([^,]+), mean ([^,]+), stddev ([^,]+), p50 ([^,]+), p90 ([^,]+), p95 ([^,]+), p99 ([^,]+)$/,
    )
    expect(stats, numericLine).not.toBeNull()
    if (stats !== null) {
      expect(Number(stats[1])).toBe(1)
      expect(Number(stats[2])).toBe(4)
      expect(Number(stats[3])).toBeCloseTo(2.5, 9)
      expect(Number(stats[4])).toBeCloseTo(1.2909944487358056, 9)
      expect(Number(stats[5])).toBeCloseTo(2.5, 9)
      expect(Number(stats[6])).toBeCloseTo(3.7, 9)
      expect(Number(stats[7])).toBeCloseTo(3.8499999999999996, 9)
      expect(Number(stats[8])).toBeCloseTo(3.9699999999999998, 9)
    }
    expect(lines.slice(5)).toEqual([
      'column region (VARCHAR) — categorical — nulls 1, distinct 2',
      '  top 2 of 2 distinct non-null values:',
      '    2 × DE',
      '    1 × XX',
      '',
    ])
  })

  it('json report: the pinned envelope shape and fixed key order', () => {
    const run = runCli(['profile', files.small, '--format', 'json'])
    expect(run.exitCode).toBe(0)
    expect(run.stderr).toBe('')
    type NumericStats = {
      min: number
      max: number
      mean: number
      stddev: number
      quantiles: { p50: number; p90: number; p95: number; p99: number }
    }
    type CategoricalStats = { topK: { value: string; count: number }[] }
    type Column = {
      name: string
      type: string
      kind: string
      nullCount: number
      distinctCount: number
      numeric: NumericStats | null
      categorical: CategoricalStats | null
    }
    type ProfilePayload = {
      report: string
      reportVersion: string
      baseViewOnly: boolean
      dataset: { name: string; format: string }
      rows: number
      topK: number
      columns: Column[]
    }
    const payload = JSON.parse(run.stdout) as ProfilePayload
    // The envelope shape and key order are pinned; the raw bytes are the
    // canonical pretty-print of that payload (key order + formatting fixed).
    expect(run.stdout).toBe(`${JSON.stringify(payload, null, 2)}\n`)
    expect(Object.keys(payload)).toEqual([
      'report',
      'reportVersion',
      'baseViewOnly',
      'dataset',
      'rows',
      'topK',
      'columns',
    ])
    expect(payload.report).toBe('assay-profile-report')
    expect(payload.reportVersion).toBe(PACKAGE_VERSION)
    expect(payload.baseViewOnly).toBe(true)
    expect(Object.keys(payload.dataset)).toEqual(['name', 'format'])
    expect(payload.dataset).toEqual({ name: 'profile-sm.csv', format: 'csv' })
    expect(payload.rows).toBe(4)
    expect(payload.topK).toBe(10)
    expect(payload.columns).toHaveLength(2)
    const [id, region] = payload.columns
    expect(id).toBeDefined()
    expect(region).toBeDefined()
    if (id !== undefined) {
      expect(Object.keys(id)).toEqual([
        'name',
        'type',
        'kind',
        'nullCount',
        'distinctCount',
        'numeric',
        'categorical',
      ])
      expect(id.name).toBe('id')
      expect(id.type).toBe('BIGINT')
      expect(id.kind).toBe('numeric')
      expect(id.nullCount).toBe(0)
      expect(id.distinctCount).toBe(4)
      expect(id.categorical).toBeNull()
      expect(id.numeric).not.toBeNull()
      if (id.numeric !== null) {
        expect(Object.keys(id.numeric)).toEqual(['min', 'max', 'mean', 'stddev', 'quantiles'])
        expect(id.numeric.min).toBe(1)
        expect(id.numeric.max).toBe(4)
        expect(id.numeric.mean).toBeCloseTo(2.5, 9)
        expect(id.numeric.stddev).toBeCloseTo(1.2909944487358056, 9)
        expect(Object.keys(id.numeric.quantiles)).toEqual(['p50', 'p90', 'p95', 'p99'])
        expect(id.numeric.quantiles.p50).toBeCloseTo(2.5, 9)
        expect(id.numeric.quantiles.p90).toBeCloseTo(3.7, 9)
        expect(id.numeric.quantiles.p95).toBeCloseTo(3.8499999999999996, 9)
        expect(id.numeric.quantiles.p99).toBeCloseTo(3.9699999999999998, 9)
      }
    }
    if (region !== undefined) {
      expect(Object.keys(region)).toEqual([
        'name',
        'type',
        'kind',
        'nullCount',
        'distinctCount',
        'numeric',
        'categorical',
      ])
      expect(region.name).toBe('region')
      expect(region.type).toBe('VARCHAR')
      expect(region.kind).toBe('categorical')
      expect(region.nullCount).toBe(1)
      expect(region.distinctCount).toBe(2)
      expect(region.numeric).toBeNull()
      expect(region.categorical).toEqual({
        topK: [
          { value: 'DE', count: 2 },
          { value: 'XX', count: 1 },
        ],
      })
      if (region.categorical !== null) {
        expect(Object.keys(region.categorical)).toEqual(['topK'])
        expect(region.categorical.topK).toHaveLength(2)
        expect(Object.keys(region.categorical.topK[0] ?? {})).toEqual(['value', 'count'])
      }
    }
  })
})

describe('profile — exit code 2 with readable, value-free stderr', () => {
  it.each<[string, () => string[], string]>([
    [
      '--contract',
      () => ['profile', files.small, '--contract', 'x.yaml'],
      'profile does not take --contract (did you mean `assay validate`? see --help)\n',
    ],
    [
      '--key',
      () => ['profile', files.small, '--key', 'id'],
      'profile does not take --key (did you mean `assay diff`? see --help)\n',
    ],
    [
      '--infer',
      () => ['profile', files.small, '--infer'],
      'profile does not take --infer (did you mean `assay diff`? see --help)\n',
    ],
    [
      '--sample-limit',
      () => ['profile', files.small, '--sample-limit', '5'],
      'profile does not take --sample-limit (see --help)\n',
    ],
  ])(
    'cross-command flags are rejected, not silently ignored (%s)',
    (_name, args, expectedStderr) => {
      const run = runCli(args())
      expect(run.exitCode).toBe(2)
      expect(run.stdout).toBe('')
      expect(run.stderr).toBe(expectedStderr)
    },
  )

  it.each<[string, () => string[], string]>([
    ['missing path', () => ['profile'], 'profile requires a dataset path (see --help)\n'],
    [
      'too many paths',
      () => ['profile', files.small, files.small],
      'profile takes exactly one dataset path (got 2)\n',
    ],
    [
      'invalid --format',
      () => ['profile', files.small, '--format', 'xml'],
      "--format must be 'human' or 'json' (got 'xml')\n",
    ],
  ])('requires exactly one path and a valid --format (%s)', (_name, args, expectedStderr) => {
    const run = runCli(args())
    expect(run.exitCode).toBe(2)
    expect(run.stdout).toBe('')
    expect(run.stderr).toBe(expectedStderr)
  })
})
