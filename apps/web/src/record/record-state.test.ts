// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { buildRecordTree } from './record-tree'
import type { RecordTreeNode } from './record-tree'
import {
  recordContextNeedsReload,
  recordContextShifted,
  reduceRecordInspector,
} from './record-state'
import type { RecordContext, RecordInspectorEvent, RecordInspectorState } from './record-state'

/**
 * m3-3/m4-3 unit tests for the inspector lifecycle + freshness policy. The
 * policy under test (pinned in `record-state.ts`): a query/schema epoch shift
 * CLOSES the open record — never re-resolves the position, never keeps a
 * stale snapshot; an overlay value-only change RELOADS the same logical row
 * (never paints the old snapshot as current while the refetch is pending).
 *
 * The transition tables below name every leg (`$name`) so a failure says which
 * shift/event regressed, not merely that some shift did.
 */

function context(overrides: Partial<RecordContext> = {}): RecordContext {
  return {
    sort: null,
    filters: [],
    totalRows: 12,
    overlayRevision: 0,
    schemaSignature: 'id\tBIGINT',
    rowKey: 'base:anchor#0',
    ...overrides,
  }
}

const TREE: RecordTreeNode = buildRecordTree({ columns: ['id'], cells: [1n] })

function openEvent(
  overrides: {
    rowIndex?: number
    token?: number
    tree?: RecordTreeNode
    context?: RecordContext
  } = {},
): Extract<RecordInspectorEvent, { type: 'opened' }> {
  return {
    type: 'opened',
    rowIndex: overrides.rowIndex ?? 0,
    token: overrides.token ?? 1,
    tree: overrides.tree ?? TREE,
    context: overrides.context ?? context(),
  }
}

function expectOpen(state: RecordInspectorState): Extract<RecordInspectorState, { kind: 'open' }> {
  if (state.kind !== 'open') throw new Error(`expected open, got ${state.kind}`)
  return state
}

describe('reduceRecordInspector — open lifecycle', () => {
  it('opens: the state carries the row index, guard token, tree, and open context', () => {
    const state = reduceRecordInspector({ kind: 'closed' }, openEvent({ rowIndex: 3, token: 7 }))
    const open = expectOpen(state)
    expect(open.rowIndex).toBe(3)
    expect(open.token).toBe(7)
    expect(open.tree).toBe(TREE)
    expect(open.context).toEqual(context())
  })

  it('switching rows replaces the whole open record (new row, new token, fresh tree)', () => {
    const first = reduceRecordInspector({ kind: 'closed' }, openEvent({ rowIndex: 0, token: 1 }))
    const second = reduceRecordInspector(
      first,
      openEvent({ rowIndex: 2, token: 2, tree: buildRecordTree({ columns: ['id'], cells: [3n] }) }),
    )
    const open = expectOpen(second)
    expect(open.rowIndex).toBe(2)
    expect(open.token).toBe(2)
    expect(open.tree.children[0]?.summary).toBe('3')
  })

  it.each<{
    name: string
    start: RecordInspectorState
    event: RecordInspectorEvent
  }>([
    {
      // The stale record never survives as if current (pinned policy).
      name: 'user close → closed',
      start: reduceRecordInspector({ kind: 'closed' }, openEvent()),
      event: { type: 'closed' },
    },
    {
      // The stale record never survives as if current (pinned policy).
      name: 'epoch shift → closed',
      start: reduceRecordInspector({ kind: 'closed' }, openEvent()),
      event: { type: 'epoch-shifted' },
    },
    {
      // Inert, not an error: a shift with no record open has nothing to close.
      name: 'epoch shift on a closed inspector stays closed',
      start: { kind: 'closed' },
      event: { type: 'epoch-shifted' },
    },
  ])('closes to the closed state: $name', ({ start, event }) => {
    expect(reduceRecordInspector(start, event)).toEqual({ kind: 'closed' })
  })
})

describe('recordContextShifted — the freshness predicate', () => {
  const SORT_ASC = { column: 'id', direction: 'asc' } as const
  const FILTERS = [
    { column: 'kind', predicate: "= 'alpha'" },
    { column: 'score', predicate: '> 5' },
  ]
  const REORDERED_FILTERS = [
    { column: 'score', predicate: '> 5' },
    { column: 'kind', predicate: "= 'alpha'" },
  ]

  it.each<{
    name: string
    opened: RecordContext
    current: RecordContext
    shifted: boolean
  }>([
    {
      // Fresh array/object identities for the same query are NOT a shift.
      name: 'false when nothing changed (even with fresh array/object identities)',
      opened: context({ sort: SORT_ASC, filters: FILTERS }),
      current: context({ sort: SORT_ASC, filters: FILTERS }),
      shifted: false,
    },
    {
      name: 'true when the sort flips direction (asc → desc)',
      opened: context({ sort: SORT_ASC }),
      current: context({ sort: { column: 'id', direction: 'desc' } }),
      shifted: true,
    },
    {
      name: 'true when the sort changes column',
      opened: context({ sort: SORT_ASC }),
      current: context({ sort: { column: 'kind', direction: 'asc' } }),
      shifted: true,
    },
    {
      name: 'true when the sort disappears',
      opened: context({ sort: SORT_ASC }),
      current: context(),
      shifted: true,
    },
    {
      name: 'true when a sort appears',
      opened: context(),
      current: context({ sort: SORT_ASC }),
      shifted: true,
    },
    {
      name: 'true when a filter appears',
      opened: context(),
      current: context({ filters: [{ column: 'kind', predicate: "= 'alpha'" }] }),
      shifted: true,
    },
    {
      name: 'true when a filter disappears',
      opened: context({ filters: [{ column: 'kind', predicate: "= 'alpha'" }] }),
      current: context(),
      shifted: true,
    },
    {
      name: 'true when a filter predicate text changes',
      opened: context({ filters: [{ column: 'kind', predicate: "= 'alpha'" }] }),
      current: context({ filters: [{ column: 'kind', predicate: "= 'beta'" }] }),
      shifted: true,
    },
    {
      // AND-composition is order-sensitive: a reordered list is a different query.
      name: 'true when filters reorder',
      opened: context({ filters: FILTERS }),
      current: context({ filters: REORDERED_FILTERS }),
      shifted: true,
    },
    {
      name: 'true when the total row count changed under the same query state',
      opened: context(),
      current: context({ totalRows: 11 }),
      shifted: true,
    },
    {
      name: 'true when the effective schema signature changed (rename/cast, m4-3)',
      opened: context(),
      current: context({ schemaSignature: 'id\tBIGINT\nname\tVARCHAR' }),
      shifted: true,
    },
    {
      name: 'false for an overlay-revision-only change (that is a reload, not a shift)',
      opened: context(),
      current: context({ overlayRevision: 3 }),
      shifted: false,
    },
  ])('is $name', ({ opened, current, shifted }) => {
    expect(recordContextShifted(opened, current)).toBe(shifted)
  })
})

describe('recordContextNeedsReload — the value-only freshness predicate (m4-3)', () => {
  it.each<{ name: string; current: RecordContext; needsReload: boolean }>([
    {
      name: 'is true for an overlay-revision change with the same query state and schema',
      current: context({ overlayRevision: 2 }),
      needsReload: true,
    },
    { name: 'is false when nothing changed', current: context(), needsReload: false },
    {
      // Close wins over reload: a structural shift is never a value-only reload.
      name: 'is false when the change is a structural shift (schema signature)',
      current: context({ overlayRevision: 2, schemaSignature: 'id\tVARCHAR' }),
      needsReload: false,
    },
    {
      name: 'is false when the change is a structural shift (total row count)',
      current: context({ overlayRevision: 2, totalRows: 99 }),
      needsReload: false,
    },
  ])('$name', ({ current, needsReload }) => {
    expect(recordContextNeedsReload(context(), current)).toBe(needsReload)
  })
})

describe('reduceRecordInspector — reloaded event (m4-3)', () => {
  it('advances the snapshot and context without changing row/token/expansion surface', () => {
    const opened = reduceRecordInspector({ kind: 'closed' }, openEvent({ rowIndex: 3, token: 7 }))
    const tree = buildRecordTree({ columns: ['id'], cells: [9n] })
    const reloaded = reduceRecordInspector(opened, {
      type: 'reloaded',
      tree,
      context: context({ overlayRevision: 1 }),
    })
    const open = expectOpen(reloaded)
    expect(open.rowIndex).toBe(3)
    expect(open.token).toBe(7)
    expect(open.tree).toBe(tree)
    expect(open.context.overlayRevision).toBe(1)
  })

  it('a late reload over a closed state is inert (never resurrects a record)', () => {
    const closed = reduceRecordInspector({ kind: 'closed' }, { type: 'closed' })
    expect(
      reduceRecordInspector(closed, { type: 'reloaded', tree: TREE, context: context() }),
    ).toEqual({ kind: 'closed' })
  })
})
