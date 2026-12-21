// SPDX-License-Identifier: AGPL-3.0-or-later

import { StrictMode, type ReactElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EngineTableHandle } from '@assay/engine-duckdb'
import {
  WORKBENCH_HELP_CLOSE_LABEL,
  WORKBENCH_HELP_OPEN_LABEL,
  WORKBENCH_HELP_TITLE,
  WorkbenchHelp,
} from './WorkbenchHelp'
import { App } from '../App'
import type { WebTelemetryRuntime } from '../telemetry/runtime'
import type { ArrowTableLike } from '../grid/provider'
import { WORKBENCH_TASKS } from '../workbench/tasks'

/**
 * The App composition root is exercised with the picker/engine boundaries faked
 * and a fake telemetry runtime injected (the `App.telemetry` posture), so the
 * modal-arbitration pins below are the real wiring, not a re-implementation.
 */
const FAKE_HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }

function fakeBatch(): ArrowTableLike {
  const columns = [{ get: () => 1 }, { get: () => 'SG' }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } }> => ({
    source: { getFile: async () => new File(['id\n1\n'], 'guide.jsonl') },
  }),
}))

vi.mock('../lib/engine', () => ({
  engineClient: {
    open: async () => FAKE_HANDLE,
    schema: async () => [{ name: 'id', type: 'BIGINT' }],
    rowCount: async () => 1,
    fetchRange: async () => ({ batch: fakeBatch(), hasMore: false }),
    dispose: async () => undefined,
  },
}))

vi.mock('../sql/SqlPanel', () => ({ SqlPanel: () => null }))
vi.mock('../profile/ProfilePanel', () => ({ ProfilePanel: () => null }))

function fakeRuntime(overrides: Partial<WebTelemetryRuntime> = {}): WebTelemetryRuntime {
  let pending = true
  return {
    surface: 'web',
    hardOff: false,
    endpointConfigured: true,
    emit: vi.fn(),
    flush: vi.fn(async () => undefined),
    getPreference: () => 'on',
    setPreference: vi.fn(),
    isEnabledNow: () => true,
    shouldShowDisclosure: () => pending,
    markDisclosureShown: vi.fn(() => {
      pending = false
    }),
    dispose: vi.fn(),
    ...overrides,
  }
}

/**
 * rd-7 (D-03) — the one global Help guide.
 *
 * The browser leg (`tests/e2e/workbench-help.spec.ts`) proves the real modal
 * behaviour (top-layer inertness, Tab containment, Esc, focus return, axe in
 * both schemes, 1024/1440/900). These component pins are the fast complement,
 * grouped so one assertion cannot be true three ways:
 *
 * - **Copy gate.** Every approved §4 string is compared ONCE, byte-exactly,
 *   against an INDEPENDENT literal — and ordered by document position, not by
 *   `indexOf` on concatenated text. The four task purposes are additionally
 *   checked against the task strip's own source of truth (`workbench/tasks.ts`)
 *   so the guide and the strip cannot drift apart.
 * - **Focus.** Opening, boundary Tab wrap (including focus that escaped to the
 *   page body) and unmount restore.
 * - **Arbitration.** One owned surface at a time, at App level.
 *
 * Privacy (ADR 0025): the suite asserts the guide carries no value of any kind
 * — no file name, path, row count or dataset content. It does NOT spy for
 * telemetry: `WorkbenchHelp` takes only `onClose` (no runtime, no context, no
 * engine), so an `emit` spy could never be called and the assertion could never
 * fail.
 */

/** §4 approved copy, byte-exact, as literals (never imported from the component). */
const APPROVED = {
  title: 'Workbench guide',
  openLabel: 'Help',
  closeLabel: 'Close',
  whatThisIs:
    'Inspect, check, change and deliver a dataset without leaving this machine. Nothing is uploaded; the file you open is never modified. Changes are staged in this session and exported as a new copy.',
  tasks: [
    'Explore — Understand what is in the file: fields, filters, query and statistics.',
    'Check — Find quality issues or explain differences between two versions.',
    'Change — Make a reversible repair, review staged operations and deliver a copy.',
    'Prepare — Run deterministic steps and inspect gate and delivery evidence.',
  ],
  taskNote:
    'Choose a task to see the sections it uses. Grid and Record stay available in every task.',
  /** The §4-3 code span, on its own (the paragraph around it is `formats`). */
  host: 'extensions.duckdb.org',
  formats:
    "Reads Parquet, CSV, JSONL/NDJSON and JSON; Arrow is an export format, not an input. This browser app may download DuckDB's Parquet or JSON reader from extensions.duckdb.org the first time it opens such a file, so opening one without a network connection is not guaranteed. The desktop app ships those readers locally.",
  keyboard:
    'The task strip is a radio group: arrow keys move between tasks, Home and End jump to the first and last. Section links move focus to the section. In the grid, arrows move the focused cell and Enter opens the editor. Esc closes a dialog.',
} as const

/** A control's disabled state (this repo has no jest-dom matchers). */
function helpOpener(): HTMLButtonElement {
  const element = screen.getByTestId('help-open')
  if (!(element instanceof HTMLButtonElement)) throw new Error('the opener must be a <button>')
  return element
}

function dialog(): HTMLDialogElement {
  const element = screen.getByTestId('workbench-help')
  if (!(element instanceof HTMLDialogElement)) {
    throw new Error(`the guide must be a native <dialog>, got <${element.tagName.toLowerCase()}>`)
  }
  return element
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/**
 * One approved literal: how to read it off the rendered guide, and what it must
 * say. `const:` reads an exported constant, `help-formats:code` reads the
 * `<code>` child of a testid (so re-rendering the host as plain text fails the
 * row instead of passing on the paragraph), everything else reads a testid.
 */
interface CopyRow {
  readonly key: string
  readonly expected: string
  /** Extra literals `expected` must contain (the task strip's own source). */
  readonly alsoContains?: readonly string[]
}

function readApproved(key: string): string {
  if (key === 'const:title') return WORKBENCH_HELP_TITLE
  if (key === 'const:openLabel') return WORKBENCH_HELP_OPEN_LABEL
  if (key === 'const:closeLabel') return WORKBENCH_HELP_CLOSE_LABEL
  const [testId = '', child] = key.split(':')
  const element = screen.getByTestId(testId)
  return (
    (child === undefined
      ? element.textContent
      : (element.querySelector(child)?.textContent ?? '')) ?? ''
  )
}

/**
 * The approved §4 copy, one row per literal: the three exported constants, the
 * four approved paragraphs, the four task lines (name → purpose) and the DuckDB
 * extension host as a real `<code>` span.
 */
const COPY_ROWS: readonly CopyRow[] = [
  { key: 'const:title', expected: APPROVED.title },
  { key: 'const:openLabel', expected: APPROVED.openLabel },
  { key: 'const:closeLabel', expected: APPROVED.closeLabel },
  { key: 'help-what-this-is', expected: APPROVED.whatThisIs },
  // The guide imports the strip's name and purpose instead of retyping them, so
  // the approved literal must contain both: the two cannot drift apart.
  ...WORKBENCH_TASKS.map((task, index): CopyRow => ({
    key: `help-task-${task.id}`,
    expected: APPROVED.tasks[index] as string,
    alsoContains: [task.name, task.purpose],
  })),
  { key: 'help-formats:code', expected: APPROVED.host },
  { key: 'help-task-note', expected: APPROVED.taskNote },
  { key: 'help-formats', expected: APPROVED.formats },
  { key: 'help-keyboard', expected: APPROVED.keyboard },
  { key: 'help-close', expected: APPROVED.closeLabel },
]

/** The approved §4 reading order: what this is → the four tasks → note → formats → keyboard. */
const APPROVED_ORDER = [
  'help-what-this-is',
  'help-tasks',
  'help-task-explore',
  'help-task-check',
  'help-task-change',
  'help-task-prepare',
  'help-task-note',
  'help-formats',
  'help-keyboard',
] as const

/**
 * One focus claim per row: where focus is before the gesture, the gesture, and
 * where focus must land. `from: 'outside'` is the page body — what Chromium's
 * `document.activeElement` reports when the UA hands focus to browser chrome
 * past the last stop; the guide's document-level listener must still wrap it.
 * `key: null` is the guide's own initial focus (no gesture).
 */
interface FocusRow {
  readonly claim: string
  readonly from: 'close' | 'body' | 'title' | 'outside'
  readonly key: 'Tab' | null
  readonly shift?: boolean
  /** true = the guide consumes the Tab (the wrap); false = it passes through. */
  readonly consumed?: boolean
  readonly landsOn: 'close' | 'body' | 'title'
}

const FOCUS_ROWS: readonly FocusRow[] = [
  // Focus starts on the title — the reading start, never the Close control.
  { claim: 'focus starts on the reading-start title', from: 'title', key: null, landsOn: 'title' },
  // Tab on the last stop wraps to the first (the event is consumed).
  {
    claim: 'Tab on the last stop wraps to the body',
    from: 'close',
    key: 'Tab',
    consumed: true,
    landsOn: 'body',
  },
  // Shift+Tab on the first stop wraps to the last…
  {
    claim: 'Shift+Tab on the first stop wraps to the Close control',
    from: 'body',
    key: 'Tab',
    shift: true,
    consumed: true,
    landsOn: 'close',
  },
  // …and Shift+Tab from the reading-start title also lands on the last stop.
  {
    claim: 'Shift+Tab from the title lands on the Close control',
    from: 'title',
    key: 'Tab',
    shift: true,
    consumed: true,
    landsOn: 'close',
  },
  // A Tab that stays inside is never consumed.
  {
    claim: 'a Tab that stays inside is never consumed',
    from: 'body',
    key: 'Tab',
    consumed: false,
    landsOn: 'body',
  },
  // Focus that escaped to the page body must still be pulled back in.
  {
    claim: 'focus that escaped to the page body still wraps',
    from: 'outside',
    key: 'Tab',
    consumed: true,
    landsOn: 'body',
  },
]

/** Unmount focus restore, in a plain tree and under StrictMode's double effect. */
const UNMOUNT_ROWS: readonly {
  readonly mode: string
  readonly wrap: (children: ReactElement) => ReactElement
}[] = [
  { mode: 'plain', wrap: (children) => children },
  { mode: 'StrictMode', wrap: (children) => <StrictMode>{children}</StrictMode> },
]

describe('rd-7 WorkbenchHelp — one native modal guide', () => {
  it('opens as a native <dialog> with the approved accessible name', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    render(<WorkbenchHelp onClose={() => undefined} />)

    const surface = dialog()
    expect(surface.tagName).toBe('DIALOG')
    expect(showModal).toHaveBeenCalledTimes(1)
    expect(surface.open).toBe(true)
    expect(surface.getAttribute('aria-labelledby')).toBe('workbench-help-title')
    expect(document.getElementById('workbench-help-title')?.textContent).toBe(APPROVED.title)
    // The accessible name really resolves through the labelled heading.
    expect(screen.getByRole('dialog', { name: APPROVED.title })).toBe(surface)
  })

  it.each(COPY_ROWS)('renders the approved copy for $key, byte-exactly', (row) => {
    render(<WorkbenchHelp onClose={() => undefined} />)
    expect(readApproved(row.key)).toBe(row.expected)
    for (const needle of row.alsoContains ?? []) {
      expect(row.expected, `${row.key} reuses the task strip's own ${needle}`).toContain(needle)
    }
  })

  it('keeps the approved section order', () => {
    render(<WorkbenchHelp onClose={() => undefined} />)

    // Document order, compared as the ordered list of the approved blocks'
    // testids: a section moved above another fails here even if every string
    // still renders byte-exactly.
    const rendered = Array.from(
      screen.getByTestId('workbench-help-body').querySelectorAll('[data-testid]'),
    )
      .map((element) => element.getAttribute('data-testid') ?? '')
      .filter((testId) => (APPROVED_ORDER as readonly string[]).includes(testId))
    expect(rendered).toEqual([...APPROVED_ORDER])
  })

  it.each(FOCUS_ROWS)('keeps focus inside the guide — $claim', (row) => {
    render(<WorkbenchHelp onClose={() => undefined} />)
    const title = document.getElementById('workbench-help-title')
    const body = screen.getByTestId('workbench-help-body')
    const close = screen.getByTestId('help-close')
    const stop = (name: FocusRow['landsOn']): HTMLElement =>
      name === 'title' ? (title as HTMLElement) : name === 'body' ? body : close

    // The title is the `tabindex="-1"` reading start, never a tab stop.
    expect(title?.getAttribute('tabindex')).toBe('-1')

    if (row.key === null) {
      expect(document.activeElement).toBe(title)
      expect(document.activeElement).not.toBe(close)
      return
    }

    if (row.from === 'outside') {
      // Nothing inside the guide holds focus: the UA moved it to the chrome,
      // which `document.activeElement` reports as the page body.
      ;(document.activeElement as HTMLElement | null)?.blur()
      expect(dialog().contains(document.activeElement)).toBe(false)
    } else {
      stop(row.from).focus()
      expect(document.activeElement).toBe(stop(row.from))
    }
    const target = row.from === 'outside' ? document.body : stop(row.from)

    expect(fireEvent.keyDown(target, { key: 'Tab', shiftKey: row.shift === true })).toBe(
      !row.consumed,
    )
    expect(document.activeElement).toBe(stop(row.landsOn))
  })

  it.each(UNMOUNT_ROWS)('restores focus to the opener on unmount ($mode)', (row) => {
    const onClose = vi.fn()
    const opener = document.createElement('button')
    opener.type = 'button'
    document.body.append(opener)
    opener.focus()
    expect(document.activeElement).toBe(opener)

    const { unmount } = render(row.wrap(<WorkbenchHelp onClose={onClose} />))
    // One modal, and opening it moved focus out of the opener.
    expect(screen.getAllByTestId('workbench-help')).toHaveLength(1)
    expect(document.activeElement).not.toBe(opener)

    // Unmounting (what the parent does for BOTH close paths) restores focus to
    // the control that opened the guide exactly once, and never calls onClose:
    // the parent owns the open state, not the dialog.
    unmount()
    expect(document.activeElement).toBe(opener)
    expect(onClose).not.toHaveBeenCalled()
    opener.remove()
  })

  it('calls onClose for the native cancel (Esc) event and prevents the UA close', () => {
    const onClose = vi.fn()
    render(<WorkbenchHelp onClose={onClose} />)
    const surface = dialog()
    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(surface, cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('invokes the latest onClose even when the parent passes a fresh callback', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(<WorkbenchHelp onClose={first} />)
    rerender(<WorkbenchHelp onClose={second} />)
    fireEvent.click(screen.getByTestId('help-close'))
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('carries no dataset value, no file name and no link out', () => {
    // The component takes no telemetry context at all: rendering it inside the
    // provider-less tree below would throw if it ever reached for one. There is
    // no `emit` spy to assert on — `WorkbenchHelp` has no telemetry seam (its
    // props are `onClose` only), so such an assertion could never fail.
    render(<WorkbenchHelp onClose={() => undefined} />)
    const text = dialog().textContent ?? ''
    expect(text).not.toMatch(/\.parquet|\.csv|\.jsonl|\.json\b/i)
    expect(text).not.toMatch(/\b\d+\s?(rows?|columns?|files?)\b/i)
    expect(text).not.toMatch(/[/\\][\w.-]+[/\\]/)
    // No link out and no image: the guide is text only.
    expect(dialog().querySelectorAll('a, img, iframe, form')).toHaveLength(0)
  })
})

/**
 * Modal arbitration (contract §2/§5). One owned surface at a time, reusing the
 * existing app-local ownership: Export, Settings and the first-run disclosure
 * each already own their open state, and Help joins that set instead of adding
 * a modal manager or a second trap.
 *
 * Direction "another surface open ⇒ Help cannot open" is pinned here, because
 * it is App's own state (the opener is disabled, so neither click nor Tab can
 * reach it). The reverse direction — "Help open ⇒ nothing else can open" — is
 * the browser's native top-layer inertness, which has no jsdom equivalent, so
 * `tests/e2e/workbench-help.spec.ts` proves it with real pointer and keyboard
 * events instead of a fake here.
 *
 * Each row asserts the same three beats: the opener is disabled while the
 * surface owns the modal, a click on it does not open the guide, and the opener
 * is enabled again once that surface closes. The Settings panel's OWN focus
 * return is not tested here: it is not Help behaviour at all (owner:
 * `tests/e2e/workbench-help.spec.ts`, "each close returns its own focus").
 */
interface GuardRow {
  readonly surface: string
  /** Click to open the surface, or `null` when it opens with the frame. */
  readonly openVia: string | null
  readonly closeVia: string
  /** True when the surface needs the ready frame (the export dialog lives in it). */
  readonly ready: boolean
  /** True when the surface IS the first-run disclosure (it opens with the frame). */
  readonly firstRun: boolean
  /**
   * A marker that exists only while the surface is open. Settings has none: its
   * dialog is always rendered and `hidden`-toggled, so an existence check there
   * could never fail.
   */
  readonly openMarker: string | null
}

const GUARD_ROWS: readonly GuardRow[] = [
  {
    surface: 'the export dialog',
    openVia: 'export-open',
    closeVia: 'export-close',
    ready: true,
    firstRun: false,
    openMarker: 'export-dialog',
  },
  {
    surface: 'the telemetry Settings panel',
    openVia: 'settings-toggle',
    closeVia: 'settings-close',
    ready: false,
    firstRun: false,
    openMarker: null,
  },
  {
    surface: 'the first-run telemetry disclosure',
    openVia: null,
    closeVia: 'telemetry-keep-on',
    ready: false,
    firstRun: true,
    openMarker: 'telemetry-disclosure',
  },
]

describe('rd-7 Help modal arbitration (one owned surface at a time)', () => {
  it.each(GUARD_ROWS)('disables the guide opener while $surface is open', async (row) => {
    // The first-run disclosure is the one surface that must be open on mount;
    // every other row starts from a shell with no modal owner.
    render(
      <App telemetry={fakeRuntime(row.firstRun ? {} : { shouldShowDisclosure: () => false })} />,
    )
    if (row.ready) {
      await act(async () => {
        fireEvent.click(screen.getByTestId('open-button'))
      })
      await screen.findByTestId('export-open')
    }
    if (row.openVia !== null) {
      // Baseline: nothing owns the modal, so the guide opener is reachable.
      expect(helpOpener().disabled).toBe(false)
      fireEvent.click(screen.getByTestId(row.openVia))
    }

    if (row.openMarker !== null) expect(screen.getByTestId(row.openMarker)).toBeTruthy()
    expect(helpOpener().disabled).toBe(true)
    // Disabled — not merely ignored: a synthetic activation opens nothing.
    fireEvent.click(screen.getByTestId('help-open'))
    expect(screen.queryByTestId('workbench-help')).toBeNull()

    fireEvent.click(screen.getByTestId(row.closeVia))
    expect(helpOpener().disabled).toBe(false)
    if (row.openMarker !== null) expect(screen.queryByTestId(row.openMarker)).toBeNull()
  })

  /**
   * Both close paths, at App level: the guide opens from the header and gives
   * focus back to that header control, whether it closes through the native
   * `cancel` event (Esc) or through its own Close control.
   */
  it.each([
    { via: 'the native cancel (Esc) event', how: 'cancel' as const },
    { via: 'the Close control', how: 'control' as const },
  ])('closes through $via and returns focus to the opener', ({ how }) => {
    render(<App telemetry={fakeRuntime({ shouldShowDisclosure: () => false })} />)
    const opener = helpOpener()
    opener.focus()
    fireEvent.click(opener)

    const surface = screen.getByTestId('workbench-help')
    // Focus is inside the guide, not on the opener it came from.
    expect(document.activeElement).not.toBe(opener)
    expect(surface.contains(document.activeElement)).toBe(true)
    // The guide is the only dialog that can be open here: Export is rendered
    // only while open (Settings is the always-rendered, hidden panel).
    expect(screen.queryByTestId('export-dialog')).toBeNull()

    if (how === 'cancel') {
      fireEvent(surface, new Event('cancel', { cancelable: true }))
    } else {
      fireEvent.click(screen.getByTestId('help-close'))
    }

    expect(screen.queryByTestId('workbench-help')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('help-open'))
  })
})
