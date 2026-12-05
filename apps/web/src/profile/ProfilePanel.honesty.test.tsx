// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
const LABEL_CURRENT = 'Statistics describe the current dataset view.'
/** The label for numbers that describe the file as opened. */
const LABEL_OPENED = 'Statistics describe the file as opened.'
/** The pre-run label (what the trigger will describe). */
const NEXT_CURRENT = 'Statistics will describe the current dataset view.'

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
  // decision asks for, stated without a second sentence to read.
  it('idle: names the view the next run will describe', async () => {
    await renderState('idle', 0)

    expect(screen.getByTestId('profile-section').getAttribute('data-state')).toBe('idle')
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(NEXT_CURRENT)
    expect(screen.queryByTestId('profile-staged-note')).toBeNull()
  })

  for (const mode of ['running', 'error'] as const) {
    it(`R-7 ${mode}: still names the view the run will describe (no numbers yet)`, async () => {
      await renderState(mode, 0)

      expect(screen.getByTestId('profile-section').getAttribute('data-state')).toBe(mode)
      expect(screen.getByTestId('profile-standing-hint').textContent).toBe(NEXT_CURRENT)
      expect(screen.queryByTestId('profile-staged-note')).toBeNull()
    })
  }

  it('done at zero staged changes: the numbers name the current dataset view', async () => {
    await renderState('done', 0)

    expect(screen.getByTestId('profile-section').getAttribute('data-state')).toBe('done')
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(LABEL_CURRENT)
    expect(screen.queryByTestId('profile-staged-note')).toBeNull()
  })

  it('keeps the idle explanatory paragraph and its profile-table-id element', async () => {
    await renderState('idle', 0)

    expect(screen.getByTestId('profile-hint').textContent).toContain(
      'Compute per-column statistics',
    )
    expect(screen.getByTestId('profile-table-id').textContent).toBe(HANDLE.id)
    // The label is additive: it does not replace the existing idle copy.
    expect(screen.getByTestId('profile-run')).toBeTruthy()
  })
})

describe('R-7 — fail soft is disclosed, never silent', () => {
  it('a current-view run without an overlay says so and names the file as opened', async () => {
    await renderState('done', 3)

    // The numbers are base numbers, and BOTH sentences say so.
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(LABEL_OPENED)
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(FALLBACK_THREE)
    // Never nothing: the payload rendered.
    expect(screen.getByTestId('profile-rowcount-value').textContent).toBe('5')
  })

  it('names the view the numbers describe in every state while ops are staged', async () => {
    for (const mode of ['idle', 'running', 'error', 'done'] as const) {
      h.profile.mockReset()
      await renderState(mode, 3)
      const label = screen.getByTestId('profile-standing-hint').textContent
      // idle/running/error: no numbers yet, so the label names the next run;
      // done: the fail-soft run describes the file, and says so.
      expect(label).toBe(mode === 'done' ? LABEL_OPENED : NEXT_CURRENT)
      cleanup()
    }
  })
})

describe('R-16 — staged-changes note at 0/1/N (retargeted copy)', () => {
  it('omits the note at N=0 while the label remains', async () => {
    await renderState('idle', 0)

    expect(screen.queryByTestId('profile-staged-note')).toBeNull()
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe(NEXT_CURRENT)
  })

  it('uses singular grammar at N=1', async () => {
    await renderState('idle', 1)

    expect(screen.getByTestId('profile-staged-note').textContent).toBe(PENDING_ONE)
  })

  it('uses plural grammar at N=3', async () => {
    await renderState('idle', 3)

    expect(screen.getByTestId('profile-staged-note').textContent).toBe(PENDING_THREE)
    // The note sits inside the panel, not anywhere else in the document.
    expect(
      screen.getByTestId('profile-panel').contains(screen.getByTestId('profile-staged-note')),
    ).toBe(true)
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

  it('keeps the note for a net-zero history (cast-then-revert) and never claims divergence', async () => {
    // Two active entries whose net effect equals base: N is the active-entry
    // count, not a difference measure — the copy stays true.
    await renderState('idle', 2)

    const note = screen.getByTestId('profile-staged-note').textContent ?? ''
    expect(note).toBe('2 staged changes will be included in these statistics.')
    expect(note).not.toMatch(/differ|diverg|stale/i)
  })
})

describe('R-16 — no stale/re-run contract (unchanged by R-7)', () => {
  it('never renders stale/re-run copy in any state', async () => {
    for (const mode of ['idle', 'running', 'error', 'done'] as const) {
      h.profile.mockReset()
      await renderState(mode, 2)
      const text = screen.getByTestId('profile-panel').textContent ?? ''
      expect(text).not.toMatch(/stale/i)
      expect(text).not.toMatch(/re-?run(ning)?|recompute/i)
      expect(text).not.toMatch(/re-?run/i)
      cleanup()
    }
  })

  it('the retired base-only sentences cannot reappear (replaced, not doubled)', async () => {
    for (const mode of ['idle', 'running', 'error', 'done'] as const) {
      h.profile.mockReset()
      await renderState(mode, 0)
      const text = screen.getByTestId('profile-panel').textContent ?? ''
      expect(text).not.toContain(RETIRED_HINT)
      expect(text).not.toContain(RETIRED_NOTE_FRAGMENT)
      cleanup()
    }
  })

  it('source pin: the panel ships no "Profile is stale" banner and no re-run copy', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'apps', 'web', 'src', 'profile', 'ProfilePanel.tsx'),
      'utf8',
    )
    expect(source).not.toContain('Profile is stale')
    expect(source).not.toMatch(/\bre-?run(ning)?\b/i)
    // The retired copy lives only in the pins that prove it is gone.
    expect(source).not.toContain(RETIRED_NOTE_FRAGMENT)
  })
})
