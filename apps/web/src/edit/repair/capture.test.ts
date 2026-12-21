// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { OverlayBase, TransformationHistory } from '@assay/domain'
import { appendOp, baseRowId, emptyHistory, stateAtCursor } from '@assay/domain'
import { captureIsStale, repairCaptureTag, schemaSignature, type RepairCaptureTag } from './capture'

/**
 * EW-04I — the captured revision and its staleness rule (EW-04D §2, U2).
 *
 * The point of these tests is the *field set*: every captured fact must be
 * independently load-bearing (a change to any one makes the preview stale),
 * and the things EW-04D says must NOT invalidate — grid sorting, filtering and
 * paging — are provably absent from the tag, because the tag has no filter/sort
 * state to capture.
 */

const BASE: OverlayBase = {
  baseAnchor: 'fv-5-1000',
  overlayAnchor: 'ov-1',
  columns: [
    { name: 'id', type: 'BIGINT' },
    { name: 'country', type: 'VARCHAR' },
  ],
  baseRowCount: 5,
}

const EMPTY: TransformationHistory = emptyHistory()
const STATE = stateAtCursor(BASE, EMPTY)

function tag(): RepairCaptureTag {
  const captured = repairCaptureTag(BASE, EMPTY, STATE, 0, 'country')
  if (captured === null) throw new Error('fixture column missing')
  return captured
}

describe('repairCaptureTag — what a preview is tagged with', () => {
  it('captures anchors, cursor, revision, the column and the schema signature', () => {
    expect(tag()).toEqual({
      baseAnchor: 'fv-5-1000',
      overlayAnchor: 'ov-1',
      cursor: 0,
      historyRevision: 0,
      column: 'country',
      columnType: 'VARCHAR',
      schemaSignature: 'id:BIGINT\u0000country:VARCHAR',
    })
    expect(schemaSignature(STATE)).toBe('id:BIGINT\u0000country:VARCHAR')
    // The tag's own key set IS the proof that no grid filter/sort/paging state
    // is captured: nothing about the viewport is present, so re-sorting,
    // re-filtering or paging cannot change the comparison. The exact-shape
    // `toEqual` above already pins that key set.
  })

  it('returns null for a column the effective schema does not have', () => {
    expect(repairCaptureTag(BASE, EMPTY, STATE, 0, 'nope')).toBeNull()
  })
})

describe('captureIsStale — each captured fact independently invalidates', () => {
  const appended = appendOp(BASE, EMPTY, {
    kind: 'cell-set',
    rowId: baseRowId(BASE.baseAnchor, 0),
    column: 'country',
    value: { kind: 'string', value: 'SG' },
  })
  const undoneHistory: TransformationHistory = { entries: appended.history.entries, cursor: 0 }

  const rows: readonly {
    readonly name: string
    readonly current: (base: RepairCaptureTag) => RepairCaptureTag | null
    readonly stale: boolean
  }[] = [
    {
      name: 'a null current tag is stale (the session is gone)',
      current: () => null,
      stale: true,
    },
    {
      name: 'an unchanged session is not stale',
      current: () => tag(),
      stale: false,
    },
    {
      name: 'a different file version (baseAnchor) is stale',
      current: (base) => ({ ...base, baseAnchor: 'fv-6-1000' }),
      stale: true,
    },
    {
      name: 'a different editing session (overlayAnchor) is stale',
      current: (base) => ({ ...base, overlayAnchor: 'ov-2' }),
      stale: true,
    },
    {
      name: 'a different cursor is stale',
      current: (base) => ({ ...base, cursor: 1 }),
      stale: true,
    },
    {
      name: 'a different history revision is stale',
      current: (base) => ({ ...base, historyRevision: 1 }),
      stale: true,
    },
    {
      name: 'a rename/cast column change is stale',
      current: (base) => ({ ...base, column: 'nation' }),
      stale: true,
    },
    {
      name: 'a rename/cast target-type change is stale',
      current: (base) => ({ ...base, columnType: 'TEXT' }),
      stale: true,
    },
    {
      name: 'a rename/cast schema-signature change is stale',
      current: (base) => ({ ...base, schemaSignature: 'id:BIGINT\u0000nation:VARCHAR' }),
      stale: true,
    },
    {
      // The effective schema is identical before and after a cell edit, and the
      // cursor moved — so the capture that only the revision catches is the
      // two-renders case: same cursor after an append+undo, same schema, still
      // not the same view.
      name: 'a value edit that leaves the schema alone is still stale (the revision)',
      current: (base) => {
        expect(appended.outcome.status).toBe('applied')
        const editedState = stateAtCursor(BASE, appended.history)
        const afterEdit = repairCaptureTag(BASE, appended.history, editedState, 1, 'country')
        expect(afterEdit).not.toBeNull()
        // Schema unchanged — only the cursor and the revision moved.
        expect(afterEdit?.schemaSignature).toBe(base.schemaSignature)
        return afterEdit
      },
      stale: true,
    },
    {
      // With the cursor back at 0 (an undo) the SAME schema and cursor are
      // only distinguishable by the revision, which is why it is in the tag.
      name: 'an undo with the same cursor and schema is stale through the revision',
      current: (base) => {
        const afterUndo = repairCaptureTag(
          BASE,
          undoneHistory,
          stateAtCursor(BASE, undoneHistory),
          2,
          'country',
        )
        expect(afterUndo).not.toBeNull()
        expect(afterUndo?.cursor).toBe(base.cursor)
        expect(afterUndo?.schemaSignature).toBe(base.schemaSignature)
        return afterUndo
      },
      stale: true,
    },
  ]

  it.each(rows)('$name', (row) => {
    const base = tag()
    expect(captureIsStale(base, row.current(base)), row.name).toBe(row.stale)
  })
})
