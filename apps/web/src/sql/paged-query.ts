// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Pure paging logic for the SQL editor + result pane (m2-4) — extracted from
 * the component so it is unit-testable in Node (the repo's testing
 * convention: thin components over tested pure modules, like m2-3's
 * `query-state.ts`).
 *
 * Why web-side SQL composition: the engine's `query()` op sends SQL verbatim
 * and has no wire-level limit/offset, and this task must not change the
 * engine (`packages/**` is out of scope). Paging is therefore a *wrap*: the
 * user's statement becomes a subquery of a composer-owned outer
 * `LIMIT/OFFSET`:
 *
 *   SELECT * FROM (<user sql>) AS _assay_page LIMIT <limit> OFFSET <offset>
 *
 * `limit`/`offset` and the alias are composer-owned integers/identifiers —
 * never user content — so the wrap itself adds no injection surface. The
 * user's SQL is engine-SQL *text*: running it is the feature. Trailing
 * semicolons/whitespace are stripped first (a trailing `;` inside the wrap
 * is a syntax error). A multi-statement string cannot be detected here —
 * the wrap composes mechanically and DuckDB rejects it at run time; that
 * error surfaces readably in the pane like any other engine error.
 *
 * Security posture (ADR 0007 spirit): user SQL and result cells are
 * untrusted *content* — they are executed only as SQL by the engine (which
 * is the point) and rendered only as text. Nothing here is ever
 * interpreted as HTML/script, and no result cell is ever re-executed.
 */

import type { ArrowTableLike } from '../grid/provider'
import { parseDuckDbType } from '../schema/parseType'
import type { DuckDbType } from '../schema/parseType'

/**
 * Rows per result page — sized so one page always fits inside the engine's
 * single transported Arrow record batch (DuckDB streams ~2048-row batches),
 * keeping `hasMore` false and the pane DOM bounded to one page.
 */
export const SQL_PAGE_SIZE = 50

/** The composer-owned alias of the wrapped subquery (never user content). */
const PAGE_SUBQUERY_ALIAS = '_assay_page'

/** A requested page over the user's statement. */
export interface SqlPageSpec {
  /** Page size — `SQL_PAGE_SIZE` in the UI; parameterized for tests. */
  readonly limit: number
  /** Zero-based first row of the page. */
  readonly offset: number
}

/** Discriminated result of composing a page query. */
export type ComposedPageQuery =
  { readonly ok: true; readonly sql: string } | { readonly ok: false; readonly reason: string }

/**
 * Strip trailing whitespace and semicolons so the statement can be wrapped.
 * Only trailing characters are touched, so a `;` inside a string literal is
 * preserved unless the statement actually ends with it (in which case it is
 * a statement terminator, not content).
 */
export function stripTrailingStatementTerminator(sql: string): string {
  return sql.replace(/[\s;]+$/u, '')
}

/**
 * Wrap the user's statement for one page, or explain why it cannot be run.
 * The composition is mechanical: whatever SQL remains after terminator
 * stripping becomes the subquery (multi-statement strings are rejected by
 * the engine at run time — see the module comment).
 */
export function composePageQuery(userSql: string, page: SqlPageSpec): ComposedPageQuery {
  const inner = stripTrailingStatementTerminator(userSql)
  if (inner === '') return { ok: false, reason: 'Enter a SQL query to run.' }
  if (!Number.isSafeInteger(page.limit) || page.limit <= 0) {
    return {
      ok: false,
      reason: `page size must be a positive integer (got ${String(page.limit)})`,
    }
  }
  if (!Number.isSafeInteger(page.offset) || page.offset < 0) {
    return {
      ok: false,
      reason: `page offset must be a non-negative integer (got ${String(page.offset)})`,
    }
  }
  return {
    ok: true,
    sql: `SELECT * FROM (${inner}) AS ${PAGE_SUBQUERY_ALIAS} LIMIT ${String(page.limit)} OFFSET ${String(page.offset)}`,
  }
}

/**
 * The slice of an Arrow **field type** the pane reads. Structural on purpose:
 * `apache-arrow` stays out of this app's dependency tree (see
 * `grid/provider.ts`), and the real `Table`'s `schema.fields[i].type`
 * satisfies this shape. Every property is optional because a fake batch (and
 * a future Arrow version) may omit it — a type the mapping cannot read is
 * simply "no declared type".
 */
export interface ArrowTypeLike {
  /** Arrow's `Type` enum value (the IPC-stable wire value, not the TS enum name). */
  readonly typeId?: number | null
  /** `TimeUnit` for `Time`/`Timestamp` (`0` second … `3` nanosecond). */
  readonly unit?: number | null
  /** `Timestamp` timezone, e.g. `UTC` for a TIMESTAMPTZ result field. */
  readonly timezone?: string | null
  /** `Decimal` precision / scale. */
  readonly precision?: number | null
  readonly scale?: number | null
  /** `FixedSizeBinary` width in bytes. */
  readonly stride?: number | null
  /** Declared children: struct/union fields, list element, map `entries` struct. */
  readonly children?: readonly ArrowFieldLike[] | null
}

/** The slice of an Arrow schema field the pane reads (name + declared type). */
export interface ArrowFieldLike {
  readonly name?: string | null
  readonly type?: ArrowTypeLike | null
}

/** The slice of an Arrow batch schema the pane needs (headers + result types). */
export interface QueryBatchLike extends ArrowTableLike {
  /** Real Arrow `Table`s satisfy this (`schema.fields[i].name` / `.type`). */
  readonly schema: { readonly fields: readonly ArrowFieldLike[] }
}

/**
 * Column header names from the Arrow schema, positional and total: a missing
 * or empty field name falls back to `column_<n>` so the pane can always
 * render a header row (never throws into the render path).
 */
export function resultColumnNames(batch: QueryBatchLike): string[] {
  const names: string[] = []
  for (let index = 0; index < batch.numCols; index += 1) {
    const name = batch.schema.fields[index]?.name ?? ''
    names.push(name !== '' ? name : `column_${String(index + 1)}`)
  }
  return names
}

/**
 * Arrow's `Type` enum values, as measured on the delivery engine (DuckDB-WASM
 * 1.32.0 → Arrow 17) in the R-5 probe record §5. These are the IPC wire values
 * (stable across Arrow versions), not the runtime enum's negative variants.
 */
const ARROW_TYPE_DECIMAL = 7
const ARROW_TYPE_DATE = 8
const ARROW_TYPE_TIME = 9
const ARROW_TYPE_TIMESTAMP = 10
const ARROW_TYPE_LIST = 12
const ARROW_TYPE_STRUCT = 13
const ARROW_TYPE_UNION = 14
const ARROW_TYPE_FIXED_SIZE_BINARY = 15
const ARROW_TYPE_FIXED_SIZE_LIST = 16
const ARROW_TYPE_MAP = 17

/** Arrow's `TimeUnit` enum values. */
const ARROW_UNIT_SECOND = 0
const ARROW_UNIT_MILLISECOND = 1
const ARROW_UNIT_MICROSECOND = 2
const ARROW_UNIT_NANOSECOND = 3

/** Recursion bound for hostile/exotic type trees (the mapping is total). */
const MAX_ARROW_TYPE_DEPTH = 8

/** Quotes one DuckDB type field name (doubled `"` is the grammar's escape). */
function quoteTypeName(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

/** The `Time64<MICROSECOND>` → `TIME` rule (TIME WITH TIME ZONE is identical). */
function timeLabel(type: ArrowTypeLike): string | null {
  // `TIME WITH TIME ZONE` is indistinguishable from `TIME` at the Arrow schema
  // level (both Time64<MICROSECOND>) — harmless, same display family. A non-µs
  // unit is never delivered by the engine, so it stays unmapped rather than
  // guessed (its payload would read as a different instant).
  return type.unit === ARROW_UNIT_MICROSECOND ? 'TIME' : null
}

/** The timestamp-unit → label rule, including the `TIMESTAMP_NS` raw class. */
function timestampLabel(type: ArrowTypeLike): string | null {
  if (typeof type.timezone === 'string' && type.timezone !== '') {
    // DuckDB's TIMESTAMP WITH TIME ZONE arrives as µs UTC — the ONLY shape the
    // R-5 probe measured. A zoned timestamp in any other unit is unmapped rather
    // than guessed: the scalar renderer would otherwise show a plausible but
    // wrong instant (review finding, 2026-11-29).
    return type.unit === ARROW_UNIT_MICROSECOND ? 'TIMESTAMP WITH TIME ZONE' : null
  }
  if (type.unit === ARROW_UNIT_SECOND) return 'TIMESTAMP_S'
  if (type.unit === ARROW_UNIT_MILLISECOND) return 'TIMESTAMP_MS'
  if (type.unit === ARROW_UNIT_MICROSECOND) return 'TIMESTAMP'
  // TIMESTAMP_NS: labelled, and therefore (by the scalar contract) raw on
  // every surface — its declared precision cannot survive the projection.
  if (type.unit === ARROW_UNIT_NANOSECOND) return 'TIMESTAMP_NS'
  return null
}

/** The decimal rule: `Decimal[p,s]` → `DECIMAL(p,s)` (`HUGEINT` ⇒ (38,0)). */
function decimalLabel(type: ArrowTypeLike): string | null {
  // `HUGEINT` arrives as `Decimal[38e0]` and maps to `DECIMAL(38,0)`, the same
  // exact digits through `decimal.ts`'s unscaled+scale decode.
  if (typeof type.precision !== 'number' || typeof type.scale !== 'number') return null
  if (!Number.isInteger(type.precision) || !Number.isInteger(type.scale)) return null
  // DuckDB's own bounds: a label outside them is not a type this engine can
  // produce, so emitting one would either throw in the parser or render a
  // fabricated precision (review finding, 2026-11-29).
  if (type.precision < 1 || type.precision > 38) return null
  if (type.scale < 0 || type.scale > type.precision) return null
  return `DECIMAL(${String(type.precision)},${String(type.scale)})`
}

/** The list rule: `T[]` when the element type maps, else unmapped. */
function listLabel(type: ArrowTypeLike, depth: number): string | null {
  const element = duckDbLabelForArrowType(type.children?.[0]?.type, depth + 1)
  return element === null ? null : `${element}[]`
}

/**
 * The map rule (contract §3.2): Arrow's Map child is the `entries` struct
 * carrying the `key`/`value` fields. Only the value label decides whether the
 * map is typed at all — keys render as keys and are never typed leaves, so the
 * key label is needed only to keep the parsed shape well-formed.
 */
function mapLabel(type: ArrowTypeLike, depth: number): string | null {
  const entries = type.children?.[0]?.type?.children ?? []
  const key = entries.find((child) => child.name === 'key')
  const value = entries.find((child) => child.name === 'value')
  const valueLabel = duckDbLabelForArrowType(value?.type, depth + 1)
  if (valueLabel === null) return null
  // The key label can never be invented. The previous `?? 'VARCHAR'` would hand
  // the parser a MAP whose key type was guessed, contradicting §5.4's no-guess
  // rule and risking VARCHAR semantics applied to keys that are not VARCHAR
  // (review finding, 2026-11-29: a wrong label is worse than no label).
  const keyLabel = duckDbLabelForArrowType(key?.type, depth + 1)
  if (keyLabel === null) return null
  return `MAP(${keyLabel}, ${valueLabel})`
}

/**
 * Map one Arrow field type to the app's DuckDB-label vocabulary — the measured
 * crosswalk in the R-5 contract §5.3 — or `null` when the type is unmapped or
 * ambiguous. `null` means "no declared type": the cell keeps today's raw
 * render. Nothing here infers a type from the payload, and nothing invents a
 * "close enough" label for an unknown type (§5.4).
 */
function duckDbLabelForArrowType(
  type: ArrowTypeLike | null | undefined,
  depth: number,
): string | null {
  if (type === null || type === undefined || depth > MAX_ARROW_TYPE_DEPTH) return null
  switch (type.typeId) {
    case ARROW_TYPE_DATE:
      // Date32<DAY> (and the never-delivered Date64<MILLISECOND>) are both the
      // scalar contract's `date` display family.
      return 'DATE'
    case ARROW_TYPE_TIME:
      return timeLabel(type)
    case ARROW_TYPE_TIMESTAMP:
      return timestampLabel(type)
    case ARROW_TYPE_DECIMAL:
      return decimalLabel(type)
    case ARROW_TYPE_FIXED_SIZE_BINARY:
      // `UHUGEINT` arrives as FixedSizeBinary(16); any other width is unmapped.
      return type.stride === 16 ? 'UHUGEINT' : null
    case ARROW_TYPE_LIST:
    case ARROW_TYPE_FIXED_SIZE_LIST:
      return listLabel(type, depth)
    case ARROW_TYPE_STRUCT:
      return namedChildrenLabel('STRUCT', type, depth)
    case ARROW_TYPE_UNION:
      return namedChildrenLabel('UNION', type, depth)
    case ARROW_TYPE_MAP:
      return mapLabel(type, depth)
    default:
      // Anything unmapped (Int64, Float64, Utf8, Bool, Binary, Interval,
      // UUID-as-Utf8, …) is not temporal or decimal here: raw, which is exactly
      // what it renders today.
      return null
  }
}

/**
 * `STRUCT("name" T, …)` / `UNION("tag" T, …)` labels. A child whose type is
 * unmapped is **omitted**, so that position simply stays type-blind (raw) —
 * omitting is the only total, non-guessing option (a placeholder label would
 * not be a DuckDB type). No mapped children ⇒ the container itself is
 * unlabelled.
 */
function namedChildrenLabel(
  keyword: 'STRUCT' | 'UNION',
  type: ArrowTypeLike,
  depth: number,
): string | null {
  const parts: string[] = []
  for (const child of type.children ?? []) {
    const childLabel = duckDbLabelForArrowType(child.type, depth + 1)
    if (childLabel === null) continue
    parts.push(`${quoteTypeName(child.name ?? '')} ${childLabel}`)
  }
  return parts.length === 0 ? null : `${keyword}(${parts.join(', ')})`
}

/** Parses one result field's declared Arrow type; any failure is "no type". */
function parsedTypeForField(field: ArrowFieldLike | undefined): DuckDbType | null {
  try {
    const label = duckDbLabelForArrowType(field?.type, 0)
    return label === null ? null : parseDuckDbType(label)
  } catch {
    // Fail-soft (contract §3.3): a field whose declared type cannot be read is
    // simply "no declared type" — the cell keeps its raw render, never a throw.
    return null
  }
}

/**
 * Declared result types, one parsed `DuckDbType` (or `null`) per column
 * position — the typed sibling of `resultColumnNames` (R-5 / WF-O2 contract
 * §5.3). The type comes from the Arrow field the pane already holds (the
 * effect's own field type is the only authority: never the base table, never a
 * re-query, never the payload's bytes), so computed expressions, function
 * results and aliases are typed exactly like base columns. Total: a missing
 * field, an unmapped/ambiguous Arrow type or an unreadable field is `null`,
 * which the formatter treats as "no declared type" (raw render).
 */
export function resultColumnTypes(batch: QueryBatchLike): (DuckDbType | null)[] {
  const types: (DuckDbType | null)[] = []
  for (let index = 0; index < batch.numCols; index += 1) {
    types.push(parsedTypeForField(batch.schema.fields[index]))
  }
  return types
}

/**
 * The declared type of a union value's **live member**, or `null` when the
 * delivered union does not decide one (R-5 / WF-O2 contract §7.5).
 *
 * The engine narrows a union to the member it actually carries — the R-5 probe
 * record §5 measured `UNION(a DATE, b TIMESTAMP)` arriving as the declared
 * `UNION(a DATE)` with the member's bare payload — so a **single-member**
 * declared union identifies the member type, and the value may render by that
 * member's scalar rules. A union with zero or two-plus members carries no tag
 * in the delivered payload (the projection hands over the member value alone),
 * and choosing a member from the payload's shape would be exactly the guess
 * §3.3/§5.4 forbid — the answer is `null`, i.e. raw.
 *
 * One level only: a member that is itself a union is equally untagged and
 * stays undecided rather than resolved from an assumption.
 */
export function unionMemberType(type: DuckDbType | null): DuckDbType | null {
  if (type === null || type.kind !== 'union') return null
  const members = type.fields
  if (members.length !== 1) return null
  const member = members[0]?.type ?? null
  if (member === null || member.kind === 'union') return null
  return member
}

/**
 * The parsed type a SQL result cell renders under: a union's decided live
 * member type (see `unionMemberType`) when one exists, else the field's own
 * declared type — unchanged. Never a new label: the member type comes from the
 * same parsed tree the field declared (§5.4's only authority).
 */
export function resultDisplayType(type: DuckDbType | null): DuckDbType | null {
  return unionMemberType(type) ?? type
}

/** What the pane shows for one delivered page. */
export interface PageSummary {
  /** A previous page exists (the pane offers "back"). */
  readonly hasPrev: boolean
  /** The page came back empty — the result set has no rows here. */
  readonly isEmpty: boolean
  /**
   * Fewer rows than the page size ⇒ the result set is exhausted; "next" is
   * not offered. (A full page may still be the last one — one extra empty
   * page past the end is the honest cost of not knowing the total without a
   * second count query per page.)
   */
  readonly isFinalPage: boolean
  /** Human-readable range, e.g. `rows 51–100` (or `no rows`). */
  readonly label: string
}

/** Paging math for one delivered page (pure — unit-pinned). */
export function summarizePage(offset: number, pageSize: number, rowsInPage: number): PageSummary {
  const isEmpty = rowsInPage === 0
  return {
    hasPrev: offset > 0,
    isEmpty,
    isFinalPage: rowsInPage < pageSize,
    label: isEmpty ? 'no rows' : `rows ${String(offset + 1)}–${String(offset + rowsInPage)}`,
  }
}
