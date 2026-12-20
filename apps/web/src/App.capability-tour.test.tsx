// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineRangeResult, EngineTableHandle } from '@assay/engine-duckdb'
import { App } from './App'
import type { ArrowTableLike } from './grid/provider'
import { engineClient } from './lib/engine'
import type { WebTelemetryRuntime } from './telemetry/runtime'
import {
  CAPABILITY_TOUR_CLOSE_LABEL,
  CAPABILITY_TOUR_NOT_READY_HINT,
  CAPABILITY_TOUR_OPEN_LABEL,
  CAPABILITY_TOUR_TITLE,
} from './showcase/tour'

/**
 * ADR 0057 — the capability tour at the REAL App composition root, with no
 * module mocks: the real picker package runs against a stubbed
 * `globalThis.showOpenFilePicker`, the real `engineClient` singleton has its
 * methods spied on at the object seam (counted, never module-mocked), and the
 * telemetry runtime is the App's own injected prop. Every panel, the modal
 * arbitration and the task/section reveal are the real wiring.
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

/** A structural File System Access handle for the stubbed global picker. */
function fileHandle(file: File): FileSystemFileHandle {
  return {
    kind: 'file',
    name: file.name,
    getFile: async () => file,
    isSameEntry: async () => false,
  } as unknown as FileSystemFileHandle
}

let pickerCalls = 0
let pickerDeferred = false
let pendingPickers: Array<() => void> = []
let engineCallsCount = 0

function fakeRuntime(overrides: Partial<WebTelemetryRuntime> = {}): WebTelemetryRuntime {
  return {
    surface: 'web',
    hardOff: false,
    endpointConfigured: false,
    emit: vi.fn(),
    flush: vi.fn(async () => undefined),
    getPreference: () => 'on',
    setPreference: vi.fn(),
    isEnabledNow: () => false,
    shouldShowDisclosure: () => false,
    markDisclosureShown: vi.fn(),
    dispose: vi.fn(),
    ...overrides,
  }
}

function engineCalls(): number {
  return engineCallsCount
}

function tourOpener(): HTMLButtonElement {
  const element = screen.getByTestId('capability-tour-open')
  if (!(element instanceof HTMLButtonElement)) throw new Error('the opener must be a <button>')
  return element
}

function helpOpener(): HTMLButtonElement {
  const element = screen.getByTestId('help-open')
  if (!(element instanceof HTMLButtonElement)) throw new Error('the Help opener must be a <button>')
  return element
}

async function openReady(): Promise<void> {
  render(<App telemetry={fakeRuntime()} />)
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
  // The below-fold panels resolve asynchronously; wait for one so the real
  // validation panel is mounted before a tour target reveals it.
  await screen.findByTestId('sql-panel')
  await screen.findByTestId('diff-panel')
}

beforeEach(() => {
  pickerCalls = 0
  pickerDeferred = false
  pendingPickers = []
  engineCallsCount = 0
  // The real `pickDataFile` takes its File System Access path when this global
  // is a function; the handle is the public boundary the app already consumes.
  vi.stubGlobal(
    'showOpenFilePicker',
    vi.fn(async () => {
      pickerCalls += 1
      if (pickerDeferred) {
        await new Promise<void>((resolve) => {
          pendingPickers.push(resolve)
        })
      }
      return [fileHandle(new File(['id\n1\n'], 'tour.jsonl'))]
    }),
  )
  vi.spyOn(engineClient, 'open').mockImplementation(async () => {
    engineCallsCount += 1
    return FAKE_HANDLE
  })
  vi.spyOn(engineClient, 'schema').mockImplementation(async () => {
    engineCallsCount += 1
    return [...FAKE_SCHEMA]
  })
  vi.spyOn(engineClient, 'rowCount').mockImplementation(async () => {
    engineCallsCount += 1
    return 1
  })
  vi.spyOn(engineClient, 'fetchRange').mockImplementation(async () => {
    engineCallsCount += 1
    return {
      batch: fakeBatch() as unknown as EngineRangeResult['batch'],
      hasMore: false,
    }
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ADR 0057 capability tour — header entry', () => {
  it('renders exactly one Capabilities opener beside Help in idle and in ready', async () => {
    render(<App telemetry={fakeRuntime()} />)
    const cluster = screen.getByTestId('header-controls')
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')

    const idleOpeners = screen.getAllByTestId('capability-tour-open')
    expect(idleOpeners).toHaveLength(1)
    expect(idleOpeners[0]?.parentElement).toBe(cluster)
    expect(idleOpeners[0]?.getAttribute('aria-haspopup')).toBe('dialog')
    expect(idleOpeners[0]?.textContent).toBe(CAPABILITY_TOUR_OPEN_LABEL)
    expect(cluster.contains(screen.getByTestId('help-open'))).toBe(true)
    expect(screen.getAllByRole('button', { name: CAPABILITY_TOUR_OPEN_LABEL })).toHaveLength(1)

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await screen.findByTestId('schema-section')

    const readyOpeners = screen.getAllByTestId('capability-tour-open')
    expect(readyOpeners).toHaveLength(1)
    expect(readyOpeners[0]?.parentElement).toBe(cluster)
    expect(
      screen.getByTestId('open-flow').querySelector('[data-testid="capability-tour-open"]'),
    ).toBeNull()
    expect(screen.getAllByRole('button', { name: CAPABILITY_TOUR_OPEN_LABEL })).toHaveLength(1)
  })
})

describe('ADR 0057 capability tour — idle opening is navigation only', () => {
  it('opens a native dialog with no target buttons, no engine/picker request and no telemetry', () => {
    const emit = vi.fn()
    render(<App telemetry={fakeRuntime({ emit })} />)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')

    const callsBefore = engineCalls()
    const picksBefore = pickerCalls
    const emitsBefore = emit.mock.calls.length

    const opener = tourOpener()
    opener.focus()
    fireEvent.click(opener)

    const dialog = screen.getByTestId('capability-tour')
    expect(dialog.tagName).toBe('DIALOG')
    expect(screen.getByRole('dialog', { name: CAPABILITY_TOUR_TITLE })).toBe(dialog)
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(screen.getByTestId('capability-tour-not-ready').textContent).toBe(
      CAPABILITY_TOUR_NOT_READY_HINT,
    )
    // Idle: no section buttons and only the Close control.
    expect(dialog.querySelectorAll('button')).toHaveLength(1)
    expect(screen.queryByTestId('capability-tour-action-validate-contract')).toBeNull()

    expect(engineCalls()).toBe(callsBefore)
    expect(pickerCalls).toBe(picksBefore)
    expect(emit.mock.calls.length).toBe(emitsBefore)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')

    fireEvent.click(screen.getByTestId('capability-tour-close'))
    expect(screen.queryByTestId('capability-tour')).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(engineCalls()).toBe(callsBefore)
    expect(pickerCalls).toBe(picksBefore)
    expect(emit.mock.calls.length).toBe(emitsBefore)
  })

  it('closes on the native cancel (Escape) and returns focus to the opener', () => {
    render(<App telemetry={fakeRuntime()} />)
    const opener = tourOpener()
    opener.focus()
    fireEvent.click(opener)

    const dialog = screen.getByTestId('capability-tour')
    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(dialog, cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(screen.queryByTestId('capability-tour')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('does not leave any tour DOM, heading or tab stop behind when closed', () => {
    render(<App telemetry={fakeRuntime()} />)
    expect(screen.queryByTestId('capability-tour')).toBeNull()
    expect(screen.queryByRole('dialog', { name: CAPABILITY_TOUR_TITLE })).toBeNull()
    expect(screen.queryByRole('heading', { name: CAPABILITY_TOUR_TITLE })).toBeNull()

    const opener = tourOpener()
    fireEvent.click(opener)
    expect(screen.getByTestId('capability-tour')).toBeTruthy()
    fireEvent.click(screen.getByTestId('capability-tour-close'))
    expect(screen.queryByTestId('capability-tour')).toBeNull()
    expect(screen.queryByRole('heading', { name: CAPABILITY_TOUR_TITLE })).toBeNull()
  })
})

describe('ADR 0057 capability tour — modal arbitration (one owned surface at a time)', () => {
  it('is disabled while the first-run telemetry disclosure is open', () => {
    render(<App telemetry={fakeRuntime({ shouldShowDisclosure: () => true })} />)
    expect(screen.getByTestId('telemetry-disclosure')).toBeTruthy()
    expect(tourOpener().disabled).toBe(true)
    fireEvent.click(tourOpener())
    expect(screen.queryByTestId('capability-tour')).toBeNull()

    fireEvent.click(screen.getByTestId('telemetry-keep-on'))
    expect(screen.queryByTestId('telemetry-disclosure')).toBeNull()
    expect(tourOpener().disabled).toBe(false)
  })

  it('is disabled while Settings is open, and Help is disabled while the tour is open', () => {
    render(<App telemetry={fakeRuntime()} />)

    fireEvent.click(screen.getByTestId('settings-toggle'))
    expect(screen.getByTestId('settings-dialog')).toBeTruthy()
    expect(tourOpener().disabled).toBe(true)
    fireEvent.click(tourOpener())
    expect(screen.queryByTestId('capability-tour')).toBeNull()
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(tourOpener().disabled).toBe(false)

    fireEvent.click(tourOpener())
    expect(screen.getByTestId('capability-tour')).toBeTruthy()
    expect(helpOpener().disabled).toBe(true)
    fireEvent.click(helpOpener())
    expect(screen.queryByTestId('workbench-help')).toBeNull()
    expect(tourOpener().disabled).toBe(false)

    fireEvent.click(screen.getByTestId('capability-tour-close'))
    expect(helpOpener().disabled).toBe(false)
  })

  it('is disabled while Help is open and while Export is open, and re-enables on close', async () => {
    render(<App telemetry={fakeRuntime()} />)

    fireEvent.click(helpOpener())
    expect(screen.getByTestId('workbench-help')).toBeTruthy()
    expect(tourOpener().disabled).toBe(true)
    fireEvent.click(tourOpener())
    expect(screen.queryByTestId('capability-tour')).toBeNull()
    fireEvent.click(screen.getByTestId('help-close'))
    expect(tourOpener().disabled).toBe(false)

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await screen.findByTestId('schema-section')
    await screen.findByTestId('export-open')

    fireEvent.click(screen.getByTestId('export-open'))
    expect(screen.getByTestId('export-dialog')).toBeTruthy()
    expect(tourOpener().disabled).toBe(true)
    expect(helpOpener().disabled).toBe(true)
    fireEvent.click(screen.getByTestId('export-close'))
    expect(screen.queryByTestId('export-dialog')).toBeNull()
    expect(tourOpener().disabled).toBe(false)
  })

  it('is disabled while a replacement intent owns the shell', async () => {
    render(<App telemetry={fakeRuntime()} />)
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await screen.findByTestId('schema-section')
    await screen.findByTestId('sql-panel')
    expect(tourOpener().disabled).toBe(false)

    pickerDeferred = true
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await waitFor(() => {
      expect(pendingPickers).toHaveLength(1)
    })
    // The replacement picker intent is in flight: no second surface opens.
    expect(tourOpener().disabled).toBe(true)
    expect(helpOpener().disabled).toBe(true)
    fireEvent.click(tourOpener())
    expect(screen.queryByTestId('capability-tour')).toBeNull()

    await act(async () => {
      for (const resolve of pendingPickers.splice(0)) resolve()
    })
    await waitFor(() => {
      expect(tourOpener().disabled).toBe(false)
    })
  })
})

describe('ADR 0057 capability tour — ready-phase navigation', () => {
  it('reveals the mapped task and section on a target click, with no run and no session change', async () => {
    const emit = vi.fn()
    render(<App telemetry={fakeRuntime({ emit })} />)
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await screen.findByTestId('schema-section')
    await screen.findByTestId('sql-panel')
    await screen.findByTestId('diff-panel')

    const callsBefore = engineCalls()
    const picksBefore = pickerCalls
    const emitsBefore = emit.mock.calls.length
    const infoBefore = screen.getByTestId('table-info').textContent
    expect(screen.getByTestId('task-explore').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('section-toggle-validation').getAttribute('aria-expanded')).toBe(
      'false',
    )

    const opener = tourOpener()
    opener.focus()
    fireEvent.click(opener)
    expect(screen.getByTestId('capability-tour')).toBeTruthy()
    expect(screen.queryByTestId('capability-tour-not-ready')).toBeNull()

    // Opening the tour alone changes nothing about the session or engine.
    expect(engineCalls()).toBe(callsBefore)
    expect(pickerCalls).toBe(picksBefore)
    expect(emit.mock.calls.length).toBe(emitsBefore)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(screen.getByTestId('table-info').textContent).toBe(infoBefore)

    const action = screen.getByTestId('capability-tour-action-validate-contract')
    expect(action.textContent).toBe('Open Validation section')
    fireEvent.click(action)

    // The dialog closes and the existing reveal path activates Check and opens
    // Validation. Nothing runs and focus does not jump into a panel control.
    expect(screen.queryByTestId('capability-tour')).toBeNull()
    expect(screen.getByTestId('task-check').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('section-toggle-validation').getAttribute('aria-expanded')).toBe(
      'true',
    )
    expect(document.getElementById('section-validation-content')?.hidden).toBe(false)
    expect(screen.queryByTestId('validation-verdict')).toBeNull()
    expect(screen.queryByTestId('diff-result')).toBeNull()
    expect(engineCalls()).toBe(callsBefore)
    expect(pickerCalls).toBe(picksBefore)
    expect(emit.mock.calls.length).toBe(emitsBefore)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(screen.getByTestId('table-info').textContent).toBe(infoBefore)
    expect(screen.queryByTestId('section-summary-history')).toBeNull()
    // Focus returns to the opener (the dialog's standard close target), not to
    // a control inside the revealed section.
    expect(document.activeElement).toBe(opener)
  })

  it('maps every targeted capability to its owning task and opens the section', async () => {
    await openReady()
    // Schema and Profile are inner-disclosure sections (no shell toggle); the
    // other five are shell-managed sections whose toggle the reveal expands.
    const cases = [
      {
        id: 'explore-inspect',
        action: 'Open Schema section',
        task: 'explore',
        section: 'schema',
        managed: false,
      },
      {
        id: 'query-sql',
        action: 'Open SQL section',
        task: 'explore',
        section: 'sql',
        managed: true,
      },
      {
        id: 'profile-filter',
        action: 'Open Profile section',
        task: 'explore',
        section: 'profile',
        managed: false,
      },
      {
        id: 'validate-contract',
        action: 'Open Validation section',
        task: 'check',
        section: 'validation',
        managed: true,
      },
      {
        id: 'stage-repairs-export',
        action: 'Open Editing section',
        task: 'change',
        section: 'editing',
        managed: true,
      },
      {
        id: 'compare-versions',
        action: 'Open Compare section',
        task: 'check',
        section: 'compare',
        managed: true,
      },
      {
        id: 'prepare-pipeline',
        action: 'Open Pipeline section',
        task: 'prepare',
        section: 'pipeline',
        managed: true,
      },
    ] as const

    for (const entry of cases) {
      fireEvent.click(tourOpener())
      const button = screen.getByTestId(`capability-tour-action-${entry.id}`)
      expect(button.textContent).toBe(entry.action)
      fireEvent.click(button)
      expect(screen.queryByTestId('capability-tour')).toBeNull()
      expect(screen.getByTestId(`task-${entry.task}`).getAttribute('aria-checked')).toBe('true')
      expect(document.getElementById(`section-${entry.section}-content`)?.hidden).toBe(false)
      if (entry.managed) {
        expect(
          screen.getByTestId(`section-toggle-${entry.section}`).getAttribute('aria-expanded'),
        ).toBe('true')
      }
    }
  })

  it('keeps the Close label from the tour constants', async () => {
    await openReady()
    fireEvent.click(tourOpener())
    expect(screen.getByTestId('capability-tour-close').textContent).toBe(
      CAPABILITY_TOUR_CLOSE_LABEL,
    )
  })
})
