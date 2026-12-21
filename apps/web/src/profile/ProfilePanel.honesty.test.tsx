// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineTableHandle } from '@assay/engine-duckdb'
import { ProfilePanel } from './ProfilePanel'

/**
 * The profile panel's labeling contract (R-16 ug-10, retargeted by R-7 /
 * ADR 0012 amendment 2026-12-05) — byte-exact copy, one contract at a time:
 *
 * 1. **the label** renders in EVERY expanded state and never displaces the idle
 *    `profile-table-id` element that `tests/e2e/profile-panel.spec.ts` reads. It
 *    names the view the numbers on screen describe (from the run's stamp) or —
 *    while there are none — the view the next run will describe, which is the
 *    current (edited) dataset view by default;
 * 2. **the note** states the staged changes relative to those numbers, with
 *    singular/plural grammar, and disappears when there is nothing to add. The
 *    count is an active-history *entry* count, not a net difference, so a
 *    net-zero (cast-then-revert) history is legitimately N>0 and the copy never
 *    claims "diverges"/"differs";
 * 3. **fail soft is disclosed**: a current-view run in this unit render has no
 *    overlay snapshot, so it falls back to the base op and SAYS SO — base
 *    numbers are never shown under a current label;
 * 4. no stale banner or edit-aware refresh copy exists in the panel.
 *
 * The strings below are deliberately literals, not imports from the component:
 * that is what makes them byte pins.
 */

const HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }

const FILTER_PROPS = {
  onFilterValue: () => undefined,
  onFilterNull: () => undefined,
  filterRefusal: null,
  filterError: null,
  filterPending: false,
  onClearFilterFeedback: () => undefined,
  // R-7: no active overlay snapshot in these unit renders, so a current-view
  // run takes the disclosed fail-soft path; the overlay-backed path is pinned
  // in ProfilePanel.view.test.tsx.
  overlayRef: { current: null },
} as const

/** The label for numbers that describe the current (edited) dataset view. */
const LABEL_CURRENT = 'Current edited dataset'
/** The label for numbers that describe the file as opened. */
const LABEL_OPENED = 'Statistics describe the file as opened.'
/** The pre-run label (what the trigger will describe). */
const NEXT_CURRENT = 'Current edited dataset'

const PENDING_ONE = '1 staged change will be included in these statistics.'
const PENDING_THREE = '3 staged changes will be included in these statistics.'

/** Fail-soft disclosure + the excluded count (no overlay available here). */
const FALLBACK_THREE =
  'The current dataset view could not be profiled, so these statistics describe the file as opened. 3 staged changes are not included in these statistics.'

/** The retired R-16 sentence, pinned as *absent* (replaced, not doubled). */
const RETIRED_HINT = 'Statistics describe the file as opened — staged changes are not included.'
const RETIRED_NOTE_FRAGMENT = 'not reflected here'

const PROFILE = {
  rowCount: 5,
  columns: [{ name: 'id', type: 'BIGINT', kind: 'other' as const, nullCount: 0, distinctCount: 5 }],
}

const h = vi.hoisted(() => ({ profile: vi.fn() }))

vi.mock('../lib/engine', () => ({
  engineClient: { profile: h.profile },
}))

type Mode = 'idle' | 'running' | 'error' | 'done'

async function renderState(mode: Mode, stagedCount: number): Promise<void> {
  if (mode === 'running') h.profile.mockReturnValue(new Promise(() => undefined))
  if (mode === 'error') h.profile.mockRejectedValue(new Error('engine down'))
  if (mode === 'done') h.profile.mockResolvedValue(PROFILE)

  render(<ProfilePanel handle={HANDLE} stagedCount={stagedCount} {...FILTER_PROPS} />)
  fireEvent.click(screen.getByTestId('profile-toggle'))
  expect(screen.getByTestId('profile-toggle').getAttribute('aria-expanded')).toBe('true')
  if (mode !== 'idle') fireEvent.click(screen.getByTestId('profile-run'))

  if (mode === 'running') await screen.findByTestId('profile-running')
  if (mode === 'error') await screen.findByTestId('profile-error')
  if (mode === 'done') await screen.findByTestId('profile-rowcount')
}

afterEach(cleanup)
beforeEach(() => {
  h.profile.mockReset()
})

describe('R-7 — the label names the view in every expanded state', () => {
  // With no staged operations the current view IS the file, so a run through
  // the base op still describes the current dataset view — the default the
  // decision asks for, stated without a second sentence to read. With staged
  // ops and no overlay snapshot the current-view run falls back (disclosed);
  // idle/running/error have no numbers yet, so they name the next run's view.
  it.each<[string, Mode, number, string, string | null]>([
    ['idle at 0: names the view the next run will describe', 'idle', 0, NEXT_CURRENT, null],
    [
      'idle at 3: names the view the next run will describe',
      'idle',
      3,
      NEXT_CURRENT,
      PENDING_THREE,
    ],
    ['running at 0: still names the view the run will describe', 'running', 0, NEXT_CURRENT, null],
    [
      'running at 3: still names the view the run will describe',
      'running',
      3,
      NEXT_CURRENT,
      PENDING_THREE,
    ],
    ['error at 0: still names the view the run will describe', 'error', 0, NEXT_CURRENT, null],
    [
      'error at 3: still names the view the run will describe',
      'error',
      3,
      NEXT_CURRENT,
      PENDING_THREE,
    ],
    ['done at 0: the numbers name the current dataset view', 'done', 0, LABEL_CURRENT, null],
    [
      'done at 3: the fail-soft numbers name the file as opened and disclose it',
      'done',
      3,
      LABEL_OPENED,
      FALLBACK_THREE,
    ],
  ])('R-7 %s', async (_label, mode, stagedCount, expectedHint, expectedNote) => {
    await renderState(mode, stagedCount)

    expect(screen.getByTestId('profile-section').getAttribute('data-state')).toBe(mode)
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(expectedHint)
    const note = screen.queryByTestId('profile-staged-note')
    if (expectedNote === null) {
      expect(note).toBeNull()
    } else {
      expect(note?.textContent).toBe(expectedNote)
      expect(screen.getByTestId('profile-panel').contains(note)).toBe(true)
    }

    if (mode === 'done' && stagedCount === 3) {
      // Never nothing: the payload rendered.
      expect(screen.getByTestId('profile-rowcount-value').textContent).toBe('5')
    }
    if (mode === 'idle') {
      // The label is additive: it keeps the idle explanatory paragraph and the
      // `profile-table-id` element that the e2e spec reads.
      expect(screen.getByTestId('profile-hint').textContent).toContain(
        'Compute per-column statistics',
      )
      expect(screen.getByTestId('profile-table-id').textContent).toBe(HANDLE.id)
      expect(screen.getByTestId('profile-run')).toBeTruthy()
    }
  })
})

describe('R-16 — staged-changes note at 0/1/N (retargeted copy)', () => {
  it.each<[string, number, string]>([
    ['uses singular grammar at N=1', 1, PENDING_ONE],
    [
      'keeps the note for a net-zero history (cast-then-revert) at N=2',
      2,
      '2 staged changes will be included in these statistics.',
    ],
    ['uses plural grammar at N=3', 3, PENDING_THREE],
  ])('R-16 %s', async (_label, stagedCount, expectedNote) => {
    // N is the active-entry count, not a difference measure: a net-zero
    // history still has entries to disclose, and the copy stays true.
    await renderState('idle', stagedCount)

    const note = screen.getByTestId('profile-staged-note')
    expect(note.textContent).toBe(expectedNote)
    expect(note.textContent ?? '').not.toMatch(/differ|diverg|stale/i)
    // The note sits inside the panel, not anywhere else in the document.
    expect(screen.getByTestId('profile-panel').contains(note)).toBe(true)
  })

  it('removes the note when undo/redo returns the active history to 0', async () => {
    const { rerender } = render(<ProfilePanel handle={HANDLE} stagedCount={1} {...FILTER_PROPS} />)
    fireEvent.click(screen.getByTestId('profile-toggle'))
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(PENDING_ONE)

    rerender(<ProfilePanel handle={HANDLE} stagedCount={0} {...FILTER_PROPS} />)
    expect(screen.queryByTestId('profile-staged-note')).toBeNull()
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(NEXT_CURRENT)

    rerender(<ProfilePanel handle={HANDLE} stagedCount={1} {...FILTER_PROPS} />)
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(PENDING_ONE)

    rerender(<ProfilePanel handle={HANDLE} stagedCount={0} {...FILTER_PROPS} />)
    expect(screen.queryByTestId('profile-staged-note')).toBeNull()
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(NEXT_CURRENT)
  })
})

describe('R-16 — no stale/re-run contract (unchanged by R-7)', () => {
  it.each(['idle', 'running', 'error', 'done'] as const)(
    'never renders stale/re-run copy or the retired base-only sentences in %s',
    async (mode) => {
      h.profile.mockReset()
      await renderState(mode, 2)
      const text = screen.getByTestId('profile-panel').textContent ?? ''
      expect(text).not.toMatch(/stale/i)
      expect(text).not.toMatch(/re-?run(ning)?|recompute/i)
      cleanup()

      h.profile.mockReset()
      await renderState(mode, 0)
      const textAtZero = screen.getByTestId('profile-panel').textContent ?? ''
      expect(textAtZero).not.toContain(RETIRED_HINT)
      expect(textAtZero).not.toContain(RETIRED_NOTE_FRAGMENT)
      cleanup()
    },
  )
})
