// SPDX-License-Identifier: AGPL-3.0-or-later

import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { CellRange, ColumnSchema, FilterSpec, GridDataProvider, SortSpec } from '@assay/grid'
import type { OverlayBase } from '@assay/domain'
import { baseRowId, insertRowId } from '@assay/domain'
import type {
  DuckDbEngineClient,
  EngineColumnSchema,
  EngineOverlay,
  EngineOverlayWindow,
  EngineRangeWindow,
  EngineTableHandle,
} from '@assay/engine-duckdb'
import { DuckDbGridProvider, projectBatchToRows, projectOverlayPage } from './provider'
import type {
  ArrowChunkLike,
  ArrowVectorLike,
  ArrowTableLike,
  GridEngineClient,
  OverlaySource,
} from './provider'

const handle: EngineTableHandle = { kind: 'table', id: 't1' }

/** The immutable base metadata the app builds once a file opens. */
const BASE: OverlayBase = {
  baseAnchor: 'fv-5-1000',
  overlayAnchor: 'ov-1',
  columns: [
    { name: 'id', type: 'BIGINT' },
    { name: 'label', type: 'VARCHAR' },
  ],
  baseRowCount: 2,
}

/** Minimal columnar batch double satisfying the adapter's Arrow-like shape. */
function fakeBatch(columns: unknown[][]): ArrowTableLike {
  return {
    numRows: columns[0]?.length ?? 0,
    numCols: columns.length,
    getChildAt: (index: number) =>
      index >= 0 && index < columns.length ? { get: (row: number) => columns[index]?.[row] } : null,
  }
}

interface RecordedWindow {
  startRow: number
  endRow: number
  filters: ReadonlyArray<{ column: string; predicate: string }> | undefined
  sort: ReadonlyArray<{ column: string; direction: 'asc' | 'desc' }> | undefined
  includeRowIds: boolean | undefined
}

interface FakeClientOptions {
  schemaColumns?: EngineColumnSchema[]
  totalRows?: number
  overlayTotalRows?: number
  batch?: ArrowTableLike
  overlayBatch?: ArrowTableLike
}

/**
 * Records the windows and rowCount options it receives so tests can assert
 * the exact asks — the m2-3 query state (filters/sort must travel
 * field-for-field) and the m4-3 route (base vs. overlay path).
 */
function fakeClient(options: FakeClientOptions = {}): {
  client: GridEngineClient
  windows: RecordedWindow[]
  baseWindows: EngineRangeWindow[]
  rowCountOptions: Array<ReadonlyArray<{ column: string; predicate: string }> | undefined>
  overlayRowCountOptions: Array<ReadonlyArray<{ column: string; predicate: string }> | undefined>
  overlaySchemas: EngineOverlay[]
  overlayRowCountOverlays: EngineOverlay[]
  overlayFetchOverlays: EngineOverlay[]
} {
  const windows: RecordedWindow[] = []
  const baseWindows: EngineRangeWindow[] = []
  const rowCountOptions: Array<ReadonlyArray<{ column: string; predicate: string }> | undefined> =
    []
  const overlayRowCountOptions: Array<
    ReadonlyArray<{ column: string; predicate: string }> | undefined
  > = []
  const overlaySchemas: EngineOverlay[] = []
  const overlayRowCountOverlays: EngineOverlay[] = []
  const overlayFetchOverlays: EngineOverlay[] = []
  return {
    windows,
    baseWindows,
    rowCountOptions,
    overlayRowCountOptions,
    overlaySchemas,
    overlayRowCountOverlays,
    overlayFetchOverlays,
    client: {
      schema: () =>
        Promise.resolve(
          options.schemaColumns ?? [
            { name: 'id', type: 'BIGINT' },
            { name: 'label', type: 'VARCHAR' },
          ],
        ),
      rowCount: (_handle, rowCountOptions_) => {
        rowCountOptions.push(rowCountOptions_?.filters)
        return Promise.resolve(options.totalRows ?? 2)
      },
      fetchRange: (_handle, window) => {
        baseWindows.push(window)
        return Promise.resolve({
          batch:
            options.batch ??
            fakeBatch([
              [10, 11],
              ['a', 'b'],
            ]),
          hasMore: false,
        })
      },
      overlaySchema: (_handle, overlay) => {
        overlaySchemas.push(overlay)
        return Promise.resolve(
          options.schemaColumns ?? [
            { name: 'id', type: 'BIGINT' },
            { name: 'label', type: 'VARCHAR' },
          ],
        )
      },
      overlayRowCount: (_handle, overlay, rowCountOptions_) => {
        overlayRowCountOverlays.push(overlay)
        overlayRowCountOptions.push(rowCountOptions_?.filters)
        return Promise.resolve(options.overlayTotalRows ?? options.totalRows ?? 2)
      },
      fetchOverlayRange: (_handle, overlay, window: EngineOverlayWindow) => {
        overlayFetchOverlays.push(overlay)
        windows.push({
          startRow: window.startRow,
          endRow: window.endRow,
          filters: window.filters,
          sort: window.sort,
          includeRowIds: window.includeRowIds,
        })
        return Promise.resolve({
          batch:
            options.overlayBatch ??
            fakeBatch([
              [baseRowId(BASE.baseAnchor, 0), baseRowId(BASE.baseAnchor, 1)],
              [10, 11],
              ['a', 'b'],
            ]),
          hasMore: false,
        })
      },
    },
  }
}

/** A provider whose overlay has one op, forcing the composed read path. */
const withEditSource: OverlaySource = () => ({
  base: BASE,
  ops: [
    {
      kind: 'cell-set',
      rowId: baseRowId(BASE.baseAnchor, 0),
      column: 'label',
      value: { kind: 'string', value: 'edited' },
    },
  ],
})
const emptySource: OverlaySource = () => ({ base: BASE, ops: [] })

// Compile-time canary: the real engine client must keep satisfying the
// adapter's structural slice — the app hands `engineClient` straight to the
// provider (composition root). Purely type-level; compiles away.
type EngineClientSatisfiesSlice = DuckDbEngineClient extends GridEngineClient ? true : never
const engineClientSatisfiesSlice: EngineClientSatisfiesSlice = true
void engineClientSatisfiesSlice

describe('projectBatchToRows (Arrow columnar → row cells, ADR 0020 small projection)', () => {
  it.each<{ name: string; columns: unknown[][]; expected: unknown[][] }>([
    {
      name: 'columnar vectors projected row-major',
      columns: [
        [1, 2, 3],
        ['x', null, 'z'],
        [true, false, true],
      ],
      expected: [
        [1, 'x', true],
        [2, null, false],
        [3, 'z', true],
      ],
    },
    { name: 'zero columns and zero rows', columns: [], expected: [] },
    { name: 'one empty column', columns: [[]], expected: [] },
  ])('projects columnar vectors into row-major cells — $name', ({ columns, expected }) => {
    expect(projectBatchToRows(fakeBatch(columns))).toEqual(expected)
  })
})

describe('projectOverlayPage (assay_row_id stripping, m4-3)', () => {
  it('strips the leading id column into the opaque key channel', () => {
    const page = projectOverlayPage(
      fakeBatch([
        ['ins:ov-1#0', baseRowId(BASE.baseAnchor, 3)],
        [7, 8],
        ['x', 'y'],
      ]),
    )
    expect(page.rows).toEqual([
      [7, 'x'],
      [8, 'y'],
    ])
    expect(page.rowKeys).toEqual(['ins:ov-1#0', baseRowId(BASE.baseAnchor, 3)])
  })

  it.each<{ name: string; batch: ArrowTableLike; error: string }>([
    {
      name: 'non-string row id',
      batch: fakeBatch([
        [1, 2],
        ['x', 'y'],
      ]),
      error: 'non-string row id',
    },
    { name: 'missing row-id column', batch: fakeBatch([]), error: 'missing the row-id column' },
  ])('rejects malformed overlay batches — $name', ({ batch, error }) => {
    expect(() => projectOverlayPage(batch)).toThrow(error)
  })
})

/**
 * R2 loads the REAL `apache-arrow` build the engine ships (17.0.0, resolved
 * through `@assay/engine-duckdb` — the exact vector semantics the web grid
 * consumes) so the probe's reproducer is pinned as a unit test: Arrow's own
 * accessor throws on the DuckDB infinity sentinels, and the projection guard
 * must not. `apache-arrow` is deliberately NOT a dependency of this app
 * (provider.ts); `createRequire` borrows the engine's copy without adding
 * one. Scoped to the R2 block so an unexpected layout change cannot break
 * the other describes' imports.
 */
interface ArrowTimestampTypeCtor {
  new (): unknown
}

/** Structural slice of the `apache-arrow` module surface the R2 tests use. */
interface ArrowModuleLike {
  TimestampSecond: ArrowTimestampTypeCtor
  TimestampMillisecond: ArrowTimestampTypeCtor
  TimestampMicrosecond: ArrowTimestampTypeCtor
  TimestampNanosecond: ArrowTimestampTypeCtor
  Data: new (
    type: unknown,
    offset: number,
    length: number,
    nullCount: number,
    buffers: unknown[],
  ) => ArrowChunkLike
  makeVector: (data: ArrowChunkLike) => ArrowVectorLike
}

let arrowModule: ArrowModuleLike | undefined
function loadArrow(): ArrowModuleLike {
  if (arrowModule === undefined) {
    const enginePackageJson = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../../packages/engine-duckdb/package.json',
    )
    arrowModule = createRequire(enginePackageJson)('apache-arrow') as ArrowModuleLike
  }
  return arrowModule
}

/** DuckDB's TIMESTAMP sentinels as the real engine delivers them: ±(int64 max). */
const INF_BITS = 9223372036854775807n
const NEG_BITS = -9223372036854775807n
/** The reserved int64 minimum is diverted to the same text defensively. */
const RESERVED_MIN_BITS = -9223372036854775808n

/** A real Arrow timestamp vector over a raw BigInt64Array (no nulls). */
function timestampVector(unit: ArrowTimestampTypeCtor, values: bigint[]): ArrowVectorLike {
  const arrow = loadArrow()
  return arrow.makeVector(
    new arrow.Data(new unit(), 0, values.length, 0, [null, BigInt64Array.from(values), null]),
  )
}

/**
 * A real Arrow timestamp vector with a NULL at `nullIndex` (validity bitmap
 * `…101`, backing bits 0 in the hole).
 */
function timestampVectorWithNull(
  unit: ArrowTimestampTypeCtor,
  values: bigint[],
  nullIndices: number[],
): ArrowVectorLike {
  const arrow = loadArrow()
  const bitmap = new Uint8Array(Math.ceil(values.length / 8))
  for (let index = 0; index < values.length; index++) {
    if (!nullIndices.includes(index)) {
      bitmap[Math.floor(index / 8)]! |= 1 << (index % 8)
    }
  }
  return arrow.makeVector(
    new arrow.Data(new unit(), 0, values.length, nullIndices.length, [
      undefined,
      BigInt64Array.from(values),
      bitmap,
    ]),
  )
}

type ArrowTimestampUnitKey =
  'TimestampSecond' | 'TimestampMillisecond' | 'TimestampMicrosecond' | 'TimestampNanosecond'

describe('R2 projection-boundary guard (D6): DuckDB ±infinity timestamps', () => {
  // The probe's reproducer: Arrow `get()` throws on the sentinel for
  // SECOND/MILLISECOND (raw int64 to bigIntToNumber) and MICROSECOND (÷1000
  // first) — while the backing BigInt64Array stays exact. The delivered
  // sentinel pair is ±(int64 max): DuckDB reserves the bare int64 minimum as
  // an internal marker, so `TIMESTAMP '-infinity'` arrives as
  // -9223372036854775807 (pinned by the fixture e2e); the reserved minimum is
  // diverted to the same text defensively. The projection guard must map the
  // sentinels to their text instead of throwing, keep finite cells exactly
  // what the plain path delivers, and consult Arrow's validity FIRST so a
  // NULL cell whose backing slot holds sentinel bits stays null.
  it.each<{
    name: string
    unit: ArrowTimestampUnitKey
    path: 'base' | 'overlay'
    values: bigint[]
    nullIndices: number[]
    expectedRows: unknown[][]
    expectedKeys?: string[]
  }>([
    {
      name: 'SECOND sentinels on the base path',
      unit: 'TimestampSecond',
      path: 'base',
      values: [INF_BITS, 0n, NEG_BITS, RESERVED_MIN_BITS],
      nullIndices: [],
      expectedRows: [['infinity'], [0], ['-infinity'], ['-infinity']],
    },
    {
      name: 'MILLISECOND sentinels on the base path',
      unit: 'TimestampMillisecond',
      path: 'base',
      values: [INF_BITS, 0n, NEG_BITS, RESERVED_MIN_BITS],
      nullIndices: [],
      expectedRows: [['infinity'], [0], ['-infinity'], ['-infinity']],
    },
    {
      name: 'MICROSECOND sentinels on the base path',
      unit: 'TimestampMicrosecond',
      path: 'base',
      values: [INF_BITS, 0n, NEG_BITS, RESERVED_MIN_BITS],
      nullIndices: [],
      expectedRows: [['infinity'], [0], ['-infinity'], ['-infinity']],
    },
    {
      name: 'MICROSECOND sentinels on the overlay path',
      unit: 'TimestampMicrosecond',
      path: 'overlay',
      values: [NEG_BITS, INF_BITS],
      nullIndices: [],
      expectedRows: [['-infinity'], ['infinity']],
      expectedKeys: ['ins:ov-1#0', 'ins:ov-1#1'],
    },
    // The reviewer's falsification: the validity bitmap marks cells NULL while
    // their raw backing slots carry the ±infinity sentinels (and the reserved
    // minimum). The guard must consult Arrow's validity FIRST and let those
    // cells stay null; only valid cells map to sentinel text.
    {
      name: 'NULL cells with sentinel backing bits stay null on the base path',
      unit: 'TimestampMicrosecond',
      path: 'base',
      values: [INF_BITS, NEG_BITS, RESERVED_MIN_BITS],
      nullIndices: [1, 2],
      expectedRows: [['infinity'], [null], [null]],
    },
    {
      name: 'NULL cells with sentinel backing bits stay null on the overlay path',
      unit: 'TimestampMicrosecond',
      path: 'overlay',
      values: [INF_BITS, NEG_BITS, RESERVED_MIN_BITS],
      nullIndices: [1, 2],
      expectedRows: [['infinity'], [null], [null]],
      expectedKeys: ['ins:ov-1#0', 'ins:ov-1#1', 'ins:ov-1#2'],
    },
  ])('maps DuckDB ±infinity timestamp sentinels without throwing — $name', (row) => {
    const arrow = loadArrow()
    const unit = arrow[row.unit]
    const vector =
      row.nullIndices.length === 0
        ? timestampVector(unit, row.values)
        : timestampVectorWithNull(unit, row.values, row.nullIndices)
    if (row.path === 'overlay') {
      const page = projectOverlayPage({
        numRows: row.values.length,
        numCols: 2,
        getChildAt: (index: number) =>
          index === 0 ? { get: (value: number) => `ins:ov-1#${String(value)}` } : vector,
      })
      expect(page.rows).toEqual(row.expectedRows)
      if (row.expectedKeys !== undefined) expect(page.rowKeys).toEqual(row.expectedKeys)
    } else {
      const rows = projectBatchToRows({
        numRows: row.values.length,
        numCols: 1,
        getChildAt: () => vector,
      })
      expect(rows).toEqual(row.expectedRows)
    }
  })

  type PassthroughRow =
    | {
        name: string
        kind: 'timestamp'
        unit: ArrowTimestampUnitKey
        values: bigint[]
        expected: unknown[][]
      }
    | { name: string; kind: 'mixed'; expected: unknown[][] }

  it.each<PassthroughRow>([
    // TIMESTAMP '280000-01-01 00:00:00' — a real finite instant whose µs raw
    // value (8773779340800000000) sits close to the int64 maximum but is not
    // a sentinel; the guard only diverts the two extremes, never neighbours.
    {
      name: 'finite µs near the int64 maximum stays a plain number',
      kind: 'timestamp',
      unit: 'TimestampMicrosecond',
      values: [8773779340800000000n],
      expected: [[8773779340800000]],
    },
    {
      name: 'finite µs far from the extreme stays a plain number',
      kind: 'timestamp',
      unit: 'TimestampMicrosecond',
      values: [13569465600000000n],
      expected: [[13569465600000]],
    },
    {
      name: 'finite SECOND cells stay byte-identical to the plain path',
      kind: 'timestamp',
      unit: 'TimestampSecond',
      values: [8773779340800n],
      expected: [[8773779340800000]],
    },
    {
      name: 'finite MILLISECOND cells stay byte-identical to the plain path',
      kind: 'timestamp',
      unit: 'TimestampMillisecond',
      values: [8773779340800000n],
      expected: [[8773779340800000]],
    },
    // NANOSECOND get() does NOT throw for the sentinel bits (÷1e6 lands inside
    // the safe range), so the guard must not divert them: today's path returns
    // the lossy number, which the ns raw-rendering rule consumes as-is.
    {
      name: 'NANOSECOND positive sentinel bits stay a lossy number',
      kind: 'timestamp',
      unit: 'TimestampNanosecond',
      values: [INF_BITS],
      expected: [[9223372036854.775]],
    },
    {
      name: 'NANOSECOND negative sentinel bits stay a lossy number',
      kind: 'timestamp',
      unit: 'TimestampNanosecond',
      values: [NEG_BITS],
      expected: [[-9223372036854.775]],
    },
    {
      name: 'mixed fake and real Arrow columns share the row shape',
      kind: 'mixed',
      expected: [
        [1, 'infinity'],
        [2, 1709214312123.456],
      ],
    },
  ])('keeps finite cells untouched and mixed batches in one row shape — $name', (row) => {
    const arrow = loadArrow()
    if (row.kind === 'mixed') {
      const vector = timestampVector(arrow.TimestampMicrosecond, [INF_BITS, 1709214312123456n])
      const rows = projectBatchToRows({
        numRows: 2,
        numCols: 2,
        getChildAt: (index: number) =>
          index === 0 ? { get: (value: number) => value + 1 } : vector,
      })
      expect(rows).toEqual(row.expected)
    } else {
      const vector = timestampVector(arrow[row.unit], row.values)
      const rows = projectBatchToRows({
        numRows: row.values.length,
        numCols: 1,
        getChildAt: () => vector,
      })
      expect(rows).toEqual(row.expected)
    }
  })
})

describe('DuckDbGridProvider — fast base path (empty overlay, no query state)', () => {
  it('schema() passes engine name/type pairs through unchanged via the base method', async () => {
    const { client, overlaySchemas } = fakeClient({
      schemaColumns: [
        { name: 'id', type: 'BIGINT' },
        { name: 'payload', type: 'STRUCT("name" VARCHAR)' },
      ],
    })
    const provider = new DuckDbGridProvider(client, handle, emptySource)
    const schema: ColumnSchema[] = await provider.schema()
    expect(schema).toEqual([
      { name: 'id', type: 'BIGINT' },
      { name: 'payload', type: 'STRUCT("name" VARCHAR)' },
    ])
    expect(overlaySchemas).toEqual([]) // base path chosen
  })

  it('rowCount() resolves the metadata-only total without an overlay ask', async () => {
    const { client, rowCountOptions, overlayRowCountOptions } = fakeClient({ totalRows: 1_000_000 })
    const provider = new DuckDbGridProvider(client, handle, emptySource)
    await expect(provider.rowCount()).resolves.toBe(1_000_000)
    expect(rowCountOptions).toEqual([undefined])
    expect(overlayRowCountOptions).toEqual([])
  })

  it('fetchRange() uses the base window and synthesizes natural-order row ids', async () => {
    const { client, baseWindows, windows } = fakeClient()
    const provider = new DuckDbGridProvider(client, handle, emptySource)
    const range: CellRange = { startRow: 5, endRow: 7, startCol: 0, endCol: 2 }
    const page = await provider.fetchRange(range)

    expect(baseWindows).toEqual([{ startRow: 5, endRow: 7 }])
    expect(windows).toEqual([]) // no overlay ask
    expect(page).toEqual({
      startRow: 5,
      rows: [
        [10, 'a'],
        [11, 'b'],
      ],
      rowKeys: [baseRowId(BASE.baseAnchor, 5), baseRowId(BASE.baseAnchor, 6)],
    })
  })

  it('rejects when the engine batch is missing a column vector', async () => {
    const brokenBatch: ArrowTableLike = {
      numRows: 2,
      numCols: 2,
      getChildAt: (index: number) => (index === 0 ? { get: () => 1 } : null),
    }
    const { client } = fakeClient({ batch: brokenBatch })
    const provider = new DuckDbGridProvider(client, handle, emptySource)
    await expect(
      provider.fetchRange({ startRow: 0, endRow: 2, startCol: 0, endCol: 2 }),
    ).rejects.toThrow('missing column 1')
  })
})

describe('DuckDbGridProvider — overlay path (ops present, m4-3)', () => {
  it('routes schema/rowCount/fetch through the overlay surface with the active ops', async () => {
    const {
      client,
      windows,
      overlaySchemas,
      overlayRowCountOptions,
      overlayRowCountOverlays,
      overlayFetchOverlays,
    } = fakeClient()
    const provider: GridDataProvider = new DuckDbGridProvider(client, handle, withEditSource)
    await provider.schema()
    expect(overlaySchemas).toHaveLength(1)
    expect(overlaySchemas[0]?.ops).toHaveLength(1)
    expect(overlaySchemas[0]?.base).toEqual(BASE)

    await expect(provider.rowCount()).resolves.toBe(2)
    expect(overlayRowCountOptions).toEqual([undefined])
    expect(overlayRowCountOverlays).toEqual([withEditSource()])

    const page = await provider.fetchRange({ startRow: 0, endRow: 2, startCol: 0, endCol: 2 })
    expect(overlayFetchOverlays).toEqual([withEditSource()])
    expect(windows).toEqual([
      {
        startRow: 0,
        endRow: 2,
        filters: undefined,
        sort: undefined,
        includeRowIds: true,
      },
    ])
    expect(page.rowKeys).toEqual([baseRowId(BASE.baseAnchor, 0), baseRowId(BASE.baseAnchor, 1)])
    expect(page.rows).toEqual([
      [10, 'a'],
      [11, 'b'],
    ])
  })

  it('keeps inserted-row ids from the engine on the key channel', async () => {
    const { client } = fakeClient({
      overlayBatch: fakeBatch([
        [insertRowId(BASE.overlayAnchor, 0), baseRowId(BASE.baseAnchor, 0)],
        [null, 10],
        ['new', 'a'],
      ]),
    })
    const provider = new DuckDbGridProvider(client, handle, withEditSource)
    const page = await provider.fetchRange({ startRow: 0, endRow: 2, startCol: 0, endCol: 2 })
    expect(page.rowKeys).toEqual([
      insertRowId(BASE.overlayAnchor, 0),
      baseRowId(BASE.baseAnchor, 0),
    ])
  })
})

describe('DuckDbGridProvider query state (m2-3) — sort/filter carried into every ask', () => {
  const countryFilter: FilterSpec = { column: 'country', predicate: "= 'US'" }
  const incomeFilter: FilterSpec = { column: 'income', predicate: '> 50000' }
  const incomeSort: SortSpec = { column: 'income', direction: 'desc' }
  const idSort: SortSpec = { column: 'id', direction: 'asc' }

  type QueryStep =
    { kind: 'sort'; spec: SortSpec | null } | { kind: 'filter'; spec: FilterSpec | null }

  it.each<{
    name: string
    steps: QueryStep[]
    route: 'overlay' | 'base'
    filters: FilterSpec[] | undefined
    sort: SortSpec[] | undefined
  }>([
    {
      name: 'sort(spec) forces the overlay path and carries a field-for-field sort key',
      steps: [{ kind: 'sort', spec: incomeSort }],
      route: 'overlay',
      filters: undefined,
      sort: [incomeSort],
    },
    {
      name: 'sort(null) clears and returns to the base path',
      steps: [
        { kind: 'sort', spec: idSort },
        { kind: 'sort', spec: null },
      ],
      route: 'base',
      filters: undefined,
      sort: undefined,
    },
    {
      name: 'filter(spec) pushes ordered predicates carried in order',
      steps: [
        { kind: 'filter', spec: countryFilter },
        { kind: 'filter', spec: incomeFilter },
      ],
      route: 'overlay',
      filters: [countryFilter, incomeFilter],
      sort: undefined,
    },
    {
      name: 'filter(null) clears the whole list to the base path',
      steps: [
        { kind: 'filter', spec: countryFilter },
        { kind: 'filter', spec: null },
      ],
      route: 'base',
      filters: undefined,
      sort: undefined,
    },
    {
      name: 'sort and filter compose in one window',
      steps: [
        { kind: 'filter', spec: countryFilter },
        { kind: 'sort', spec: incomeSort },
      ],
      route: 'overlay',
      filters: [countryFilter],
      sort: [incomeSort],
    },
  ])('carries query state into every ask — $name', async ({ steps, route, filters, sort }) => {
    const { client, baseWindows, windows } = fakeClient()
    const provider: GridDataProvider = new DuckDbGridProvider(client, handle, emptySource)
    for (const step of steps) {
      if (step.kind === 'sort') await provider.sort(step.spec)
      else await provider.filter(step.spec)
    }
    await provider.fetchRange({ startRow: 0, endRow: 2, startCol: 0, endCol: 2 })
    if (route === 'overlay') {
      expect(windows).toEqual([
        {
          startRow: 0,
          endRow: 2,
          filters,
          sort,
          includeRowIds: true,
        },
      ])
      expect(baseWindows).toEqual([])
    } else {
      expect(windows).toEqual([])
      expect(baseWindows).toEqual([{ startRow: 0, endRow: 2 }])
    }
  })

  it('rowCount carries the active filters so totals reflect them', async () => {
    // Base metadata count differs from the filtered overlay count, so a stale
    // (base) total after a filter is observable.
    const { client, rowCountOptions, overlayRowCountOptions } = fakeClient({
      totalRows: 5,
      overlayTotalRows: 2,
    })
    const provider: GridDataProvider = new DuckDbGridProvider(client, handle, emptySource)
    // Unfiltered: base metadata count.
    await expect(provider.rowCount()).resolves.toBe(5)
    expect(rowCountOptions[0]).toBeUndefined()
    const spec: FilterSpec = { column: 'income', predicate: '> 50000' }
    await provider.filter(spec)
    // Filtered with an empty overlay: the overlay path handles effective-
    // column predicates and reports the narrowed total.
    await expect(provider.rowCount()).resolves.toBe(2)
    expect(rowCountOptions).toEqual([undefined])
    expect(overlayRowCountOptions).toEqual([[spec]])
  })
})

/**
 * C02b — the optional whole-list capability on the web local provider
 * (`GridDataProvider.replaceFilters`, C01 §5.1/§9.1 row 12).
 *
 * The capability is one validated assignment before any state is read: order
 * is preserved verbatim (`filterState` order is what the UI displays and what
 * the engine AND-composes), `[]` is the same internal empty state as
 * `filter(null)`, and a rejection leaves the previously accepted list in
 * effect — the model above it then reports `refused-before-change` instead of
 * guessing a rollback.
 */
describe('DuckDbGridProvider.replaceFilters (C02b) — atomic whole-list capability', () => {
  const FIRST: FilterSpec = { column: 'country', predicate: "= 'US'" }
  const SECOND: FilterSpec = { column: 'income', predicate: '> 50000' }

  it('stores the list in exactly the given order and every later ask carries it', async () => {
    const { client, windows, overlayRowCountOptions } = fakeClient()
    const provider = new DuckDbGridProvider(client, handle, emptySource)
    // Pushed in this order even though the columns sort differently: the
    // provider neither sorts nor de-duplicates (opaque predicate text).
    await provider.replaceFilters([SECOND, FIRST])
    await provider.rowCount()
    await provider.fetchRange({ startRow: 0, endRow: 2, startCol: 0, endCol: 2 })
    expect(overlayRowCountOptions).toEqual([[SECOND, FIRST]])
    expect(windows[0]?.filters).toEqual([SECOND, FIRST])
  })

  it('does the engine work of one list change, not one per spec (no extra scans)', async () => {
    const { client, windows, baseWindows, rowCountOptions, overlayRowCountOptions } = fakeClient()
    const provider = new DuckDbGridProvider(client, handle, emptySource)
    await provider.replaceFilters([FIRST, SECOND])
    // The capability itself touches no engine surface: the list is state, and
    // the model's single refresh is what re-reads totals/windows.
    expect({ windows, baseWindows, rowCountOptions, overlayRowCountOptions }).toEqual({
      windows: [],
      baseWindows: [],
      rowCountOptions: [],
      overlayRowCountOptions: [],
    })
    await provider.rowCount()
    await provider.fetchRange({ startRow: 0, endRow: 2, startCol: 0, endCol: 2 })
    expect(overlayRowCountOptions).toHaveLength(1)
    expect(windows).toHaveLength(1)
  })

  it('map `replaceFilters([])` and `filter(null)` to the same engine asks (byte-identical)', async () => {
    const legacy = fakeClient()
    const legacyProvider: GridDataProvider = new DuckDbGridProvider(
      legacy.client,
      handle,
      emptySource,
    )
    await legacyProvider.filter(FIRST)
    await legacyProvider.filter(null)

    const atomic = fakeClient()
    const atomicProvider = new DuckDbGridProvider(atomic.client, handle, emptySource)
    await atomicProvider.replaceFilters([FIRST])
    await atomicProvider.replaceFilters([])

    for (const provider of [legacyProvider, atomicProvider]) {
      await provider.rowCount()
      await provider.fetchRange({ startRow: 0, endRow: 2, startCol: 0, endCol: 2 })
    }
    // Cleared state is "absent fields" on both paths: the base route, the same
    // window, the same count options — no `WHERE` for either.
    expect(atomic.baseWindows).toEqual(legacy.baseWindows)
    expect(atomic.windows).toEqual(legacy.windows)
    expect(atomic.rowCountOptions).toEqual(legacy.rowCountOptions)
    expect(atomic.overlayRowCountOptions).toEqual(legacy.overlayRowCountOptions)
    expect(atomic.baseWindows).toEqual([{ startRow: 0, endRow: 2 }])
  })

  it('validates every spec before the one assignment (all-before-commit)', async () => {
    const { client, windows } = fakeClient()
    const provider = new DuckDbGridProvider(client, handle, emptySource)
    await provider.replaceFilters([FIRST])

    // Two ways a list can be malformed mid-way: the rejected list must never
    // be partially stored — the previously accepted list stays in effect.
    await expect(
      provider.replaceFilters([SECOND, { column: '', predicate: '> 1' }]),
    ).rejects.toBeInstanceOf(TypeError)
    await expect(
      provider.replaceFilters([SECOND, { column: 'income', predicate: 7 as unknown as string }]),
    ).rejects.toBeInstanceOf(TypeError)

    await provider.fetchRange({ startRow: 0, endRow: 2, startCol: 0, endCol: 2 })
    expect(windows[0]?.filters).toEqual([FIRST])
  })
})

/**
 * WF-06 A1-3 — `rebindOverlaySource`. A replacement candidate is constructed
 * against its OWN empty overlay box (so a candidate read can never resolve the
 * live session's overlay over the candidate's base), and only `adopt()` may
 * rebind the provider to the live session's closure, after the reset and the
 * adopted overlay republish.
 */
describe('DuckDbGridProvider.rebindOverlaySource (WF-06 A1-3)', () => {
  const CANDIDATE_BASE: OverlayBase = {
    baseAnchor: 'fv-9-2000',
    overlayAnchor: 'ov-candidate',
    columns: [
      { name: 'id', type: 'BIGINT' },
      { name: 'label', type: 'VARCHAR' },
    ],
    baseRowCount: 2,
  }

  it('starts on the candidate-local empty box and never reads a live overlay', async () => {
    const fake = fakeClient()
    const candidateBox: { current: EngineOverlay } = {
      current: { base: CANDIDATE_BASE, ops: [] },
    }
    const provider = new DuckDbGridProvider(fake.client, handle, () => candidateBox.current)

    await expect(provider.schema()).resolves.toEqual([
      { name: 'id', type: 'BIGINT' },
      { name: 'label', type: 'VARCHAR' },
    ])
    await provider.rowCount()
    // The empty-overlay fast path: the BASE methods, no overlay composition.
    expect(fake.overlaySchemas).toHaveLength(0)
    expect(fake.windows).toHaveLength(0)
    expect(fake.baseWindows).toHaveLength(0)
  })

  it('follows the rebound source (the adopted session) after adoption', async () => {
    const fake = fakeClient()
    const candidateBox: { current: EngineOverlay } = {
      current: { base: CANDIDATE_BASE, ops: [] },
    }
    const provider = new DuckDbGridProvider(fake.client, handle, () => candidateBox.current)

    // adopt() step 4: rebind to the live session's closure, after the reset and
    // the adopted overlay republish. The adopted session starts empty too.
    const adopted: { current: EngineOverlay } = { current: { base: BASE, ops: [] } }
    provider.rebindOverlaySource(() => adopted.current)

    // The first post-adoption edit publishes an op through the same closure;
    // the very next read takes the composed overlay path with THAT overlay.
    adopted.current = withEditSource()
    await provider.schema()
    expect(fake.overlaySchemas).toHaveLength(1)
    expect(fake.overlaySchemas[0]).toEqual(withEditSource())

    await provider.rowCount()
    await provider.fetchRange({ startRow: 0, endRow: 2, startCol: 0, endCol: 2 })
    expect(fake.overlayRowCountOverlays).toEqual([withEditSource()])
    expect(fake.overlayFetchOverlays).toEqual([withEditSource()])
    expect(fake.windows).toHaveLength(1)
  })
})
