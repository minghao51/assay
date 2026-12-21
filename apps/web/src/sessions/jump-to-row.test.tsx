// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyHistory, insertRowId } from '@assay/domain'
import type { EditOp, HistoryEntry, OverlayBase, TransformationHistory } from '@assay/domain'
import type { GridViewportModel } from '@assay/grid'
import { useDiffSession } from './useDiffSession'
import { useValidationSession } from './useValidationSession'
import type { DatasetSession } from './session-reset'
import type { NavigateToRow, Phase } from './types'

/**
 * ug-12 (UG-26) call-site pins: both sample-list jump handlers hand the shared
 * `NavigateToRow` channel the DOMAIN DISPLAY KEY of the sample's logical row
 * key (`base #2`), never the raw effective row index and never the export form
 * (`base:2`). That label is what the single polite live region announces
 * (`Showing base #2 in the grid and record inspector`), so it must be derived
 * from `displayRowKey(rowKey)` at the handler, not re-invented by the panel or
 * the grid.
 *
 * The hooks are real; only the engine boundary is untouched because a jump
 * resolves against the already-held base/history (no engine call).
 */

const BASE: OverlayBase = {
  baseAnchor: 'fv-2-1000',
  overlayAnchor: 'ov-1',
  columns: [{ name: 'id', type: 'BIGINT' }],
  baseRowCount: 3,
}

const PHASE: Phase = {
  kind: 'ready',
  model: {} as unknown as GridViewportModel,
  tableId: 't1',
  handle: { kind: 'table', id: 't1' },
  base: BASE,
  provider: {} as never,
}

const SESSION: DatasetSession = {
  tokenRef: { current: 1 },
  beginSession: () => ({ token: 1, faults: [] }),
  registerReset: () => () => {},
}

const HISTORY_REF: { current: TransformationHistory } = { current: emptyHistory() }

/** One applied append: `base` rows 0–2 followed by inserted row `insert #3`. */
function historyWithAppend(): TransformationHistory {
  const op: EditOp = {
    kind: 'row-insert',
    rowId: insertRowId('ov-1', 3),
    position: { kind: 'end' },
    values: new Map(),
  }
  const entry: HistoryEntry = { op, outcome: { status: 'applied', notes: [] }, inverse: [] }
  return { entries: [entry], cursor: 1 }
}

afterEach(() => {
  vi.clearAllMocks()
})

function renderValidation(
  navigateToRow: NavigateToRow,
  historyRef: { current: TransformationHistory } = HISTORY_REF,
  overlayRevision = 0,
) {
  return renderHook(() =>
    useValidationSession({
      phase: PHASE,
      session: SESSION,
      historyRef,
      overlayRef: { current: null },
      overlayRevision,
      sourceIdentityRef: { current: null },
      navigateToRow,
    }),
  )
}

function renderDiff(
  navigateToRow: NavigateToRow,
  historyRef: { current: TransformationHistory } = HISTORY_REF,
  overlayRevision = 0,
) {
  return renderHook(() =>
    useDiffSession({
      phase: PHASE,
      session: SESSION,
      historyRef,
      overlayRef: { current: null },
      overlayRevision,
      sourceIdentityRef: { current: null },
      navigateToRow,
    }),
  )
}

// Both valid-jump paths: each row names the hook, the sample key and the exact
// (effective index, display key) pair the channel must receive.
const VALID_JUMP_ROWS: readonly {
  readonly name: string
  readonly hook: 'validation' | 'diff'
  readonly historyRef: { current: TransformationHistory }
  readonly overlayRevision: number
  readonly rowKey: string
  readonly expectedIndex: number
  readonly expectedLabel: string
}[] = [
  {
    name: 'validation base row hands over its effective index and display key',
    hook: 'validation',
    historyRef: HISTORY_REF,
    overlayRevision: 0,
    rowKey: 'base:fv-2-1000#2',
    expectedIndex: 2,
    expectedLabel: 'base #2',
  },
  {
    name: 'validation inserted row is labelled insert #N with its effective index',
    hook: 'validation',
    historyRef: { current: historyWithAppend() },
    overlayRevision: 1,
    rowKey: 'ins:ov-1#3',
    expectedIndex: 3,
    expectedLabel: 'insert #3',
  },
  {
    name: 'diff base row hands over its effective index and display key',
    hook: 'diff',
    historyRef: HISTORY_REF,
    overlayRevision: 0,
    rowKey: 'base:fv-2-1000#2',
    expectedIndex: 2,
    expectedLabel: 'base #2',
  },
]

describe('ug-12 — jump handlers hand over the domain display key', () => {
  it.each(VALID_JUMP_ROWS)('$name', (row) => {
    const navigateToRow = vi.fn()
    if (row.hook === 'validation') {
      const { result } = renderValidation(navigateToRow, row.historyRef, row.overlayRevision)
      act(() => {
        result.current.handleJumpToSample(row.rowKey)
      })
      expect(result.current.jumpError).toBeNull()
    } else {
      const { result } = renderDiff(navigateToRow, row.historyRef, row.overlayRevision)
      act(() => {
        result.current.handleJumpToDiffSample(row.rowKey)
      })
      expect(result.current.diffJumpError).toBeNull()
    }
    expect(navigateToRow).toHaveBeenCalledTimes(1)
    // `base #2` is the display grammar; `base:2` is the export form and a bare
    // `2` is the effective row index — the exact-argument assertion pins both
    // arguments, so the former negative assertions were tautological.
    expect(navigateToRow).toHaveBeenCalledWith(row.expectedIndex, row.expectedLabel)
  })
})

const FAILED_JUMP_ROWS: readonly {
  readonly name: string
  readonly hook: 'validation' | 'diff'
  readonly rowKey: string
  readonly expectedMessage: string
}[] = [
  {
    name: 'a failed validation jump keeps the existing jumpError flow and announces nothing',
    hook: 'validation',
    rowKey: 'base:fv-2-1000#9',
    expectedMessage:
      'That row is no longer in the current view — it may have been deleted after the verdict was computed. Re-validate for a fresh report.',
  },
  {
    name: 'a failed diff jump keeps diffJumpError and announces nothing',
    hook: 'diff',
    rowKey: 'base:fv-2-1000#9',
    expectedMessage:
      'That row is no longer in the current view — it may have been deleted or changed after the diff ran. Run the diff again for a fresh report.',
  },
]

describe('ug-12 — failed jumps keep the existing error flow and announce nothing', () => {
  it.each(FAILED_JUMP_ROWS)('$name', (row) => {
    const navigateToRow = vi.fn()
    if (row.hook === 'validation') {
      const { result } = renderValidation(navigateToRow)
      act(() => {
        result.current.handleJumpToSample(row.rowKey)
      })
      expect(result.current.jumpError).toBe(row.expectedMessage)
    } else {
      const { result } = renderDiff(navigateToRow)
      act(() => {
        result.current.handleJumpToDiffSample(row.rowKey)
      })
      expect(result.current.diffJumpError).toBe(row.expectedMessage)
    }
    expect(navigateToRow).not.toHaveBeenCalled()
  })
})
