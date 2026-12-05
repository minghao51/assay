// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baseRowId } from '@assay/domain'
import type { EditOp, OverlayBase } from '@assay/domain'
import type { EngineOverlay, EngineTableHandle } from '@assay/engine-duckdb'
import { composeProfileBaseSql, PROFILE_BASE_SLOT } from '@assay/engine-duckdb'
import type { ArrowTableLike } from '../grid/provider'
import { composeCurrentViewProfile, CURRENT_VIEW_CTE } from './current-view-profile'
import { ProfilePanel } from './ProfilePanel'

/**
 * R-7 — the panel's **edited-view run path** (ADR 0012 amendment 2026-12-05),
 * pinned at the component with only the engine client faked:
 *
 * 1. **default subject = the current dataset view.** With staged operations and
 *    an active overlay the run reads the composed effective relation through
 *    `engine/query` (the engine's own composers) and never touches
 *    `profile(handle)`; the label names the current view and the note states the
 *    staged count that was applied.
 * 2. **the file as opened stays reachable and is named.** One control computes
 *    with the base op (`profile(handle)`, exactly one call) and the label/note
 *    flip to the file-as-opened contract.
 * 3. **the run's stamp is frozen.** Rerendering with one more staged operation
 *    does not re-run anything, does not relabel the numbers, and the note says
 *    the new entry is not in them.
 * 4. **fail soft.** No overlay ⇒ the base op runs and both sentences disclose
 *    the fallback.
 * 5. **the scan budget is the engine's**: 1 aggregate + 1 top-k for the single
 *    categorical column, i.e. 2 statements per edited-view run, 0 for the base
 *    run.
 *
 * Copy is byte-pinned as literals; nothing is imported from the copy module.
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

const OPS: readonly EditOp[] = [
  {
    kind: 'cell-set',
    rowId: baseRowId('a1', 0),
    column: 'income',
    value: { kind: 'number', value: 99999 },
  },
]

const LABEL_CURRENT = 'Statistics describe the current dataset view.'
const LABEL_OPENED = 'Statistics describe the file as opened.'
const NOTE_INCLUDED_ONE = '1 staged change was applied when these statistics were computed.'
const NOTE_EXCLUDED_ONE = '1 staged change is not included in these statistics.'
const NOTE_FALLBACK =
  'The current dataset view could not be profiled, so these statistics describe the file as opened. 1 staged change is not included in these statistics.'

const h = vi.hoisted(() => ({ profile: vi.fn(), query: vi.fn() }))

vi.mock('../lib/engine', () => ({
  engineClient: { profile: h.profile, query: h.query },
}))

/** One aggregate row laid out on the ENGINE's slot offsets for this overlay. */
function aggregateBatch(overlay: EngineOverlay, rowCount: bigint): ArrowTableLike {
  const composed = composeCurrentViewProfile(HANDLE, overlay)
  const offsets = composeProfileBaseSql({
    viewName: CURRENT_VIEW_CTE,
    columns: composed.specs,
  }).offsets
  const width =
    1 + composed.specs.reduce((total, spec) => total + (spec.kind === 'numeric' ? 7 : 2), 0)
  const cells: unknown[] = new Array<unknown>(width).fill(0n)
  cells[0] = rowCount
  composed.specs.forEach((spec, index) => {
    const offset = offsets[index] ?? 0
    if (spec.kind === 'numeric') {
      cells[offset + PROFILE_BASE_SLOT.quantiles] = [0, 0, 0, 0]
    }
  })
  return {
    numRows: 1,
    numCols: cells.length,
    getChildAt: (index: number) => ({ get: () => cells[index] }),
  }
}

function emptyTopK(): ArrowTableLike {
  return { numRows: 0, numCols: 2, getChildAt: () => ({ get: () => undefined }) }
}

const OVERLAY: EngineOverlay = { base: BASE, ops: [...OPS] }

const PANEL_PROPS = {
  handle: HANDLE,
  onFilterValue: () => undefined,
  onFilterNull: () => undefined,
  filterRefusal: null,
  filterError: null,
  filterPending: false,
  onClearFilterFeedback: () => undefined,
} as const

function renderPanel(stagedCount: number, overlay: EngineOverlay | null): void {
  render(
    <ProfilePanel {...PANEL_PROPS} stagedCount={stagedCount} overlayRef={{ current: overlay }} />,
  )
  fireEvent.click(screen.getByTestId('profile-toggle'))
}

async function compute(
  testId: 'profile-run' | 'profile-run-other' | 'profile-retry',
): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId))
  })
  await screen.findByTestId('profile-rowcount')
}

beforeEach(() => {
  h.profile.mockReset()
  h.query.mockReset()
  h.profile.mockResolvedValue({
    rowCount: 5,
    columns: [
      { name: 'id', type: 'BIGINT', kind: 'other' as const, nullCount: 0, distinctCount: 5 },
    ],
  })
  h.query.mockImplementation((sql: string) =>
    Promise.resolve({
      batch: sql.includes('count(*)::BIGINT AS "c0"') ? aggregateBatch(OVERLAY, 5n) : emptyTopK(),
      hasMore: false,
    }),
  )
})
afterEach(cleanup)

describe('R-7 — the default subject is the current (edited) dataset view', () => {
  it('profiles the composed effective relation through the existing query op', async () => {
    renderPanel(1, OVERLAY)
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(
      'Statistics will describe the current dataset view.',
    )
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(
      '1 staged change will be included in these statistics.',
    )

    await compute('profile-run')

    // The base op was NOT used, and the composed statements ran instead:
    // 1 aggregate + 1 top-k for the single categorical column (country).
    expect(h.profile).not.toHaveBeenCalled()
    expect(h.query).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('profile-rowcount-value').textContent).toBe('5')
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(LABEL_CURRENT)
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(NOTE_INCLUDED_ONE)
  })

  it('runs the base op when nothing is staged (the current view IS the file)', async () => {
    renderPanel(0, null)
    await compute('profile-run')

    expect(h.profile).toHaveBeenCalledTimes(1)
    expect(h.query).not.toHaveBeenCalled()
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(LABEL_CURRENT)
    expect(screen.queryByTestId('profile-staged-note')).toBeNull()
  })
})

describe('R-7 — the file as opened stays one labelled click away', () => {
  it('computes base statistics and names them, without re-running the edited view', async () => {
    renderPanel(1, OVERLAY)
    await compute('profile-run')
    expect(h.query).toHaveBeenCalledTimes(2)

    // The other view's trigger says exactly which view it will describe.
    const other = screen.getByTestId('profile-run-other')
    expect(other.textContent).toBe('Compute for the file as opened')

    await compute('profile-run-other')

    // Exactly one base request; the composed statements did not re-run.
    expect(h.profile).toHaveBeenCalledTimes(1)
    expect(h.query).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(LABEL_OPENED)
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(NOTE_EXCLUDED_ONE)
    // ... and the trigger now offers the way back.
    expect(screen.getByTestId('profile-run-other').textContent).toBe(
      'Compute for the current dataset view',
    )
  })
})

describe('R-7 — the run stamp is frozen into the numbers', () => {
  it('does not re-run or relabel when another edit is staged', async () => {
    const { rerender } = render(
      <ProfilePanel {...PANEL_PROPS} stagedCount={1} overlayRef={{ current: OVERLAY }} />,
    )
    fireEvent.click(screen.getByTestId('profile-toggle'))
    await compute('profile-run')
    const statements = h.query.mock.calls.length

    rerender(<ProfilePanel {...PANEL_PROPS} stagedCount={2} overlayRef={{ current: OVERLAY }} />)

    // No new request, the label still names the view those numbers describe,
    // and the note says the second entry is not in them.
    expect(h.query).toHaveBeenCalledTimes(statements)
    expect(h.profile).not.toHaveBeenCalled()
    expect(screen.getByTestId('profile-section').getAttribute('data-state')).toBe('done')
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(LABEL_CURRENT)
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(NOTE_EXCLUDED_ONE)
  })
})

describe('R-7 — fail soft when the overlay is unavailable', () => {
  it('runs the base op and discloses the fallback', async () => {
    renderPanel(1, null)
    await compute('profile-run')

    expect(h.profile).toHaveBeenCalledTimes(1)
    expect(h.query).not.toHaveBeenCalled()
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(LABEL_OPENED)
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(NOTE_FALLBACK)
    expect(screen.getByTestId('profile-rowcount-value').textContent).toBe('5')
  })
})

describe('R-7 — a refusal shows no numbers and never substitutes base numbers', () => {
  it('surfaces the composer refusal for an oversized overlay as a retryable error', async () => {
    const ops: EditOp[] = []
    for (let index = 0; index < 501; index += 1) {
      ops.push({
        kind: 'row-insert',
        rowId: `ins:o1#${String(index)}` as never,
        position: { kind: 'end' },
        values: new Map(),
      })
    }
    renderPanel(ops.length, { base: BASE, ops })
    await act(async () => {
      fireEvent.click(screen.getByTestId('profile-run'))
    })

    await screen.findByTestId('profile-error')
    // No numbers at all — and no silent base fallback.
    expect(screen.queryByTestId('profile-rowcount')).toBeNull()
    expect(h.profile).not.toHaveBeenCalled()
    expect(h.query).not.toHaveBeenCalled()
    expect(screen.getByTestId('profile-retry')).toBeTruthy()
  })
})
