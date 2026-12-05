// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EngineTableHandle } from '@assay/engine-duckdb'
import { App } from './App'
import type { ArrowTableLike } from './grid/provider'

/**
 * Lifecycle + session-guard pins driven through the REAL `App` composition
 * root with only the picker/engine/contract-read boundaries faked:
 *
 * - AR-W5 / WA-01: a cancellable `beforeunload` warns only for applied work
 *   and never disposes; a persisted `pagehide` preserves the cached session;
 *   a confirmed terminal `pagehide` disposes exactly once.
 * - AR-W9: a contract read that resolves after a re-open is discarded (the
 *   house session-token guard), so it cannot attach a stale contract.
 * - AR-W13: a late-resolving `openDataFile` picker cannot clobber a newer
 *   open's ready phase.
 */

interface PickResult {
  readonly source: { readonly getFile: () => Promise<File> }
}

const h = vi.hoisted(() => ({
  disposeCalls: 0,
  pickers: [] as Array<(value: PickResult | null) => void>,
  contractReads: [] as Array<(value: { readonly kind: string }) => void>,
}))

const FAKE_HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }
const FAKE_SCHEMA: readonly { name: string; type: string }[] = [
  { name: 'id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
]

function fakeBatch(): ArrowTableLike {
  const columns = [{ get: () => 1 }, { get: () => 'SG' }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

function source(): PickResult {
  return { source: { getFile: async () => new File(['id\n1\n'], 'lifecycle.jsonl') } }
}

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: (): Promise<PickResult | null> =>
    new Promise((resolve) => {
      h.pickers.push(resolve)
    }),
}))

vi.mock('./lib/engine', () => ({
  engineClient: {
    open: async () => FAKE_HANDLE,
    schema: async () => FAKE_SCHEMA,
    rowCount: async () => 1,
    fetchRange: async () => ({ batch: fakeBatch(), hasMore: false }),
    // An edit commit re-reads the effective overlay through these ops; without
    // them the insert rolls back and the dirty-warning pin would be vacuous.
    overlaySchema: async () => FAKE_SCHEMA.map((column) => ({ ...column })),
    overlayRowCount: async () => 2,
    fetchOverlayRange: async () => ({ batch: fakeBatch(), hasMore: false }),
    dispose: async () => {
      h.disposeCalls += 1
    },
  },
}))

vi.mock('./validation/contract-import', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./validation/contract-import')>()
  return {
    ...actual,
    readContractFile: (): Promise<{ readonly kind: string }> =>
      new Promise((resolve) => {
        h.contractReads.push(resolve)
      }),
  }
})

vi.mock('./sql/SqlPanel', () => ({ SqlPanel: () => null }))
vi.mock('./profile/ProfilePanel', () => ({ ProfilePanel: () => null }))

afterEach(() => {
  cleanup()
  h.disposeCalls = 0
  h.pickers = []
  h.contractReads = []
})

async function openAndInsertRow(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await act(async () => {
    h.pickers[0]?.(source())
  })
  await screen.findByTestId('schema-section')
  await waitFor(() => {
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
  })
  await act(async () => {
    fireEvent.click(screen.getByTestId('section-toggle-editing'))
  })
  await act(async () => {
    fireEvent.click(screen.getByTestId('edit-insert-row'))
  })
  await waitFor(() => {
    expect(screen.getByTestId('pending-changes').textContent).toBe(
      '1 pending change: 1 row insert.',
    )
  })
}

/** happy-dom does not dispatch the beforeunload IDL property for a synthetic Event. */
function fireBeforeUnload(event: Event): void {
  const handler = window.onbeforeunload as ((event: Event) => void) | null
  handler?.(event)
}

/** Same IDL-property limitation applies to `onpagehide` in happy-dom. */
function firePageHide(event: Event): void {
  const handler = window.onpagehide as ((event: Event) => void) | null
  handler?.(event)
}

describe('AR-W5 / WA-01 — navigation warning and terminal engine disposal', () => {
  it('warns only for applied work, preserves Stay/persisted pages, and disposes once', async () => {
    const { unmount } = render(<App />)
    expect(h.disposeCalls).toBe(0)

    // A clean session has no warning listener at all.
    const cleanUnload = new Event('beforeunload', { cancelable: true })
    await act(async () => {
      fireBeforeUnload(cleanUnload)
    })
    expect(cleanUnload.defaultPrevented).toBe(false)
    expect(h.disposeCalls).toBe(0)

    await openAndInsertRow()

    // One settled applied edit arms the native warning; Stay must not dispose.
    const dirtyUnload = new Event('beforeunload', { cancelable: true })
    await act(async () => {
      fireBeforeUnload(dirtyUnload)
    })
    expect(dirtyUnload.defaultPrevented).toBe(true)
    expect(h.disposeCalls).toBe(0)

    // A cached page can resume, so its pagehide must leave the engine live.
    const persisted = new Event('pagehide', { cancelable: true })
    Object.defineProperty(persisted, 'persisted', { value: true })
    await act(async () => {
      firePageHide(persisted)
    })
    expect(h.disposeCalls).toBe(0)

    const terminal = new Event('pagehide', { cancelable: true })
    await act(async () => {
      firePageHide(terminal)
    })
    expect(h.disposeCalls).toBe(1)
    await act(async () => {
      firePageHide(new Event('pagehide'))
    })
    expect(h.disposeCalls).toBe(1)

    unmount()
    const afterUnmount = new Event('beforeunload', { cancelable: true })
    await act(async () => {
      fireBeforeUnload(afterUnmount)
    })
    expect(afterUnmount.defaultPrevented).toBe(false)
    expect(h.disposeCalls).toBe(1)
  })
})

describe('AR-W9 — contract import session guard', () => {
  it('discards a contract read that resolves after a re-open', async () => {
    render(<App />)

    // Open dataset A.
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await act(async () => {
      h.pickers[0]?.(source())
    })
    await screen.findByTestId('schema-section')

    // Start a contract read that we can resolve later. The below-fold panels
    // resolve as modules BEFORE the `ready` render (au3-12 module-state
    // pattern — no React.lazy suspension), so synchronous presence is the
    // pinned property: a regression back to a post-ready lazy swap fails here.
    const input = screen.getByTestId('validation-contract-input') as HTMLInputElement
    Object.defineProperty(input, 'files', {
      value: [new File(['format: v1\nname: c\nversion: 1\n'], 'contract.yaml')],
      configurable: true,
    })
    await act(async () => {
      fireEvent.change(input)
    })
    expect(h.contractReads).toHaveLength(1)

    // Re-open dataset B while the contract read is still in flight.
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await act(async () => {
      h.pickers[1]?.(source())
    })
    await screen.findByTestId('schema-section')

    // The stale read resolves — it must be discarded, not attached.
    await act(async () => {
      h.contractReads[0]?.({ kind: 'too-large' })
    })
    expect(screen.queryByTestId('validation-import-too-large')).toBeNull()
    expect(screen.getByTestId('validation-contract-none')).toBeTruthy()
  })
})

describe('AR-W13 — openDataFile completion guard', () => {
  it('discards a late-resolving open when a newer open already completed', async () => {
    render(<App />)

    // Two opens race before the button re-renders disabled (the guard is the
    // safety net for exactly this window).
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
      fireEvent.click(screen.getByTestId('open-button'))
    })
    expect(h.pickers).toHaveLength(2)

    // The newer open completes first.
    await act(async () => {
      h.pickers[1]?.(source())
    })
    await screen.findByTestId('schema-section')
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')

    // The older picker then resolves dismissed; it must not clobber ready.
    await act(async () => {
      h.pickers[0]?.(null)
    })
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(screen.getByTestId('schema-section')).toBeTruthy()
  })
})
