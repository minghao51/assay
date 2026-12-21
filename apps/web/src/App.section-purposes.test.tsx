// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import type { ArrowTableLike } from './grid/provider'

/**
 * ug-13 / R-14 pins, driven through the REAL App composition root with only
 * the picker/engine boundaries faked (the `App.shell`/`App.headings` posture):
 *
 * 1. **Purpose subtitle on every section, verbatim.** All twelve subtitles
 *    from the implementation spec §2 R-14 render after open with no user
 *    expansion; the eight shell-managed sections are still collapsed
 *    (`aria-expanded="false"`) while their subtitle is visible inside the
 *    toggle, and the four inner-disclosure sections (Schema/Filters/Profile/
 *    Record) carry the shell-rendered line above their own panel.
 * 2. **Accessible description without a name change.** Every managed toggle
 *    points `aria-describedby` at its purpose element's stable id, while the
 *    accessible name stays exactly `Expand <Title>` / `Collapse <Title>` (the
 *    purpose is never part of the name).
 * 3. **Record closed-state hint, full lifecycle.** While no record is
 *    requested the dock shows the value-free hint; once a row opens through
 *    the real grid gesture the hint is absent (no duplicate guidance beside
 *    the inspector), and it returns, visible, when the inspector's own close
 *    control is clicked. (The adoption-time hint/retire claim lives at the
 *    same App level in `App.replace.test.tsx`; the hint copy is pinned here
 *    once, in the initial-state block.) The shell already owns both clears
 *    (`onClosed`, the open flow's `setRecordRequest(null)`); these pins prove
 *    it, they add no logic.
 * 4. **No Record rename.** The section nav link keeps the name "Record"
 *    (R-14 keeps the name; the hint disambiguates). The heading and inspector
 *    label renderings are owned by `App.headings.test.tsx` and
 *    `App.record-step.test.tsx` respectively.
 *
 * Environment scoping mirrors `App.headings.test.tsx`: the virtualizer is
 * faked so one grid row renders under happy-dom and the row gesture is
 * reachable.
 */

const FAKE_SCHEMA: readonly { name: string; type: string }[] = [
  { name: 'id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
]

function fakeBatch(idCell = 1): ArrowTableLike {
  const columns = [{ get: () => idCell }, { get: () => 'SG' }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

interface VirtualItem {
  index: number
  key: string
  start: number
  size: number
}

const h = vi.hoisted(() => ({
  rows: [] as VirtualItem[],
}))

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({
    getVirtualItems: () => h.rows,
    getTotalSize: () => h.rows.length * 28,
    scrollToIndex: vi.fn(),
  }),
}))

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } }> => ({
    source: { getFile: async () => new File(['id\n1\n'], 'purposes-pin.jsonl') },
  }),
}))

vi.mock('./lib/engine', () => ({
  engineClient: {
    open: async () => ({ kind: 'table' as const, id: 't1' }),
    schema: async () => FAKE_SCHEMA,
    rowCount: async () => 1,
    fetchRange: async () => ({ batch: fakeBatch(1), hasMore: false }),
  },
}))

/** Spec §2 R-14 copy, verbatim — the single assertion authority for this pin. */
const SECTION_PURPOSES: Readonly<Record<string, string>> = {
  schema: 'Fields and types',
  grid: 'Browse the rows',
  filters: 'Show only matching rows',
  validation: 'Check data against rules',
  compare: 'Diff two datasets by key',
  sql: 'Query with DuckDB SQL',
  editing: 'Stage edits in this session',
  history: 'Review and undo staged edits',
  export: 'Write a reviewed copy',
  record: 'Inspect one row in full',
  profile: 'Column statistics summary',
  pipeline: 'Chained contract checks',
}

/** Visible section titles (ids/titles unchanged by R-14). */
const SECTION_TITLES: Readonly<Record<string, string>> = {
  schema: 'Schema',
  grid: 'Grid',
  filters: 'Filters',
  validation: 'Validation',
  compare: 'Compare',
  sql: 'SQL',
  editing: 'Editing',
  history: 'History',
  export: 'Export',
  record: 'Record',
  profile: 'Profile',
  pipeline: 'Pipeline',
}

/** Sections whose toggle the shell owns (the rest are inner disclosures). */
const MANAGED_SECTIONS = [
  'grid',
  'editing',
  'export',
  'history',
  'validation',
  'compare',
  'sql',
  'pipeline',
] as const

/** The dock's closed-state hint (spec §2 R-14, verbatim). */
const RECORD_CLOSED_HINT =
  'Select a row to inspect it here — press Enter from row focus; in an editable cell, Enter opens the editor.'

beforeEach(() => {
  h.rows = [{ index: 0, key: 'row-0', start: 0, size: 28 }]
})

afterEach(() => {
  cleanup()
})

/** Open the faked fixture through the real flow and wait for the ready UI. */
async function open(): Promise<void> {
  render(<App />)
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
}

/**
 * Open the record inspector through the real row-click gesture. The row's
 * current-epoch slot must be `ready` first — RecordInspector deliberately
 * drops a click on a still-loading row (see `App.headings.test.tsx`).
 */
async function openRecord(): Promise<void> {
  const row = (): HTMLElement => screen.getByTestId('grid-row')
  await waitFor(
    () => {
      expect(row().getAttribute('data-status')).toBe('ready')
    },
    { timeout: 5_000 },
  )
  await act(async () => {
    fireEvent.click(row())
  })
  await screen.findByTestId('record-inspector', {}, { timeout: 5_000 })
}

describe('ug-13 — section purpose subtitles (R-14)', () => {
  it('renders all twelve purpose subtitles verbatim after open, with managed sections still collapsed', async () => {
    await open()

    // No user expansion: every shell-managed tool section is collapsed (the
    // grid is the one persistent center section) and the inner-disclosure
    // panels keep their own default state.
    for (const id of MANAGED_SECTIONS) {
      const toggle = screen.getByTestId(`section-toggle-${id}`)
      if (id === 'grid') {
        expect(toggle.getAttribute('aria-expanded')).toBe('true')
      } else {
        expect(toggle.getAttribute('aria-expanded')).toBe('false')
      }
    }

    for (const [id, copy] of Object.entries(SECTION_PURPOSES)) {
      const purpose = screen.getByTestId(`section-purpose-${id}`)
      expect(purpose.textContent).toBe(copy)
      // Visible: not inside a collapsed (hidden) body.
      expect(purpose.closest('[hidden]')).toBeNull()
    }

    // The managed subtitle lives inside the toggle header (so collapsing the
    // body can never hide it); inner sections render theirs at section level.
    for (const id of MANAGED_SECTIONS) {
      const toggle = screen.getByTestId(`section-toggle-${id}`)
      const purpose = screen.getByTestId(`section-purpose-${id}`)
      expect(toggle.contains(purpose)).toBe(true)
    }
    for (const id of ['schema', 'filters', 'profile', 'record']) {
      const purpose = screen.getByTestId(`section-purpose-${id}`)
      const toggle = document.querySelector(`[data-testid="section-toggle-${id}"]`)
      expect(toggle).toBeNull()
      expect(purpose.closest('.workbench-section')?.getAttribute('data-section')).toBe(id)
    }
  })

  it('describes every managed toggle without changing its accessible name', async () => {
    await open()

    for (const id of MANAGED_SECTIONS) {
      const toggle = screen.getByTestId(`section-toggle-${id}`)
      const purpose = screen.getByTestId(`section-purpose-${id}`)

      // Stable id + attribute wiring.
      expect(purpose.id).toBe(`section-${id}-purpose`)
      expect(toggle.getAttribute('aria-describedby')).toBe(purpose.id)

      // Name stability: the toggle is still reachable by its exact
      // `Expand/Collapse <Title>` name (aria-label wins over the text column).
      const expanded = toggle.getAttribute('aria-expanded') === 'true'
      const name = `${expanded ? 'Collapse' : 'Expand'} ${SECTION_TITLES[id]}`
      expect(screen.getByRole('button', { name })).toBe(toggle)

      // And the purpose text is a DESCRIPTION, never part of the name.
      expect(screen.queryByRole('button', { name: new RegExp(SECTION_PURPOSES[id]!) })).toBeNull()
    }
  })
})

describe('ug-13 — Record dock closed-state hint (R-14)', () => {
  it('shows the hint before any row is selected and removes it once a row opens', async () => {
    await open()

    expect(screen.queryByTestId('record-inspector')).toBeNull()
    const hint = screen.getByTestId('record-hint')
    expect(hint.textContent).toBe(RECORD_CLOSED_HINT)
    expect(hint.closest('[hidden]')).toBeNull()

    await openRecord()

    // The open inspector is the guidance now — exactly ONE guidance surface:
    // the hint renders zero times (count, not just absence-of-first).
    const inspector = screen.getByTestId('record-inspector')
    expect(inspector.closest('[hidden]')).toBeNull()
    expect(screen.queryAllByTestId('record-hint')).toHaveLength(0)
  })

  it('restores the hint once the inspector is closed', async () => {
    await open()

    await openRecord()

    // Close through the inspector's own close control (not a shell hack).
    await act(async () => {
      fireEvent.click(screen.getByTestId('record-close'))
    })
    await waitFor(() => {
      expect(screen.queryByTestId('record-inspector')).toBeNull()
    })

    // The hint comes back, visible. Its copy and the pre-open count are
    // owned by the initial-state block above (and `App.replace.test.tsx`).
    const hint = screen.getByTestId('record-hint')
    expect(hint.closest('[hidden]')).toBeNull()
  })

  it('keeps the name "Record" on the section nav link', async () => {
    await open()

    // Only RTL owner of the nav link's text (the heading and inspector label
    // are owned by `App.headings.test.tsx` and `App.record-step.test.tsx`).
    const nav = screen.getByTestId('section-nav-record')
    expect(nav.textContent).toBe('Record')
  })
})
