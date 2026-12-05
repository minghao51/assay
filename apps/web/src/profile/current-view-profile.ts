// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * R-7 — statistics for the CURRENT (edited) dataset view.
 *
 * ADR 0012's amendment (2026-12-05) makes the profile panel's default subject
 * the view the grid already shows: the composed effective relation of the
 * immutable base file and the active edit overlay. The engine's `engine/profile`
 * op stays byte-identical and base-only, so this module gets the same
 * statistics a different way:
 *
 * - **Composition is the engine's, not ours.** The effective relation comes from
 *   `composeSourceSql` (the m4-2 composer the grid, filter, export and validate
 *   ops all read through), and the aggregate/top-k SQL comes from
 *   `composeProfileBaseSql` / `composeProfileTopKSql` — the shipped slot layout,
 *   quantile list form and top-k tie-break. This module adds exactly one thing
 *   to those strings: a CTE that names the composed relation, because
 *   `composeProfileBaseSql` addresses a *view name* and the effective relation
 *   has no view of its own (it is a per-request union, never a registered
 *   object). Nothing about the columns, slots, aliases or ordering is
 *   re-decided here.
 * - **Execution reuses the existing op.** The statements run through
 *   `engine/query` on the query lane (ADR 0040 already puts a profile scan
 *   there), the same web-side-composition posture the SQL pager records
 *   (`../sql/paged-query.ts`). No new protocol op, no wire change, no engine
 *   change, no new dependency.
 * - **Scan budget is unchanged.** The engine's profile is `1 + #categorical`
 *   scans; this path issues the same number of statements (one aggregate plus
 *   one bounded top-k per categorical column), so an edited-view profile costs
 *   what a base profile costs, rounded to one client request per scan.
 * - **Reading mirrors the engine's rules** (`engine-executor.ts`'s
 *   `readCount` / `readStat` / `readQuantiles` / `readTopK`), because that read
 *   path is worker-internal: counts arrive as BIGINT (a JS `bigint`), stats as
 *   DOUBLE (finite or null), quantiles as a four-element DOUBLE list, and a
 *   top-k value that is not rendered text means the composed contract was
 *   violated. Rejections are loud, never silent zeros.
 *
 * Privacy (ADR 0025): nothing here logs, telemetries or renders a cell value.
 * Composed SQL contains identifiers only — the engine's composers quote every
 * one — and the composed relation never inlines a base row.
 */
import type { EditOp, OverlayBase } from '@assay/domain'
import { foldOverlay } from '@assay/domain'
import type {
  EngineCategoricalTopKEntry,
  EngineDatasetProfile,
  EngineNumericColumnStats,
  EngineOverlay,
  EngineProfileColumn,
  EngineTableHandle,
} from '@assay/engine-duckdb'
import {
  classifyProfileColumnType,
  composeProfileBaseSql,
  composeProfileTopKSql,
  composeSourceSql,
  quotedIdentifier,
  PROFILE_BASE_SLOT,
  viewNameForTableId,
} from '@assay/engine-duckdb'
import type { OverlayComposition, ProfileColumnSpec } from '@assay/engine-duckdb'
import type { ArrowTableLike } from '../grid/provider'

/**
 * The CTE name that stands in for the composed effective relation. Composer
 * owned (never dataset content): a fixed lower-case token that cannot collide
 * with an engine-generated view (`assay_tN` / `assay_preview_pN` /
 * `assay_diff_dN`) or with a dataset column (it names a relation, not a
 * column). Quoted on every use, so a hypothetical hostile dataset column of the
 * same name is unaffected.
 */
export const CURRENT_VIEW_CTE = 'assay_profile_current_view'

/** One composed statement: the SQL text and what it answers. */
export interface ComposedProfileStatement {
  readonly sql: string
}

/** Everything one edited-view profile run needs, composed once. */
export interface ComposedCurrentViewProfile {
  /** The single aggregate statement (row count + per-column slots). */
  readonly aggregate: ComposedProfileStatement
  /** One bounded top-k statement per categorical column, in column order. */
  readonly topK: ReadonlyArray<ComposedProfileStatement & { readonly column: string }>
  /** The profile specs the statements were composed for (effective columns). */
  readonly specs: readonly ProfileColumnSpec[]
  /** The effective column names/types (post-rename, post-cast), base order. */
  readonly columns: ReadonlyArray<{ readonly name: string; readonly type: string }>
}

/** The active ops an overlay carries (`ops` is absent on an empty snapshot). */
function overlayOps(overlay: EngineOverlay): readonly EditOp[] {
  return overlay.ops ?? []
}

/**
 * Compose the statements for the current (edited) view.
 *
 * The overlay is folded with the *same* domain fold the host used for
 * `stateAtCursor`, so the profiled relation is the relation the grid shows by
 * construction (the m4-2/m4-4 invariant, not a re-derivation). A refusal the
 * composer owns — the live-insert branch budget, an invalid declared cast type
 * — throws here, before any SQL reaches the engine.
 */
export function composeCurrentViewProfile(
  handle: EngineTableHandle,
  overlay: EngineOverlay,
): ComposedCurrentViewProfile {
  const base: OverlayBase = overlay.base
  const composition: OverlayComposition = {
    viewName: viewNameForTableId(handle.id),
    base,
    state: foldOverlay(base, overlayOps(overlay)).state,
  }
  const relation = composeSourceSql(composition, {
    withRowIds: false,
    sanitizeCsv: false,
    withKey: false,
  })
  // The one piece of SQL this module owns: naming the composed relation so the
  // engine's own composers can address it exactly as they address a view.
  const cte = `WITH ${quotedIdentifier(CURRENT_VIEW_CTE)} AS (${relation}) `

  const specs: ProfileColumnSpec[] = composition.state.columns.map((column) => ({
    name: column.name,
    kind: classifyProfileColumnType(column.type),
  }))
  const aggregate = composeProfileBaseSql({ viewName: CURRENT_VIEW_CTE, columns: specs })
  const topK = specs
    .filter((spec) => spec.kind === 'categorical')
    .map((spec) => ({
      column: spec.name,
      sql: cte + composeProfileTopKSql({ viewName: CURRENT_VIEW_CTE, column: spec.name }),
    }))

  return {
    aggregate: { sql: cte + aggregate.sql },
    topK,
    specs,
    columns: composition.state.columns.map((column) => ({
      name: column.name,
      type: column.type,
    })),
  }
}

/**
 * One aggregate slot's value before a reader's rule applies. This is the Arrow
 * boundary (the vector's `get` is typed `unknown` by the library); every
 * consumer below narrows it — nothing reads a slot without a rule.
 */
type ProfileSlotValue = number | bigint | Iterable<unknown> | null | undefined

/** Read slot `index` of the single aggregate row (undefined when absent). */
function readSlot(batch: ArrowTableLike, index: number): ProfileSlotValue {
  const vector = batch.getChildAt(index)
  if (vector === null) return undefined
  return vector.get(0) as ProfileSlotValue
}

/** The engine's `readCount` rule: BIGINT (bigint or number) → safe non-negative. */
function readCount(value: unknown): number {
  const count = typeof value === 'bigint' ? Number(value) : value
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    throw new Error('profile aggregate returned an unexpected shape')
  }
  return count
}

/** The engine's `readStat` rule: finite JS number, else null (NULL/NaN/±Inf). */
function readStat(value: unknown): number | null {
  const stat = typeof value === 'bigint' ? Number(value) : value
  return typeof stat === 'number' && Number.isFinite(stat) ? stat : null
}

/** The engine's `readQuantiles` rule: the composer's fixed four-position list. */
function readQuantiles(value: unknown): EngineNumericColumnStats['quantiles'] {
  if (value === null || value === undefined) {
    return { p50: null, p90: null, p95: null, p99: null }
  }
  const list = Array.from(value as Iterable<unknown>)
  if (list.length !== 4) {
    throw new Error('profile quantile aggregate returned an unexpected shape')
  }
  return {
    p50: readStat(list[0]),
    p90: readStat(list[1]),
    p95: readStat(list[2]),
    p99: readStat(list[3]),
  }
}

/**
 * Read one categorical column's top-k rows (`value` text, `count` BIGINT), the
 * engine's rule: a non-text value means the composed `CAST(… AS VARCHAR)` did
 * not happen, so the run fails loudly rather than showing a fabricated label.
 */
function readTopK(batch: ArrowTableLike): EngineCategoricalTopKEntry[] {
  const values = batch.getChildAt(0)
  const counts = batch.getChildAt(1)
  if (values === null || counts === null) {
    throw new Error('profile top-k query returned an unexpected shape')
  }
  const entries: EngineCategoricalTopKEntry[] = []
  for (let row = 0; row < batch.numRows; row += 1) {
    const value: unknown = values.get(row)
    if (typeof value !== 'string') {
      throw new Error('profile top-k value was not rendered text')
    }
    entries.push({ value, count: readCount(counts.get(row)) })
  }
  return entries
}

/**
 * Turn one aggregate batch plus the top-k batches into the engine's profile
 * payload shape, so every existing display path (row count, badges, numeric
 * stats, quantile strip, top-k bars) renders an edited-view profile exactly as
 * it renders a base one.
 */
export function readCurrentViewProfile(
  composed: ComposedCurrentViewProfile,
  aggregateBatch: ArrowTableLike,
  topKBatches: readonly ArrowTableLike[],
): EngineDatasetProfile {
  if (aggregateBatch.numRows !== 1) {
    throw new Error('profile aggregate returned an unexpected shape')
  }
  const slot = (index: number): ProfileSlotValue => readSlot(aggregateBatch, index)
  const rowCount = readCount(slot(0))
  const offsets = composeProfileBaseSql({
    viewName: CURRENT_VIEW_CTE,
    columns: composed.specs,
  }).offsets

  const topKByColumn = new Map<string, ArrowTableLike>()
  composed.topK.forEach((statement, index) => {
    const batch = topKBatches[index]
    if (batch !== undefined) topKByColumn.set(statement.column, batch)
  })

  const columns: EngineProfileColumn[] = composed.specs.map((spec, index) => {
    const declared = composed.columns[index]
    const offset = offsets[index]!
    const nonNull = readCount(slot(offset + PROFILE_BASE_SLOT.nonNull))
    const column: EngineProfileColumn = {
      name: spec.name,
      type: declared?.type ?? '',
      kind: spec.kind,
      nullCount: rowCount - nonNull,
      distinctCount: readCount(slot(offset + PROFILE_BASE_SLOT.distinct)),
    }
    if (spec.kind === 'numeric') {
      column.numeric = {
        min: readStat(slot(offset + PROFILE_BASE_SLOT.min)),
        max: readStat(slot(offset + PROFILE_BASE_SLOT.max)),
        mean: readStat(slot(offset + PROFILE_BASE_SLOT.mean)),
        stddev: readStat(slot(offset + PROFILE_BASE_SLOT.stddev)),
        quantiles: readQuantiles(slot(offset + PROFILE_BASE_SLOT.quantiles)),
      }
    }
    if (spec.kind === 'categorical') {
      const batch = topKByColumn.get(spec.name)
      if (batch === undefined) {
        throw new Error('profile top-k batch was not delivered')
      }
      column.categorical = { topK: readTopK(batch) }
    }
    return column
  })

  return { rowCount, columns }
}

/** One statement executor — `engineClient.query(sql)`'s batch, injected. */
export type ProfileQuery = (sql: string) => Promise<ArrowTableLike>

/**
 * Run one edited-view profile: compose, execute the aggregate plus one bounded
 * top-k per categorical column (the engine's scan budget), read the payload.
 *
 * Deliberately sequential: the statements share the query lane's single
 * connection, and the caller's generation guard discards the whole tail if the
 * dataset is replaced mid-run.
 */
export async function loadCurrentViewProfile(
  handle: EngineTableHandle,
  overlay: EngineOverlay,
  query: ProfileQuery,
): Promise<EngineDatasetProfile> {
  const composed = composeCurrentViewProfile(handle, overlay)
  const aggregateBatch = await query(composed.aggregate.sql)
  const topKBatches: ArrowTableLike[] = []
  for (const statement of composed.topK) {
    topKBatches.push(await query(statement.sql))
  }
  return readCurrentViewProfile(composed, aggregateBatch, topKBatches)
}
