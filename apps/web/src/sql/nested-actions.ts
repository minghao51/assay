// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Intent-level nested-data actions (m3-5) — the wiring layer between the two
 * click surfaces (m1-6 schema tree, m1-5 grid headers) and m3-4's pure SQL
 * composer.
 *
 * A surface never composes SQL itself: it emits a `NestedAction` describing
 * *what* the user wants ("flatten column meta", "extract path deep.a.b.c"),
 * and this module dispatches that intent through `nested-compose.ts` against
 * the app's parsed schema (`EngineColumnSchema` type strings parsed by
 * `schema/parseType.ts`) and the SQL-facing view name. The composed SQL is
 * then handed to the m2-4 SQL editor and executed there, so the user always
 * sees the statement that ran.
 *
 * Composition failures (`ComposedSql` `ok:false` — degenerate schema shapes
 * the UI's action gating cannot fully rule out, e.g. a zero-field STRUCT
 * column) are returned, never swallowed: the caller must surface `reason` as
 * a readable message. Security posture is inherited from the composer: every
 * identifier passes the engine's `quotedIdentifier`, path field names enter
 * as escaped single-quoted literals — hostile names stay in SQL context.
 * An action kind the dispatcher does not know is refused with a reason rather
 * than composed, so a stale switch can never surface as a crash.
 */

import { explodeColumnSql, flattenColumnSql, pathExtractSql } from './nested-compose'
import type { ComposedSql, NestedColumnSpec, PathSegment } from './nested-compose'

/** One one-click nested operation, emitted by a schema-tree node or a grid header. */
export type NestedAction =
  | { readonly kind: 'flatten'; readonly column: string }
  | { readonly kind: 'explode'; readonly column: string }
  | { readonly kind: 'extract'; readonly path: readonly PathSegment[] }

/**
 * Compose the SQL for an action, or explain why it cannot be composed
 * (the reason must be surfaced, never dropped — see module comment).
 */
export function composeNestedAction(
  viewName: string,
  columns: readonly NestedColumnSpec[],
  action: NestedAction,
): ComposedSql {
  switch (action.kind) {
    case 'flatten':
      return flattenColumnSql(viewName, columns, action.column)
    case 'explode':
      return explodeColumnSql(viewName, columns, action.column)
    case 'extract':
      return pathExtractSql(viewName, action.path)
    default: {
      // Exhaustiveness guard: `never` makes a newly added action kind a
      // compile error here, and the runtime branch keeps a stale switch from
      // returning `undefined` into the App's `.ok` read (a click-handler crash).
      // `unknownKind` is `never` only to the type checker — at run time it is the
      // unhandled action object — so its kind is read back through the union to
      // name it in the reason.
      const unknownKind: never = action
      return {
        ok: false,
        reason: `unknown nested action ${String((unknownKind as NestedAction).kind)}`,
      }
    }
  }
}

/** Short visible verb rendered on an action button. */
export function nestedActionVerb(action: NestedAction): string {
  switch (action.kind) {
    case 'flatten':
      return 'Flatten'
    case 'explode':
      return 'Explode'
    case 'extract':
      return 'Extract path'
  }
}

/**
 * Full accessible name (and `title`) of an action button: announces what the
 * action does and on what — "Flatten struct column meta", "Extract path
 * deep.a.b.c". Purely display text (field names are untrusted content and
 * render as text only, ADR 0007 spirit).
 */
export function nestedActionLabel(action: NestedAction): string {
  switch (action.kind) {
    case 'flatten':
      return `Flatten struct column ${action.column}`
    case 'explode':
      return `Explode list column ${action.column}`
    case 'extract':
      return `Extract path ${action.path.join('.')}`
  }
}
