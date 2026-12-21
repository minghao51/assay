// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EngineTableHandle } from '@assay/engine-duckdb'
import { App } from './App'
import type { ArrowTableLike } from './grid/provider'

/**
 * ug-15 / UG-6 — drag-and-drop open through the REAL App composition root,
 * with only the picker/engine boundaries faked (the `App.open-status` posture).
 *
 * What this file pins:
 *
 * 1. An idle drop of a `File` enters `openDataFile` itself: the engine sees
 *    the dropped file, the picker is NEVER invoked (`pickerCalls === 0`), and
 *    the normal opening → ready phase transition completes.
 * 2. A drop while opening/ready is inert: no new engine open, no picker, no
 *    phase change (the e2e `drop-open` spec owns the drag/drop preventDefault
 *    and ready-phase copy; this file pins the App-level no-second-open claim).
 * 3. A drop with no `File` (dragged text) shows the App's classified notice
 *    and never reaches the engine.
 * 4. A dropped unsupported file follows the same chain and lands in the
 *    existing classified `open-error` surface (no second error UI).
 *
 * The idle-only drop affordance's text rendering lives in `App.shell.test.tsx`;
 * its absence outside idle is pinned alongside the ready/opening/error rows
 * here and in `App.open-status.test.tsx`.
 */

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

const h = vi.hoisted(() => ({
  deferOpen: false,
  deferPicker: false,
  openError: false,
  openErrorMessage: 'unsupported dataset format: engine reads .parquet, .csv, .jsonl, .json',
  openResolvers: [] as Array<(value: unknown) => void>,
  pickerResolvers: [] as Array<(value: unknown) => void>,
  openCalls: [] as Array<{ name: string; getFile: () => Promise<File> }>,
  pickerCalls: 0,
}))

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } }> => {
    h.pickerCalls += 1
    if (h.deferPicker) {
      await new Promise<unknown>((resolve) => h.pickerResolvers.push(resolve))
    }
    return { source: { getFile: async () => new File(['id\n1\n'], 'picked.jsonl') } }
  },
}))

vi.mock('./lib/engine', () => ({
  engineClient: {
    open: async (source: { name: string; getFile: () => Promise<File> }) => {
      h.openCalls.push(source)
      if (h.deferOpen) {
        await new Promise<unknown>((resolve) => h.openResolvers.push(resolve))
      }
      if (h.openError) throw new Error(h.openErrorMessage)
      return FAKE_HANDLE
    },
    schema: async () => FAKE_SCHEMA,
    rowCount: async () => 1,
    fetchRange: async () => ({ batch: fakeBatch(), hasMore: false }),
  },
}))

// The engine-calling panels are orthogonal to these pins (they have e2e
// coverage); SchemaPanel stays real because the ready phase focuses it.
vi.mock('./sql/SqlPanel', () => ({ SqlPanel: () => null }))
vi.mock('./profile/ProfilePanel', () => ({ ProfilePanel: () => null }))

afterEach(() => {
  cleanup()
  h.deferOpen = false
  h.deferPicker = false
  h.openError = false
  h.openResolvers = []
  h.pickerResolvers = []
  h.openCalls = []
  h.pickerCalls = 0
})

/** Open through the real picker path and wait for the ready UI. */
async function openThroughPicker(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
}

/** happy-dom does not dispatch window IDL handlers; invoke the installed one. */
function fireWindowEvent(event: Event): void {
  if (event.type === 'drop') {
    const handler = window.ondrop as ((event: Event) => void) | null
    handler?.(event)
  } else if (event.type === 'dragover') {
    const handler = window.ondragover as ((event: Event) => void) | null
    handler?.(event)
  } else {
    fireWindowEvent(event)
  }
}

/** Dispatch a drop carrying `files` (may be empty) and return the event. */
async function dropFiles(files: File[]): Promise<Event> {
  const event = createEvent.drop(window, { dataTransfer: { files } })
  await act(async () => {
    fireWindowEvent(event)
  })
  return event
}

describe('ug-15 — idle drag-and-drop open', () => {
  it('opens a dropped File through openDataFile with no picker call', async () => {
    render(<App />)

    const dropped = new File(['customer_id\n1\n'], 'dropped.csv', { type: 'text/csv' })
    await dropFiles([dropped])

    await screen.findByTestId('schema-section')
    // The SAME open chain consumed the dropped file; the picker never ran.
    expect(h.pickerCalls).toBe(0)
    expect(h.openCalls).toHaveLength(1)
    expect(h.openCalls[0]?.name).toBe('dropped.csv')
    expect(typeof h.openCalls[0]?.getFile).toBe('function')
  })

  const inertDrops: Array<{
    phase: 'ready' | 'opening'
    drive: () => Promise<void>
    readyCopy?: string
  }> = [
    {
      phase: 'ready',
      drive: async () => {
        render(<App />)
        await openThroughPicker()
      },
      readyCopy: 'Use Open a data file… to replace the current dataset',
    },
    {
      phase: 'opening',
      drive: async () => {
        h.deferOpen = true
        render(<App />)
        await act(async () => {
          fireEvent.click(screen.getByTestId('open-button'))
        })
      },
    },
  ]

  it.each(inertDrops)(
    'ignores a drop while $phase: no new open and the phase is unchanged',
    async ({ phase, drive, readyCopy }) => {
      await drive()
      expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe(phase)
      expect(h.pickerCalls).toBe(1)
      expect(h.openCalls).toHaveLength(1)

      const drop = createEvent.drop(window, {
        dataTransfer: { files: [new File(['id\n2\n'], 'second.jsonl')] },
      })
      await act(async () => {
        fireWindowEvent(drop)
      })

      expect(drop.defaultPrevented).toBe(true)
      expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe(phase)
      // The dropped file was not parked and consumed as a second open.
      expect(h.pickerCalls).toBe(1)
      expect(h.openCalls).toHaveLength(1)
      expect(screen.queryByTestId('idle-drop-hint')).toBeNull()
      if (readyCopy !== undefined) {
        expect(screen.getByTestId('open-status').textContent).toBe(readyCopy)
      }
    },
  )

  it('ignores a drop dispatched synchronously in the same task as the opening click', async () => {
    // Reviewer round 1 pin. The click starts `openDataFile`, which flips to
    // `opening` synchronously before its first `await`; the drop then lands in
    // the SAME task, before React can run any effect. If the phase mirror is a
    // passive effect (`useEffect`) the drop still reads `idle` and starts a
    // SECOND open — bumping the session token, calling the picker again and
    // invalidating the first open. The mirror must be synchronous.
    h.deferPicker = true
    render(<App />)

    const drop = createEvent.drop(window, {
      dataTransfer: { files: [new File(['id\n2\n'], 'same-task.jsonl')] },
    })
    // One act, one task: click → synchronous `setPhase('opening')` → drop, with
    // no effect flush in between (`fireEvent`/`act` would flush passive effects
    // at the end of their own scope, so the drop is dispatched raw here).
    act(() => {
      screen.getByTestId('open-button').click()
      fireWindowEvent(drop)
    })

    // The browser default is still cancelled in every phase.
    expect(drop.defaultPrevented).toBe(true)
    // Only the click's open exists: one picker acquisition, no dropped-file
    // open parked and no second engine open.
    expect(h.pickerCalls).toBe(1)
    expect(h.openCalls).toHaveLength(0)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('opening')

    // Let the ORIGINAL open finish: it owns the session and reaches ready. The
    // dropped file was never consumed (the picker's file is what opens).
    const resolvePicker = h.pickerResolvers[0]
    expect(resolvePicker).toBeTruthy()
    await act(async () => {
      resolvePicker?.(undefined)
    })
    await screen.findByTestId('schema-section')
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(h.pickerCalls).toBe(1)
    expect(h.openCalls).toHaveLength(1)
    expect(h.openCalls[0]?.name).toBe('picked.jsonl')
  })

  it('shows readable copy for a drop with no File and stays idle', async () => {
    render(<App />)

    await dropFiles([])

    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')
    expect(screen.getByTestId('drop-notice').textContent).toBe(
      'That drop did not include a file. Drop a .parquet, .csv, .jsonl or .json file to open it.',
    )
    // A no-file drop never reaches the picker or the engine.
    expect(h.pickerCalls).toBe(0)
    expect(h.openCalls).toHaveLength(0)
  })

  it('routes a dropped unsupported file into the existing classified open-error', async () => {
    h.openError = true
    render(<App />)

    const drop = createEvent.drop(window, {
      dataTransfer: { files: [new File(['not a dataset'], 'notes.txt', { type: 'text/plain' })] },
    })
    await act(async () => {
      fireWindowEvent(drop)
    })

    expect(drop.defaultPrevented).toBe(true)
    const alert = await screen.findByTestId('open-error')
    expect(alert.getAttribute('role')).toBe('alert')
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('error')
    // The drop took the same chain, not a second error surface.
    expect(screen.getAllByTestId('open-error')).toHaveLength(1)
    expect(h.pickerCalls).toBe(0)
    expect(h.openCalls).toHaveLength(1)
    expect(h.openCalls[0]?.name).toBe('notes.txt')
  })
})
