// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { EditOp } from '@assay/domain'
import { baseRowId, insertRowId } from '@assay/domain'
import { countOpsByKind, pendingChangesSummary } from './op-summary'

const BASE_ANCHOR = 'fv-1-2'
const OVERLAY_ANCHOR = 'ov-1'

const setCell: EditOp = {
  kind: 'cell-set',
  rowId: baseRowId(BASE_ANCHOR, 0),
  column: 'income',
  value: { kind: 'number', value: 1 },
}
const revertCell: EditOp = {
  kind: 'cell-revert',
  rowId: baseRowId(BASE_ANCHOR, 0),
  column: 'income',
}
const rename: EditOp = { kind: 'column-rename', from: 'a', to: 'b' }
const cast: EditOp = { kind: 'column-cast', column: 'b', targetType: 'DOUBLE' }
const insert: EditOp = {
  kind: 'row-insert',
  rowId: insertRowId(OVERLAY_ANCHOR, 0),
  position: { kind: 'end' },
  values: new Map(),
}
const deleteRow: EditOp = { kind: 'row-delete', rowId: baseRowId(BASE_ANCHOR, 1) }
const restoreRow: EditOp = { kind: 'row-restore', rowId: baseRowId(BASE_ANCHOR, 1) }
/** CO-4: undoing a row this session inserted (the domain's `uninsertRow`). */
const uninsert: EditOp = { kind: 'row-uninsert', rowId: insertRowId(OVERLAY_ANCHOR, 0) }

describe('pendingChangesSummary — deterministic, kind-only (no dataset content)', () => {
  const rows: readonly {
    readonly name: string
    readonly ops: readonly EditOp[]
    readonly expected: string
  }[] = [
    {
      name: 'reports no pending changes for an empty list',
      ops: [],
      expected: 'No pending changes.',
    },
    {
      name: 'singularizes one change',
      ops: [setCell],
      expected: '1 pending change: 1 cell edit.',
    },
    {
      // Fixed order: cell ops → row ops → column ops (never object order).
      name: 'counts by kind in a fixed order and pluralizes',
      ops: [setCell, revertCell, rename, cast, insert, insert, deleteRow],
      expected:
        '7 pending changes: 1 cell edit, 1 cell revert, 2 row inserts, 1 row delete, 1 column rename, 1 column cast.',
    },
  ]

  it.each(rows)('$name', (row) => {
    expect(pendingChangesSummary(row.ops), row.name).toBe(row.expected)
  })

  it('counts ops by kind in a fixed order (exhaustive map)', () => {
    const ops = [setCell, revertCell, rename, cast, insert, insert, deleteRow]
    expect(countOpsByKind(ops)).toEqual({
      'cell-set': 1,
      'cell-revert': 1,
      'row-insert': 2,
      'row-uninsert': 0,
      'row-delete': 1,
      'row-restore': 0,
      'column-rename': 1,
      'column-cast': 1,
      // The EW-04D kind is carried by the exhaustive count map; no web
      // surface authors it yet, so the staged summary stays at 0 here.
      'column-repair': 0,
    })
  })
})

/**
 * CO-4 (ug-23) pin: the staged line names what the USER did, not the overlay's
 * internal vocabulary. `row-uninsert` undoes a row insert, so the label is
 * `undo row insert` (`2 undo row inserts` after the `+s` pluralization); the
 * domain term `row expunge` that used to be here must never come back into
 * this user-facing string.
 */
describe('pendingChangesSummary — plain-language op labels (CO-4, ug-23)', () => {
  const all: EditOp[] = [setCell, revertCell, insert, uninsert, deleteRow, restoreRow, rename, cast]

  const rows: readonly {
    readonly name: string
    readonly ops: readonly EditOp[]
    readonly expected: string
  }[] = [
    {
      name: 'labels a single row-uninsert `undo row insert`',
      ops: [uninsert],
      expected: '1 pending change: 1 undo row insert.',
    },
    {
      name: 'pluralizes it without changing the decided phrase',
      ops: [uninsert, uninsert, insert],
      expected: '3 pending changes: 1 row insert, 2 undo row inserts.',
    },
    {
      name: 'keeps overlay/engine vocabulary out of every label',
      ops: all,
      expected:
        '8 pending changes: 1 cell edit, 1 cell revert, 1 row insert, 1 undo row insert, 1 row delete, 1 row restore, 1 column rename, 1 column cast.',
    },
  ]

  it.each(rows)('$name', (row) => {
    const summary = pendingChangesSummary(row.ops)
    // The regression this rider fixes, stated as a negative pin on every line.
    expect(summary, row.name).not.toMatch(/expunge/i)
    // …and the full line, so a swap of any single label is visible here.
    expect(summary, row.name).toBe(row.expected)
  })
})
