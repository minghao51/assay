// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { viewNameForComparisonId } from './comparison-registry.js'
import { createViewSql, quotedIdentifier } from './format-view.js'
import { classifyProfileColumnType } from './profile-classify.js'
import { composeProfileBaseSql, composeProfileTopKSql } from './profile-query.js'

/**
 * B3 — the **real-engine** pin for the profile SQL that
 * `engine/profile-comparison` reuses: the op resolves the staged comparison
 * view (`viewNameForComparisonId`) and calls the identical `profileView` read
 * path as `engine/profile` (the comparison-slot wiring itself is owned by
 * `engine-executor.test.ts`).
 *
 * This test runs the engine's OWN composed SQL (one `DESCRIBE`, the combined
 * aggregate from `profile-query.ts`, and one top-k scan per categorical
 * column) against the pinned DuckDB CLI over a fixture with real statistics:
 * a numeric column with a NULL, a categorical, a nulls-only column, and a
 * top-k count tie. The concrete values are pinned (rowCount, nullCount,
 * distinctCount, min/max/mean, and the top-k count-descending/value-ascending
 * tie order) so the profile SQL semantics are not checked vacuously.
 *
 * The CLI is the pinned DuckDB build (`DUCKDB`, default `/tmp/duckdb`) — the
 * same one the engine's other CLI-backed pins spawn; when it is absent the
 * suite skips (the repository's convention) rather than passing vacuously.
 */

const DUCKDB_CLI = process.env['DUCKDB'] ?? '/tmp/duckdb'
const hasDuckDbCli = existsSync(DUCKDB_CLI)

/** A CSV with a numeric column with a NULL, a categorical, a nulls-only and a tie. */
const ROWS = [
  '10,alpha,true,,2025-01-01,gold',
  '20,alpha,false,,2025-01-02,silver',
  '30,beta,true,,2025-01-01,gold',
  ',beta,false,,2025-01-02,silver',
  '50,alpha,true,,2025-01-01,bronze',
] as const

const HEADER = 'score,label,flag,empty,when,tier'

const workDir = hasDuckDbCli ? mkdtempSync(join(tmpdir(), 'assay-profile-comparison-')) : ''
const csvPath = join(workDir, 'profile.csv')
/** One on-disk database so both views live in the same CLI session state. */
const dbPath = join(workDir, 'assay-profile.duckdb')
if (hasDuckDbCli) writeFileSync(csvPath, [HEADER, ...ROWS].join('\n') + '\n', 'utf8')

afterAll(() => {
  if (workDir !== '') rmSync(workDir, { recursive: true, force: true })
})

function runJson(script: string): unknown[] {
  const stdout = execFileSync(DUCKDB_CLI, [dbPath, '-json', '-c', script], {
    encoding: 'utf8',
    stdio: 'pipe',
  })
  // A DDL statement prints nothing; only query results are JSON.
  return stdout.trim() === '' ? [] : (JSON.parse(stdout) as unknown[])
}

interface ViewProfile {
  readonly columns: readonly { name: string; type: string; kind: string }[]
  readonly base: unknown[]
  readonly topK: Record<string, unknown[]>
}

/**
 * The profile the executor would compute for `viewName`: the identical
 * composer calls, read as JSON (the CLI is the observation channel, not a
 * re-implementation of the aggregate).
 */
function profileOf(viewName: string): ViewProfile {
  const created = createViewSql(viewName, csvPath, 'csv')
  runJson(created)

  const describe = runJson(`DESCRIBE ${quotedIdentifier(viewName)}`) as {
    column_name: string
    column_type: string
  }[]
  const columns = describe.map((column) => ({
    name: column.column_name,
    type: column.column_type,
    kind: classifyProfileColumnType(column.column_type),
  }))

  const base = composeProfileBaseSql({
    viewName,
    columns: columns.map((column) => ({ name: column.name, kind: column.kind })),
  })
  const topK: Record<string, unknown[]> = {}
  for (const column of columns) {
    if (column.kind !== 'categorical') continue
    topK[column.name] = runJson(composeProfileTopKSql({ viewName, column: column.name }))
  }
  return { columns, base: runJson(base.sql), topK }
}

describe.skipIf(!hasDuckDbCli)('B3: profile-comparison profile SQL on a real DuckDB engine', () => {
  it('pins the profile statistics and the top-k tie order for the staged comparison view', () => {
    const profile = profileOf(viewNameForComparisonId('d1'))

    // The schema/kind classification comes from the real DESCRIBE output.
    expect(profile.columns.map((column) => `${column.name}:${column.type}:${column.kind}`)).toEqual(
      [
        'score:BIGINT:numeric',
        'label:VARCHAR:categorical',
        'flag:BOOLEAN:categorical',
        'empty:VARCHAR:categorical',
        'when:DATE:categorical',
        'tier:VARCHAR:categorical',
      ],
    )
    const base = profile.base as Record<string, unknown>[]
    expect(base).toHaveLength(1)
    const row = base[0]!
    // c0 = row count; the numeric block (score) starts at c1: non-null,
    // distinct, min, max, mean, stddev, quantiles.
    expect(row['c0']).toBe(5)
    expect(row['c1']).toBe(4)
    expect(row['c2']).toBe(4)
    expect(row['c3']).toBe(10)
    expect(row['c4']).toBe(50)
    expect(row['c5']).toBe(27.5)
    // The categorical columns carry no numeric block; the next block is
    // label's (non-null, distinct), then flag's.
    expect(row['c8']).toBe(5)
    expect(row['c9']).toBe(2)
    // Top-k: count descending, ties by value ascending; the nulls-only column
    // has none.
    expect(profile.topK['label']).toEqual([
      { v: 'alpha', n: 3 },
      { v: 'beta', n: 2 },
    ])
    // Count descending (tie by value ascending): the count tie orders gold
    // before silver, and the single-count value sorts last.
    expect(profile.topK['tier']).toEqual([
      { v: 'gold', n: 2 },
      { v: 'silver', n: 2 },
      { v: 'bronze', n: 1 },
    ])
    expect(profile.topK['empty']).toEqual([])
  })
})
