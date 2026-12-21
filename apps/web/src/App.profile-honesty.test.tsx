// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineTableHandle } from '@assay/engine-duckdb'
import { App } from './App'
import type { ArrowTableLike } from './grid/provider'

/**
 * R-16/R-7 wiring pins through the REAL App composition root with only the
 * picker/engine boundaries faked (the `App.column-ops` posture). The real
 * `ProfilePanel` is loaded through `preloadBottomPanels`, so these tests prove
 * the `stagedCount` **and `overlayRef`** props are actually wired — not just
 * that the panel accepts them:
 *
 * 1. staging a rename through the real editing path makes the singular staged
 *    sentence appear (and it says the edit *will be included*, because the
 *    default subject is the current dataset view), panel Undo removes it, and
 *    the idle `profile-table-id` element survives throughout. Trimmed to one
 *    assertion per state: idle (`profile-table-id` + no note), staged
 *    (`PENDING_ONE` + the table id still present), undone (note gone). The
 *    standing-hint copy and the other states are owned by
 *    `ProfilePanel.honesty.test.tsx`; the handle→table-id wiring after a
 *    reopen is owned at App level by `App.profile-filter.test.tsx:677`.
 * 2. with results displayed, staging an edit neither flips the panel out of
 *    `done` nor issues another engine request — the label keeps naming the view
 *    the numbers describe and the note says those staged changes are not in
 *    them. The no-rerun-button / no-stale-text absences are owned by
 *    `ProfilePanel.honesty.test.tsx:228-238` and its source pin `:249-255`.
 *
 * Copy is byte-pinned as literals, never imported from the component.
 */

/** The staged sentence while the current view is the run's subject. */
const PENDING_ONE = '1 staged change will be included in these statistics.'
/** The staged sentence once the numbers on screen predate the staged edit. */
const EXCLUDED_ONE = '1 staged change is not included in these statistics.'

const FAKE_HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }

const FAKE_SCHEMA: readonly { name: string; type: string }[] = [
  { name: 'id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
  { name: 'income', type: 'BIGINT' },
]

const FAKE_PROFILE = {
  rowCount: 1,
  columns: [{ name: 'id', type: 'BIGINT', kind: 'other' as const, nullCount: 0, distinctCount: 1 }],
}

const h = vi.hoisted(() => ({ profile: vi.fn() }))

function fakeBaseBatch(): ArrowTableLike {
  const columns = [{ get: () => 1 }, { get: () => 'SG' }, { get: () => 52000 }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

function fakeOverlayBatch(columnCount: number): ArrowTableLike {
  const columns = [
    { get: () => 'base:fv-1:0' },
    ...Array.from({ length: columnCount }, () => ({ get: () => null })),
  ]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } }> => ({
    source: { getFile: async () => new File(['id\n1\n'], 'r16.jsonl') },
  }),
}))

vi.mock('./lib/engine', () => {
  interface OverlayOp {
    readonly kind: string
    readonly from?: string
    readonly to?: string
  }
  interface Overlay {
    readonly base: unknown
    readonly ops?: readonly OverlayOp[]
  }
  const effectiveSchema = (overlay: Overlay): { name: string; type: string }[] => {
    let columns = FAKE_SCHEMA.map((column) => ({ ...column }))
    for (const op of overlay.ops ?? []) {
      if (op.kind === 'column-rename' && op.from !== undefined && op.to !== undefined) {
        columns = columns.map((column) =>
          column.name === op.from ? { name: op.to as string, type: column.type } : column,
        )
      }
    }
    return columns
  }
  return {
    engineClient: {
      open: async () => FAKE_HANDLE,
      schema: async () => FAKE_SCHEMA,
      rowCount: async () => 1,
      fetchRange: async () => ({ batch: fakeBaseBatch(), hasMore: false }),
      overlaySchema: async (_handle: unknown, overlay: Overlay) => effectiveSchema(overlay),
      overlayRowCount: async () => 1,
      fetchOverlayRange: async (_handle: unknown, overlay: Overlay) => ({
        batch: fakeOverlayBatch(effectiveSchema(overlay).length),
        hasMore: false,
      }),
      profile: h.profile,
    },
  }
})

afterEach(cleanup)
beforeEach(() => {
  h.profile.mockReset()
  h.profile.mockResolvedValue(FAKE_PROFILE)
})

async function openFixture(): Promise<void> {
  render(<App />)
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
  expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
}

function expandProfile(): void {
  fireEvent.click(screen.getByTestId('profile-toggle'))
  expect(screen.getByTestId('profile-toggle').getAttribute('aria-expanded')).toBe('true')
}

async function renameCountry(to: string): Promise<void> {
  const panel = within(screen.getByTestId('schema-panel'))
  await act(async () => {
    fireEvent.click(panel.getByRole('button', { name: 'Rename column country' }))
  })
  const input = panel.getByTestId('column-rename-input')
  await act(async () => {
    fireEvent.change(input, { target: { value: to } })
    fireEvent.keyDown(input, { key: 'Enter' })
  })
}

describe('R-16/R-7 — App wiring (real edit history → profile panel)', () => {
  it('shows the singular staged sentence after an edit, removes it on undo, and keeps the idle table id', async () => {
    await openFixture()
    expandProfile()

    // Idle, zero ops: the table id names the open handle and no staged
    // sentence exists (the label copy in every state is
    // `ProfilePanel.honesty.test.tsx:96-102`'s claim).
    expect(screen.getByTestId('profile-table-id').textContent).toBe(FAKE_HANDLE.id)
    expect(screen.queryByTestId('profile-staged-note')).toBeNull()

    await renameCountry('nation')

    // The staged edit is now part of the current view, so the sentence says it
    // will be included in the numbers rather than that it is missing from them.
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(PENDING_ONE)
    // The idle body (and its e2e-read element) is not displaced by the copy.
    expect(screen.getByTestId('profile-table-id').textContent).toBe(FAKE_HANDLE.id)

    await act(async () => {
      fireEvent.click(screen.getByTestId('history-undo'))
    })

    expect(screen.queryByTestId('profile-staged-note')).toBeNull()
  })

  it('does not flip results or request another profile when an edit is staged', async () => {
    await openFixture()
    expandProfile()

    await act(async () => {
      fireEvent.click(screen.getByTestId('profile-run'))
    })
    await screen.findByTestId('profile-rowcount')
    expect(screen.getByTestId('profile-section').getAttribute('data-state')).toBe('done')
    expect(h.profile).toHaveBeenCalledTimes(1)

    await renameCountry('nation')

    // No auto-recompute: results stay displayed, the request count is unchanged,
    // the label still names the view those numbers describe, and the note says
    // the newly staged entry is not in them.
    expect(h.profile).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('profile-section').getAttribute('data-state')).toBe('done')
    expect(screen.getByTestId('profile-standing-hint').textContent).toBe('Current edited dataset')
    expect(screen.getByTestId('profile-staged-note').textContent).toBe(EXCLUDED_ONE)
    // The no-rerun-control and no-"stale"-banner absences are owned by
    // `ProfilePanel.honesty.test.tsx:228-238` and its source pin `:249-255`
    // (text-level absence in every state + source pin), so they are not
    // re-derived here.
  })
})
