// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { parseDuckDbType } from '../schema/parseType'
import { composeNestedAction, nestedActionLabel, nestedActionVerb } from './nested-actions'
import type { NestedAction } from './nested-actions'
import { explodeColumnSql, flattenColumnSql, pathExtractSql } from './nested-compose'
import type { NestedColumnSpec } from './nested-compose'

/**
 * Pins for the m3-5 action dispatch: the schema tree and grid headers emit a
 * `NestedAction`, and this module must dispatch it to the right m3-4
 * composer with the action's own arguments intact — *a surface never composes
 * SQL itself*, it only states the intent.
 *
 * The composed SQL is pinned byte-exactly (CLI-verified) in
 * `nested-compose.test.ts`, next to the semantics it derives from. Restating
 * those bytes here would test the composer twice; what this file pins is the
 * routing layer: each action kind reaches its own composer (wrong-composer
 * and dropped-column/path bugs fail loudly), a composer rejection comes back
 * unchanged instead of becoming a silent no-op, and every action carries an
 * accessible name and a short verb.
 */

/** The SQL-facing view name the surfaces compose against. */
const VIEW = 'assay_t1'

/** The exact DESCRIBE shape DuckDB 1.5.5 reports for fixtures/jsonl/nested.jsonl
 * (restated from nested-compose.test.ts — the dispatch must compose against the
 * full column list, e.g. for flatten's alias-collision guard). */
const NESTED_JSONL_COLUMNS: readonly NestedColumnSpec[] = [
  { name: 'id', type: parseDuckDbType('BIGINT') },
  { name: 'kind', type: parseDuckDbType('VARCHAR') },
  { name: 'label', type: parseDuckDbType('VARCHAR') },
  { name: 'score', type: parseDuckDbType('BIGINT') },
  { name: 'deep', type: parseDuckDbType('STRUCT(a STRUCT(b STRUCT(c HUGEINT)))') },
  { name: 'meta', type: parseDuckDbType('STRUCT(src VARCHAR, ver BIGINT)') },
  { name: 'tags', type: parseDuckDbType('VARCHAR[]') },
  { name: 'events', type: parseDuckDbType('STRUCT("at" TIMESTAMP, ok BOOLEAN)[]') },
  { name: 'hole', type: parseDuckDbType('JSON') },
  { name: 'weird "quoted" key', type: parseDuckDbType('BIGINT') },
]

/** The actions the surfaces emit, named so each case can be paired below. */
const flattenMeta = { kind: 'flatten', column: 'meta' } as const
const explodeTags = { kind: 'explode', column: 'tags' } as const
const extractDeep = { kind: 'extract', path: ['deep', 'a', 'b', 'c'] } as const
const extractHostilePath = { kind: 'extract', path: ['weird "quoted" key'] } as const

/**
 * One dispatch case: the action a surface emits, paired with the answer the
 * matching composer gives for *that action's own arguments*. Routing a kind to
 * the wrong composer, or dropping `action.column`/`action.path`, makes the two
 * sides differ.
 */
const routingCases = [
  {
    label: 'flatten on a struct column',
    action: flattenMeta,
    expected: flattenColumnSql(VIEW, NESTED_JSONL_COLUMNS, flattenMeta.column),
  },
  {
    label: 'explode on a list column',
    action: explodeTags,
    expected: explodeColumnSql(VIEW, NESTED_JSONL_COLUMNS, explodeTags.column),
  },
  {
    label: 'extract on a struct field chain',
    action: extractDeep,
    expected: pathExtractSql(VIEW, extractDeep.path),
  },
  {
    // The hostile fixture key stays exercised *through the dispatcher* — as a
    // path head it reaches the composer's identifier context unchanged.
    label: 'extract with the hostile fixture key as the path head',
    action: extractHostilePath,
    expected: pathExtractSql(VIEW, extractHostilePath.path),
  },
]

describe('composeNestedAction — dispatch to the m3-4 composer', () => {
  it.each(routingCases)(
    'dispatches $label to its composer with the arguments intact',
    ({ action, expected }) => {
      // The paired composer must actually accept these inputs — otherwise the
      // equality below could hold trivially for two identical rejections.
      expect(expected.ok).toBe(true)
      expect(composeNestedAction(VIEW, NESTED_JSONL_COLUMNS, action)).toEqual(expected)
    },
  )

  it('emits the composer’s exact SQL for the common flatten action', () => {
    // The table above proves ROUTING by pairing each action with its composer,
    // and `nested-compose.test.ts` pins every composer's bytes. This one
    // literal keeps the dispatcher's own output anchored to a real statement,
    // so a future change to both sides at once cannot hide behind the pairing.
    expect(composeNestedAction(VIEW, NESTED_JSONL_COLUMNS, flattenMeta)).toEqual({
      ok: true,
      sql:
        'SELECT "id", "kind", "label", "score", "deep", "tags", "events", "hole", ' +
        '"weird ""quoted"" key", ' +
        '"meta"."src" AS "meta.src", "meta"."ver" AS "meta.ver" FROM "assay_t1"',
    })
  })

  it('surfaces composer rejections as ok:false reasons — never a silent no-op', () => {
    // A UI gating bug could emit an action the composer rejects (e.g. flatten
    // on a zero-field struct root — the one shape the tree gating cannot see
    // past). The reason must reach the caller so it can render, not vanish:
    // the dispatch hands the composer's rejection back unchanged.
    const emptyStruct: readonly NestedColumnSpec[] = [
      { name: 'e', type: parseDuckDbType('STRUCT()') },
    ]
    const rejected = flattenColumnSql(VIEW, emptyStruct, 'e')
    expect(rejected).toEqual({ ok: false, reason: 'column "e" has no fields to flatten' })
    expect(composeNestedAction(VIEW, emptyStruct, { kind: 'flatten', column: 'e' })).toEqual(
      rejected,
    )
  })

  it('refuses an unknown action kind with a reason instead of returning undefined', () => {
    // Simulates an action kind added to the `NestedAction` union but not to the
    // dispatcher's switch (the cast is the whole point: no current kind reaches
    // the default branch). Without the guard the function falls off the switch,
    // returns `undefined`, and App.tsx's click handler reads `.ok` of it — a
    // TypeError in the pane instead of the message this reason renders.
    // Compile-time exhaustiveness is the guard's `never` assignment, checked by
    // the build rather than by this test; this test pins the RUNTIME half.
    const unknownKind = { kind: 'fold', column: 'meta' } as unknown as NestedAction
    const result = composeNestedAction(VIEW, NESTED_JSONL_COLUMNS, unknownKind)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('an unknown action kind must not compose SQL')
    expect(result.reason).toBe('unknown nested action fold')
  })
})

describe('action labels — accessible names and visible verbs', () => {
  it('announces operation and target', () => {
    expect(nestedActionLabel({ kind: 'flatten', column: 'meta' })).toBe(
      'Flatten struct column meta',
    )
    expect(nestedActionLabel({ kind: 'explode', column: 'tags' })).toBe('Explode list column tags')
    expect(nestedActionLabel({ kind: 'extract', path: ['deep', 'a', 'b', 'c'] })).toBe(
      'Extract path deep.a.b.c',
    )
  })

  it('renders short visible verbs', () => {
    expect(nestedActionVerb({ kind: 'flatten', column: 'meta' })).toBe('Flatten')
    expect(nestedActionVerb({ kind: 'explode', column: 'tags' })).toBe('Explode')
    expect(nestedActionVerb({ kind: 'extract', path: ['meta', 'src'] })).toBe('Extract path')
  })
})
