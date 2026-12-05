// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { EditOp, OverlayBase } from '@assay/domain'
import { baseRowId, foldOverlay } from '@assay/domain'
import type { EngineOverlay, EngineTableHandle } from '@assay/engine-duckdb'
import {
  classifyProfileColumnType,
  composeProfileBaseSql,
  composeProfileTopKSql,
  composeSourceSql,
  OverlayLiveInsertLimitError,
  PROFILE_BASE_SLOT,
  viewNameForTableId,
} from '@assay/engine-duckdb'
import type { ArrowTableLike } from '../grid/provider'
import {
  composeCurrentViewProfile,
  CURRENT_VIEW_CTE,
  loadCurrentViewProfile,
  readCurrentViewProfile,
} from './current-view-profile'

/**
 * R-7 — the current (edited) view's profile, pinned without a DOM:
 *
 * 1. **composition is the engine's, not ours.** The statements are the engine's
 *    own `composeSourceSql` relation plus `composeProfileBaseSql` /
 *    `composeProfileTopKSql` over it, with exactly one addition (the CTE that
 *    names the composed relation). The pins therefore *derive* the expected SQL
 *    from the engine's exports, so a change to the engine's slot layout or top-k
 *    contract flows into this path instead of drifting from it.
 * 2. **the relation is the folded overlay** — renames/casts are the effective
 *    ones, and the composer's own refusals (the live-insert budget) surface
 *    before any SQL is sent.
 * 3. **the read rules match the engine's** (`readCount`/`readStat`/
 *    `readQuantiles`/top-k text), including the loud shape refusals.
 * 4. **the scan budget is the engine's**: one aggregate plus one bounded top-k
 *    per categorical column, i.e. `1 + #categorical` statements per run.
 */

const HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }

const BASE: OverlayBase = {
  baseAnchor: 'a1',
  overlayAnchor: 'o1',
  columns: [
    { name: 'id', type: 'BIGINT' },
    { name: 'country', type: 'VARCHAR' },
    { name: 'income', type: 'BIGINT' },
  ],
  baseRowCount: 5,
}

const RENAME: EditOp = { kind: 'column-rename', from: 'country', to: 'nation' }

const CELL: EditOp = {
  kind: 'cell-set',
  rowId: baseRowId('a1', 0),
  column: 'income',
  value: { kind: 'number', value: 99999 },
}

function overlayOf(ops: readonly EditOp[]): EngineOverlay {
  return { base: BASE, ops: [...ops] }
}

/** A one-row Arrow-shaped batch with the given per-column cells. */
function batchOf(cells: ReadonlyArray<unknown>, numRows = 1): ArrowTableLike {
  return {
    numRows,
    numCols: cells.length,
    getChildAt: (index: number) => {
      if (index >= cells.length) return null
      const cell = cells[index]
      return { get: () => cell }
    },
  }
}

/** A two-column top-k batch (`value` text, `count` BIGINT). */
function topKBatch(rows: ReadonlyArray<readonly [string, bigint]>): ArrowTableLike {
  return {
    numRows: rows.length,
    numCols: 2,
    getChildAt: (index: number) => ({
      get: (row: number) => (index === 0 ? rows[row]?.[0] : rows[row]?.[1]),
    }),
  }
}

/**
 * Lay out an aggregate row using the ENGINE's own slot offsets, so a fixture can
 * never disagree with the composer it is meant to feed.
 */
function aggregateOf(
  composed: ReturnType<typeof composeCurrentViewProfile>,
  rowCount: bigint,
  perColumn: ReadonlyArray<Readonly<Record<string, unknown>>>,
): ArrowTableLike {
  const offsets = composeProfileBaseSql({
    viewName: CURRENT_VIEW_CTE,
    columns: composed.specs,
  }).offsets
  const cells: unknown[] = [rowCount]
  perColumn.forEach((slots, index) => {
    const offset = offsets[index] ?? 0
    for (const [slotName, value] of Object.entries(slots)) {
      const slot = (PROFILE_BASE_SLOT as Record<string, number>)[slotName]
      if (slot === undefined) throw new Error(`unknown slot ${slotName}`)
      cells[offset + slot] = value
    }
  })
  while (
    cells.length <
    1 + composed.specs.reduce((total, spec) => total + (spec.kind === 'numeric' ? 7 : 2), 0)
  ) {
    cells.push(0n)
  }
  return batchOf(cells)
}

describe('composeCurrentViewProfile — the engine composes, we only name the relation', () => {
  it('reuses the engine relation, slot layout and top-k SQL verbatim', () => {
    const overlay = overlayOf([RENAME, CELL])
    const composed = composeCurrentViewProfile(HANDLE, overlay)

    const relation = composeSourceSql(
      {
        viewName: viewNameForTableId(HANDLE.id),
        base: BASE,
        // The same fold the host used (`stateAtCursor`): renames/casts are the
        // effective ones, so the spec names must match the composed relation.
        state: foldOverlay(overlay.base, overlay.ops ?? []).state,
      },
      { withRowIds: false, sanitizeCsv: false, withKey: false },
    )
    const specs = [
      { name: 'id', kind: classifyProfileColumnType('BIGINT') },
      { name: 'nation', kind: classifyProfileColumnType('VARCHAR') },
      { name: 'income', kind: classifyProfileColumnType('BIGINT') },
    ]
    const aggregate = composeProfileBaseSql({ viewName: CURRENT_VIEW_CTE, columns: specs })

    expect(composed.aggregate.sql).toBe(
      `WITH "assay_profile_current_view" AS (${relation}) ${aggregate.sql}`,
    )
    // One bounded top-k per categorical column (VARCHAR + DATE family), and
    // none for the numeric ones.
    expect(composed.topK.map((statement) => statement.column)).toEqual(['nation'])
    expect(composed.topK[0]?.sql).toBe(
      `WITH "assay_profile_current_view" AS (${relation}) ` +
        composeProfileTopKSql({ viewName: CURRENT_VIEW_CTE, column: 'nation' }),
    )
    // The profile's column identities are the EFFECTIVE ones (post-rename).
    expect(composed.columns).toEqual([
      { name: 'id', type: 'BIGINT' },
      { name: 'nation', type: 'VARCHAR' },
      { name: 'income', type: 'BIGINT' },
    ])
  })

  it('quotes hostile column names instead of splicing them', () => {
    const hostile: OverlayBase = {
      ...BASE,
      columns: [{ name: 'a"b; DROP TABLE assay_t1; --', type: 'VARCHAR' }],
    }
    const composed = composeCurrentViewProfile(HANDLE, { base: hostile, ops: [] })

    // Quoted as ONE identifier (doubled `"`), so the injection text can only
    // ever be a column name — never a statement separator.
    expect(composed.aggregate.sql).toContain('"a""b; DROP TABLE assay_t1; --"')
    expect(composed.aggregate.sql).not.toContain('"a"b;')
    expect(composed.topK[0]?.column).toBe('a"b; DROP TABLE assay_t1; --')
    expect(composed.topK[0]?.sql).toContain('"a""b; DROP TABLE assay_t1; --"')
  })

  it('refuses an oversized overlay before composing any SQL (the shipped budget)', () => {
    const ops: EditOp[] = []
    for (let index = 0; index < 501; index += 1) {
      ops.push({
        kind: 'row-insert',
        rowId: `ins:o1#${String(index)}` as never,
        position: { kind: 'end' },
        values: new Map(),
      })
    }
    expect(() => composeCurrentViewProfile(HANDLE, overlayOf(ops))).toThrow(
      OverlayLiveInsertLimitError,
    )
  })
})

describe('readCurrentViewProfile — the engine read rules', () => {
  const overlay = overlayOf([RENAME])

  function composedFor() {
    return composeCurrentViewProfile(HANDLE, overlay)
  }

  it('reads counts (bigint), stats (number), quantiles (list) and top-k text', () => {
    const composed = composedFor()
    // Slot layout comes from the engine composer (id numeric, nation
    // categorical, income numeric); only the values are the fixture's.
    const aggregate = aggregateOf(composed, 5n, [
      { nonNull: 5n, distinct: 5n, min: 1, max: 5, mean: 3, stddev: 1.5, quantiles: [1, 2, 3, 4] },
      { nonNull: 4n, distinct: 3n },
      {
        nonNull: 0n,
        distinct: 0n,
        min: null,
        max: null,
        mean: null,
        stddev: null,
        quantiles: null,
      },
    ])
    const profile = readCurrentViewProfile(composed, aggregate, [
      topKBatch([
        ['SG', 2n],
        ['US', 2n],
      ]),
    ])

    expect(profile.rowCount).toBe(5)
    expect(profile.columns).toEqual([
      {
        name: 'id',
        type: 'BIGINT',
        kind: 'numeric',
        nullCount: 0,
        distinctCount: 5,
        numeric: {
          min: 1,
          max: 5,
          mean: 3,
          stddev: 1.5,
          quantiles: { p50: 1, p90: 2, p95: 3, p99: 4 },
        },
      },
      {
        name: 'nation',
        type: 'VARCHAR',
        kind: 'categorical',
        nullCount: 1,
        distinctCount: 3,
        categorical: {
          topK: [
            { value: 'SG', count: 2 },
            { value: 'US', count: 2 },
          ],
        },
      },
      {
        name: 'income',
        type: 'BIGINT',
        kind: 'numeric',
        nullCount: 5,
        distinctCount: 0,
        numeric: {
          min: null,
          max: null,
          mean: null,
          stddev: null,
          quantiles: { p50: null, p90: null, p95: null, p99: null },
        },
      },
    ])
  })

  it('an all-null numeric column reads as null stats, never zeros', () => {
    const composed = composedFor()
    const aggregate = aggregateOf(composed, 0n, [
      {
        nonNull: 0n,
        distinct: 0n,
        min: null,
        max: null,
        mean: null,
        stddev: null,
        quantiles: null,
      },
      { nonNull: 0n, distinct: 0n },
      {
        nonNull: 0n,
        distinct: 0n,
        min: null,
        max: null,
        mean: null,
        stddev: null,
        quantiles: null,
      },
    ])
    const profile = readCurrentViewProfile(composed, aggregate, [topKBatch([])])

    expect(profile.columns[0]?.numeric).toEqual({
      min: null,
      max: null,
      mean: null,
      stddev: null,
      quantiles: { p50: null, p90: null, p95: null, p99: null },
    })
    expect(profile.columns[1]?.categorical).toEqual({ topK: [] })
  })

  it('refuses a malformed aggregate shape loudly (never silent zeros)', () => {
    const composed = composedFor()
    expect(() => readCurrentViewProfile(composed, batchOf([5n], 2), [topKBatch([])])).toThrow(
      'profile aggregate returned an unexpected shape',
    )
    expect(() => readCurrentViewProfile(composed, batchOf([-1n]), [topKBatch([])])).toThrow(
      'profile aggregate returned an unexpected shape',
    )
  })

  it('refuses a quantile slot that is not the composer four-position list', () => {
    const composed = composedFor()
    const aggregate = aggregateOf(composed, 0n, [
      { nonNull: 0n, distinct: 0n, min: 1, max: 2, mean: 3, stddev: 4, quantiles: [1, 2] },
      { nonNull: 0n, distinct: 0n },
      {
        nonNull: 0n,
        distinct: 0n,
        min: null,
        max: null,
        mean: null,
        stddev: null,
        quantiles: null,
      },
    ])
    expect(() => readCurrentViewProfile(composed, aggregate, [topKBatch([])])).toThrow(
      'profile quantile aggregate returned an unexpected shape',
    )
  })

  it('refuses a top-k value that is not rendered text', () => {
    const composed = composedFor()
    const aggregate = aggregateOf(composed, 0n, [
      { nonNull: 0n, distinct: 0n, min: 1, max: 2, mean: 3, stddev: 4, quantiles: [1, 2, 3, 4] },
      { nonNull: 1n, distinct: 1n },
      {
        nonNull: 0n,
        distinct: 0n,
        min: null,
        max: null,
        mean: null,
        stddev: null,
        quantiles: null,
      },
    ])
    const notText: ArrowTableLike = {
      numRows: 1,
      numCols: 2,
      getChildAt: (index: number) => ({ get: () => (index === 0 ? 42 : 1n) }),
    }
    expect(() => readCurrentViewProfile(composed, aggregate, [notText])).toThrow(
      'profile top-k value was not rendered text',
    )
  })
})

describe('loadCurrentViewProfile — one statement per scan, no extra requests', () => {
  it('issues the aggregate plus one bounded top-k per categorical column', async () => {
    const seen: string[] = []
    const answers = new Map<string, ArrowTableLike>()
    const composed = composeCurrentViewProfile(HANDLE, overlayOf([RENAME, CELL]))
    answers.set(
      composed.aggregate.sql,
      aggregateOf(composed, 0n, [
        {
          nonNull: 0n,
          distinct: 0n,
          min: null,
          max: null,
          mean: null,
          stddev: null,
          quantiles: null,
        },
        { nonNull: 0n, distinct: 0n },
        {
          nonNull: 0n,
          distinct: 0n,
          min: null,
          max: null,
          mean: null,
          stddev: null,
          quantiles: null,
        },
      ]),
    )
    for (const statement of composed.topK) answers.set(statement.sql, topKBatch([]))

    const profile = await loadCurrentViewProfile(HANDLE, overlayOf([RENAME, CELL]), (sql) => {
      seen.push(sql)
      const answer = answers.get(sql)
      return answer === undefined
        ? Promise.reject(new Error(`unexpected statement: ${sql}`))
        : Promise.resolve(answer)
    })

    expect(profile.rowCount).toBe(0)
    // 1 aggregate + 1 categorical column = the engine's own scan budget.
    expect(seen).toHaveLength(1 + composed.topK.length)
    expect(seen[0]).toBe(composed.aggregate.sql)
    expect(seen.slice(1)).toEqual(composed.topK.map((statement) => statement.sql))
  })

  it('propagates a query rejection (the panel frames it; nothing is swallowed)', async () => {
    await expect(
      loadCurrentViewProfile(HANDLE, overlayOf([]), () =>
        Promise.reject(new Error('engine unavailable')),
      ),
    ).rejects.toThrow('engine unavailable')
  })
})
