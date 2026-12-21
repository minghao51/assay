// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GridViewportModel } from '@assay/grid'
import { App, openControlBlocked } from './App'
import type { ArrowTableLike } from './grid/provider'

/**
 * WF-06 — ready-state replacement lifecycle driven through the REAL `App`
 * composition root with only the picker/engine boundaries faked (the
 * `App.column-ops` posture). The gate, the intent machine, the candidate
 * preparation, the atomic adoption and every notice are real code.
 *
 * Copy is pinned as INDEPENDENT literals here (never imported from
 * `replace/messages.ts`), like the export/help precedent — but only ONCE per
 * claim: the byte-exact guard copy belongs to `replace/ReplaceGuard.test.tsx`
 * (`:74-99`) and `tests/e2e/replace-guard.spec.ts` (`:232-243`), the open-failure
 * classification truth table to `edit/session.test.ts` (`:298-425`) and the
 * `History · N pending` summary to `App.section-summaries.test.tsx` (`:315`).
 * This file keeps the App-level wiring: it asserts that the composed app routes
 * each lifecycle path through the approved copy and, above all, that every
 * NON-adoption path leaves the live session byte-identical.
 *
 * Structure (one `it.each` per lifecycle family, existing cases as rows):
 *
 * - the dirty guard's exit paths (Stay / Escape / export-first), with the
 *   adopting exit covered by the T5 case below;
 * - every non-adoption path for the panel-local drafts (Stay, picker cancel,
 *   candidate failures, the held preparation window);
 * - the candidate-failure stage table (cause per stage, C14 detail confinement);
 * - the K17 "Open is blocked" DOM table across every phase and owned surface;
 * - the C15/C16 lifecycle independence from higher-priority refusals.
 *
 * Layer: RTL (happy-dom). The real-engine/browser legs live in
 * `tests/e2e/replace-guard.spec.ts`; the RTL-only legs (native picker
 * cancellation/refusal, supersession, the native guard `cancel` event) are
 * labelled below because Playwright cannot dismiss an OS chooser.
 */

const APPROVED = {
  guardTitle: 'Replace this session?',
  guardStaged:
    'This session has staged changes that are not saved. Opening another dataset replaces the session, its staged edits, its undo history, and any validation or comparison results.',
  guardExport: 'Session changes are not saved automatically. Export a copy to keep them.',
  guardStays:
    'If you cancel the file chooser, or the file cannot be opened, this session stays as it is.',
  stay: 'Stay',
  export: 'Export a copy…',
  choose: 'Choose a replacement file…',
  pickerNotice: 'Nothing was opened. This session is unchanged.',
  progress: 'Opening the new file… The current session stays open until it is ready.',
  retry: 'Choose a different file…',
  busy: 'Finish the current opening first.',
  draft: 'Finish or cancel the cell you are editing first.',
  settling:
    'This session is still finishing a change. Replacement stays unavailable until it finishes.',
  cast: 'A column type check is still running. Replacement stays unavailable until it finishes.',
} as const

/** C10's cause sentences (our own closed vocabulary, never engine text). */
const UNSUPPORTED_CAUSE =
  'The file could not be opened. This file type is not supported — open a .parquet, .csv, .jsonl or .json file.'
const UNREADABLE_CAUSE =
  'The file could not be opened. The file could not be read. It may be corrupt, truncated, or not the format its name suggests.'
const FAILURE_SUFFIX = ' Nothing in this session changed.'
/** UG-5's cause-neutral sentence (the classified `unknown` cause). */
const NEUTRAL_CAUSE = 'The file could not be opened. You can try another file.'

const SCHEMA_A = [
  { name: 'id', type: 'BIGINT' },
  { name: 'label', type: 'VARCHAR' },
  // A BOOLEAN column: its editor has no blur handler, which is what makes the
  // G3-vs-C16 precedence proof meaningful (v5 §3.2.1).
  { name: 'flag', type: 'BOOLEAN' },
]
const SCHEMA_B = [
  { name: 'order_id', type: 'BIGINT' },
  { name: 'region', type: 'VARCHAR' },
]

interface Pick {
  readonly file?: File
  readonly cancel?: boolean
  readonly getFileError?: Error
}

interface VirtualItem {
  index: number
  key: string
  start: number
  size: number
}

const h = vi.hoisted(() => ({
  /** The one virtual row this harness renders (happy-dom has no layout). */
  rows: [{ index: 0, key: '0', start: 0, size: 28 }] as VirtualItem[],
  /** Picks queued by each test; the picker resolves them in order. */
  picks: [] as Pick[],
  /** Pick requests, so a test can assert the chooser really opened. */
  pickRequests: 0,
  /** For each picker call: was the guard `<dialog>` still open at that moment? */
  pickSawOpenGuard: [] as boolean[],
  /** Held cast pre-checks (N17): one resolver per column in call order. */
  castHold: false,
  castHeld: [] as Array<{
    column: string
    resolve: (result: { hasNonConvertibleValues: boolean }) => void
  }>,
  /** When set, the candidate's engine schema equals the live SCHEMA_A. */
  sameSchema: false,
  /** Parks the NEXT `engine.open` (the `opening-candidate` window). */
  upcomingOpenGate: null as Promise<void> | null,
  /** Counting dataset session (a non-adoption path must not reset anything). */
  beginCalls: 0,
  token: 0,
  resets: [] as Array<() => void>,
  session: null as Record<string, unknown> | null,
  /** Open calls (candidate ids in order). */
  openCalls: [] as string[],
  nextTableId: 1,
  /** Rejects the NEXT `engine.open` with this message (T9). */
  openFailure: null as string | null,
  /** Rejects the NEXT `engine.schema` (the candidate BASE read, pre-provider). */
  schemaFailure: null as string | null,
  /**
   * N9: fail the N-th `engine.schema` call made FOR THE CANDIDATE handle. Call 1
   * is the explicit base read in App; call 2 is `provider.schema()` inside
   * `GridViewportModel.load()` — i.e. a genuine provider/model-load rejection.
   */
  schemaFailureAtCandidateCall: null as number | null,
  candidateSchemaCalls: 0,
  /** Rejects the NEXT `engine.rowCount` (T9b). */
  rowCountFailure: null as string | null,
  /** Holds the next model `refresh()` until released (N4/N15). */
  refreshGate: null as Promise<void> | null,
  refreshCalls: 0,
  /** Emitted telemetry event names. */
  events: [] as string[],
}))

function fakeBatch(columns: readonly { name: string; type?: string }[]): ArrowTableLike {
  const value = (index: number): unknown => {
    if (index === 0) return 1
    // BOOLEAN column: a real boolean cell, so its boolean editor opens cleanly.
    if (columns[index]?.type === 'BOOLEAN') return true
    return 'x'
  }
  const cells = columns.map((_, index) => ({ get: () => value(index) }))
  return {
    numRows: 1,
    numCols: cells.length,
    getChildAt: (index: number) => cells[index] ?? null,
  }
}

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({
    getVirtualItems: () => h.rows,
    getTotalSize: () => h.rows.length * 28,
    scrollToIndex: vi.fn(),
  }),
}))

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } } | null> => {
    h.pickRequests += 1
    const guard = document.querySelector<HTMLDialogElement>('[data-testid="replace-guard"]')
    h.pickSawOpenGuard.push(guard?.open === true)
    const next = h.picks.shift()
    if (next === undefined || next.cancel === true) return null
    if (next.getFileError !== undefined) {
      return {
        source: {
          getFile: () => Promise.reject(next.getFileError),
        },
      }
    }
    const file = next.file ?? new File(['order_id,region\n1,SG\n'], 'replacement.csv')
    return { source: { getFile: async () => file } }
  },
}))

/**
 * WF-06 (K14): a behaviourally identical dataset session that COUNTS
 * `beginSession`. Every per-domain slot (editing, validation, diff, pipeline,
 * app-local requests) is reset only through it, so "no adoption ⇒ no reset" is
 * a single observable proof for all of them.
 */
vi.mock('./sessions/session-reset', () => ({
  useDatasetSession: () => {
    if (h.session === null) {
      h.session = {
        tokenRef: {
          get current(): number {
            return h.token
          },
        },
        beginSession: () => {
          h.beginCalls += 1
          h.token += 1
          for (const reset of h.resets) reset()
          // C03b: the registry reports its value-free outcome; these pins never
          // inject a reset fault (the faulted-adoption journey lives in
          // `App.session-fault.test.tsx`).
          return { token: h.token, faults: [] }
        },
        registerReset: (reset: () => void) => {
          h.resets.push(reset)
          return () => {
            h.resets = h.resets.filter((registered) => registered !== reset)
          }
        },
      }
    }
    return h.session
  },
}))

vi.mock('./lib/engine', () => {
  const engineClient = {
    open: async (): Promise<{ kind: 'table'; id: string }> => {
      if (h.openFailure !== null) {
        const message = h.openFailure
        h.openFailure = null
        throw new Error(message)
      }
      const gate = h.upcomingOpenGate
      if (gate !== null) {
        h.upcomingOpenGate = null
        await gate
      }
      const id = `t${String(h.nextTableId)}`
      h.nextTableId += 1
      h.openCalls.push(id)
      return { kind: 'table', id }
    },
    schema: async (handle: { id: string }) => {
      if (h.schemaFailure !== null) {
        const message = h.schemaFailure
        h.schemaFailure = null
        throw new Error(message)
      }
      if (handle.id !== 't1') {
        h.candidateSchemaCalls += 1
        if (h.candidateSchemaCalls === h.schemaFailureAtCandidateCall) {
          throw new Error('provider read failed during model.load')
        }
      }
      return handle.id === 't1' || h.sameSchema ? SCHEMA_A : SCHEMA_B
    },
    rowCount: async (): Promise<number> => {
      if (h.rowCountFailure !== null) {
        const message = h.rowCountFailure
        h.rowCountFailure = null
        throw new Error(message)
      }
      return 1
    },
    fetchRange: async (_handle: unknown, window: { startRow: number }) => ({
      batch: fakeBatch(window.startRow === 0 ? SCHEMA_A : SCHEMA_B),
      hasMore: false,
    }),
    overlaySchema: async () => SCHEMA_A,
    overlayRowCount: async () => 1,
    fetchOverlayRange: async () => ({ batch: fakeBatch(SCHEMA_A), hasMore: false }),
    // N17: held cast pre-checks, resolved by the test in any order; the held
    // outcome can be committing (false) or non-committing (true).
    overlayCastCheck: (
      _handle: unknown,
      _overlay: unknown,
      options: { readonly column: string },
    ): Promise<{ hasNonConvertibleValues: boolean }> =>
      new Promise((resolve) => {
        if (h.castHold) {
          h.castHeld.push({ column: options.column, resolve })
          return
        }
        resolve({ hasNonConvertibleValues: false })
      }),
    dispose: async () => undefined,
  }
  return { engineClient }
})

// The SQL panel is deliberately REAL here (K14/item 9): its local draft is one
// of the adoption-disposable surfaces this file proves. Only the engine-calling
// Profile panel stays faked (unrelated to this row).
vi.mock('./profile/ProfilePanel', () => ({ ProfilePanel: () => null }))

/** Inert telemetry whose emitted event names are recorded for assertions. */
function fakeRuntime(options: { readonly disclosure?: boolean } = {}): Record<string, unknown> {
  return {
    surface: 'web',
    hardOff: false,
    endpointConfigured: false,
    emit: (name: string) => {
      h.events.push(name)
    },
    flush: async () => undefined,
    getPreference: () => 'off',
    setPreference: () => undefined,
    isEnabledNow: () => false,
    shouldShowDisclosure: () => options.disclosure === true,
    markDisclosureShown: () => undefined,
    dispose: () => undefined,
  }
}

/** Parse C10 into its classified cause and the raw detail disclosure. */
function failureText(): string {
  return screen.getByTestId('replace-error-text').textContent ?? ''
}

beforeEach(() => {
  h.picks = []
  h.pickRequests = 0
  h.pickSawOpenGuard = []
  h.castHold = false
  h.castHeld = []
  h.sameSchema = false
  h.upcomingOpenGate = null
  h.beginCalls = 0
  h.token = 0
  h.resets = []
  h.session = null
  h.openCalls = []
  h.nextTableId = 1
  h.openFailure = null
  h.schemaFailure = null
  h.schemaFailureAtCandidateCall = null
  h.candidateSchemaCalls = 0
  h.rowCountFailure = null
  h.refreshGate = null
  h.refreshCalls = 0
  h.events = []
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** Render and open the first dataset through the (idle) legacy open flow. */
async function openFirstDataset(): Promise<void> {
  h.picks = [{ file: new File(['id,label\n1,x\n'], 'first.csv') }]
  render(<App telemetry={fakeRuntime() as never} />)
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
  await waitFor(() => {
    expect(screen.queryAllByTestId('grid-header-cell').length).toBeGreaterThan(0)
  })
  expect(h.openCalls).toEqual(['t1'])
}

/** Click the ready-state Open control (the gesture gate's only entry). */
async function clickReadyOpen(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
}

/**
 * The live dataset's effective column names — the observable identity signal
 * here, because this harness mocks the engine-calling SQL/Profile panels that
 * would otherwise render the engine handle id.
 */
function liveColumns(): string[] {
  return screen
    .queryAllByTestId('grid-header-cell')
    .map((cell) => cell.getAttribute('data-col-name') ?? '')
}

/**
 * Park the next model `refresh()` so a history commit stays in flight. Returns
 * the release callback and the spy (some rows pin that the model really did
 * refresh once released).
 */
function holdNextRefresh() {
  let release: () => void = () => undefined
  h.refreshGate = new Promise<void>((resolve) => {
    release = resolve
  })
  const original = GridViewportModel.prototype.refresh
  const refresh = vi
    .spyOn(GridViewportModel.prototype, 'refresh')
    .mockImplementation(async function (this: GridViewportModel) {
      h.refreshCalls += 1
      const gate = h.refreshGate
      h.refreshGate = null
      if (gate !== null) await gate
      return original.call(this)
    })
  return {
    release: () => {
      release()
    },
    refresh,
  }
}

const COLUMNS_A = ['id', 'label', 'flag']
const COLUMNS_B = ['order_id', 'region']

describe('WF-06 — clean session: choose, prepare, adopt once', () => {
  it('adopts a clean replacement synchronously and retires the previous app-local request', async () => {
    await openFirstDataset()
    // Open the record dock on the live session: it must not survive adoption.
    await waitFor(() => {
      expect(screen.queryByTestId('grid-row')?.getAttribute('data-status')).toBe('ready')
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('grid-row'))
    })
    await screen.findByTestId('record-inspector')

    const refresh = vi.spyOn(GridViewportModel.prototype, 'refresh')
    h.picks = [{ file: new File(['order_id,region\n1,SG\n'], 'orders.csv') }]
    await clickReadyOpen()
    await waitFor(() => {
      expect(h.openCalls).toEqual(['t1', 't2'])
    })
    // One synchronous adoption: no extra refresh.
    expect(refresh).not.toHaveBeenCalled()
    // The UNIQUE claim of this case: the record request is an app-local slot
    // owned by the session, so adoption retires it with everything else (no
    // other test in this file mounts the record dock before an adoption).
    await waitFor(() => {
      expect(screen.queryByTestId('record-inspector')).toBeNull()
    })
    expect(screen.getByTestId('record-hint').textContent).toBe(
      'Select a row to inspect it here — press Enter from row focus; in an editable cell, Enter opens the editor.',
    )
    expect(liveColumns()).toEqual(COLUMNS_B)
    // Exactly one completed open announcement for the adopted dataset.
    expect(h.events.filter((name) => name === 'dataset_opened')).toHaveLength(2)
  })

  it('does not open a guard for a clean session and preserves it when the chooser is cancelled', async () => {
    await openFirstDataset()
    const schemaSection = screen.getByTestId('schema-section')
    h.picks = [{ cancel: true }]
    await clickReadyOpen()

    // T1 → T6, RTL-only leg: Playwright cannot dismiss a native chooser, so
    // the picker module is the mocked seam here (v5 §9.1 "RTL-only").
    expect(h.pickRequests).toBe(2)
    expect(screen.queryByTestId('replace-guard')).toBeNull()
    await waitFor(() => {
      expect(screen.getByTestId('replace-notice').textContent).toBe(APPROVED.pickerNotice)
    })
    // Preservation: same live table, same mounted subtree, no reset.
    expect(liveColumns()).toEqual(COLUMNS_A)
    expect(screen.getByTestId('schema-section')).toBe(schemaSection)
    expect(h.openCalls).toEqual(['t1'])
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
  })
})

interface GuardExitRow {
  readonly label: string
  /** How the guard is closed. `choose` is the adopting exit, covered by T5. */
  readonly exit: 'stay' | 'cancel' | 'export'
  /** The `data-testid` that must hold focus after the close, if pinned. */
  readonly focus: string | null
  /** T4: this exit opens the EXISTING exporter instead of a chooser. */
  readonly opensExport: boolean
}

/**
 * Every non-adopting exit from the dirty guard, as rows of one table: Stay,
 * Escape's native `cancel` (which is Stay, T3) and export-first (T4). All three
 * close the guard, leave the intent at `none` and leave the live session
 * byte-identical.
 *
 * The C1–C7 byte-exact copy is asserted ONCE, in the `Stay` row: it is owned by
 * `replace/ReplaceGuard.test.tsx:74-99` (component, incl. "no pending count")
 * and `tests/e2e/replace-guard.spec.ts:232-243` (real browser). What only this
 * file can prove is that the REAL `App` mounts that guard for a dirty session
 * and that each close path preserves the session.
 */
const GUARD_EXITS: readonly GuardExitRow[] = [
  {
    label: 'Stay closes the guard and preserves the live session',
    exit: 'stay',
    focus: 'open-button',
    opensExport: false,
  },
  {
    label: 'Escape (the native cancel event) is Stay and writes nothing',
    exit: 'cancel',
    focus: 'open-button',
    opensExport: false,
  },
  {
    label: 'export-first closes the guard, ends the intent and opens the existing exporter',
    exit: 'export',
    focus: null,
    opensExport: true,
  },
]

describe('WF-06 — dirty session: the native guard and its non-adopting exits', () => {
  it.each(GUARD_EXITS)('$label', async (row) => {
    await openFirstDataset()
    await makeDirty()
    await clickReadyOpen()

    const guard = screen.getByTestId('replace-guard')
    expect(guard.tagName).toBe('DIALOG')
    expect(guard.getAttribute('aria-labelledby')).toBe('replace-guard-title')
    if (row.exit === 'stay') {
      // C1–C7 byte-exact, asserted once for the whole table (owners above).
      expect(screen.getByTestId('replace-guard-staged').textContent).toBe(APPROVED.guardStaged)
      expect(screen.getByTestId('replace-guard-export').textContent).toBe(APPROVED.guardExport)
      expect(screen.getByTestId('replace-guard-stays').textContent).toBe(APPROVED.guardStays)
      expect(screen.getByTestId('replace-stay').textContent).toBe(APPROVED.stay)
      expect(screen.getByTestId('replace-export').textContent).toBe(APPROVED.export)
      expect(screen.getByTestId('replace-choose').textContent).toBe(APPROVED.choose)
      // Owner: `replace/ReplaceGuard.test.tsx:94-99` — the guard never prints a
      // pending-change count.
      expect((guard.textContent ?? '').includes('1 pending')).toBe(false)
    }

    switch (row.exit) {
      case 'stay':
        await act(async () => {
          fireEvent.click(screen.getByTestId('replace-stay'))
        })
        break
      case 'cancel':
        // RTL-only leg: the native `cancel` event Playwright cannot dispatch
        // through an OS-level Escape on a modal `<dialog>`.
        await act(async () => {
          ;(guard as HTMLDialogElement).dispatchEvent(new Event('cancel', { cancelable: true }))
        })
        break
      case 'export':
        await act(async () => {
          fireEvent.click(screen.getByTestId('replace-export'))
        })
        break
    }

    // Every exit closes the dialog itself and re-opens nothing else.
    expect(screen.queryByTestId('replace-guard')).toBeNull()
    if (row.opensExport) expect(screen.getByTestId('export-dialog')).not.toBeNull()
    else expect(screen.queryByTestId('export-dialog')).toBeNull()
    // T3/T4: the live session is untouched — same table, same phase, no reset,
    // no chooser and no second open. A non-adoption path can never replace it.
    expect(liveColumns()).toEqual(COLUMNS_A)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(h.pickRequests).toBe(1)
    expect(h.openCalls).toEqual(['t1'])
    expect(h.beginCalls).toBe(1)
    // The session is still the DIRTY one. Only the presence is pinned here: the
    // `History · 1 pending` summary copy is owned by
    // `App.section-summaries.test.tsx:315`.
    expect(screen.queryByTestId('section-summary-history')).not.toBeNull()
    if (row.exit === 'stay') {
      expect(screen.getByTestId('section-summary-history').textContent).toBe('History · 1 pending')
    }
    // The close path returns focus to the connected opener (the Open control),
    // never to `<body>`.
    expect(document.activeElement).not.toBe(document.body)
    if (row.focus !== null) {
      expect(document.activeElement?.getAttribute('data-testid')).toBe(row.focus)
    }
  })
})

describe('WF-06 — refusals leave the intent at none and never touch the session', () => {
  it('G3 refuses an open editor (programmatic activation), focuses the editor and clears C13 on close', async () => {
    await openFirstDataset()
    // Open a cell editor without any blur: a scripted double click leaves the
    // text input open (`App.lifecycle`/DataGrid RTL pattern).
    fireEvent.doubleClick(screen.getAllByTestId('grid-cell')[0] as HTMLElement)
    await waitFor(() => {
      expect(screen.queryByTestId('grid-editor-input')).not.toBeNull()
    })

    await clickReadyOpen()
    expect(screen.queryByTestId('replace-guard')).toBeNull()
    expect(h.pickRequests).toBe(1)
    expect(screen.getByTestId('replace-draft-notice').textContent).toBe(APPROVED.draft)
    expect(document.activeElement?.getAttribute('data-testid')).toBe('grid-editor-input')

    // IC-01: Escape closes the editor and clears C13 with no second Open click.
    const editor = screen.getByTestId('grid-editor-input')
    await act(async () => {
      fireEvent.keyDown(editor, { key: 'Escape' })
    })
    expect(screen.queryByTestId('grid-editor-input')).toBeNull()
    await waitFor(() => {
      expect(screen.queryByTestId('replace-draft-notice')).toBeNull()
    })
    // The refusal never started an intent: the next Open proceeds.
    h.picks = [{ cancel: true }]
    await clickReadyOpen()
    expect(screen.queryByTestId('replace-guard')).toBeNull()
    expect(h.pickRequests).toBe(2)
    expect(liveColumns()).toEqual(COLUMNS_A)
  })

  it('G4 refuses while a commit is materializing (C15) and never self-advances', async () => {
    await openFirstDataset()
    // Hold the next model refresh so the commit stays in flight.
    const { release, refresh } = holdNextRefresh()
    const panel = within(screen.getByTestId('schema-panel'))
    await act(async () => {
      fireEvent.click(panel.getByRole('button', { name: 'Rename column label' }))
    })
    const input = panel.getByTestId('column-rename-input')
    await act(async () => {
      fireEvent.change(input, { target: { value: 'tag' } })
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    expect(h.refreshCalls).toBeGreaterThan(0)

    await clickReadyOpen()
    expect(screen.queryByTestId('replace-guard')).toBeNull()
    expect(h.pickRequests).toBe(1)
    expect(screen.getByTestId('replace-settling-notice').textContent).toBe(APPROVED.settling)

    // Repeated gestures stay refused, and clearing the notice never opens a
    // guard or a picker by itself.
    await clickReadyOpen()
    expect(screen.getByTestId('replace-settling-notice')).not.toBeNull()
    await act(async () => {
      release()
    })
    await waitFor(() => {
      expect(screen.queryByTestId('replace-settling-notice')).toBeNull()
    })
    expect(screen.queryByTestId('replace-guard')).toBeNull()
    expect(h.pickRequests).toBe(1)
    expect(refresh).toHaveBeenCalled()
  })
})

interface OpenBlockedRow {
  readonly label: string
  /** `true`: the row runs against an already-open dataset (ready phase). */
  readonly ready: boolean
  /** The genuine first-run state: the telemetry disclosure is a native modal. */
  readonly disclosure?: boolean
  /**
   * Puts the row into its surface/state; the Open control must NOT move it.
   * Returns the teardown (release the held commit, dismiss the surface).
   */
  readonly arrange: () => OpenBlockedTeardown | void | Promise<OpenBlockedTeardown | void>
  /** The owned surface the row opens, if any. */
  readonly surface: string | null
  /**
   * How a dismissed surface looks afterwards: most unmount, Settings keeps a
   * `hidden` node in the DOM.
   */
  readonly closedSurface?: 'removed' | 'hidden'
  readonly blocked: boolean
  /** Attempt the activation; a refused control must start nothing. */
  readonly click: boolean
  /** The pick count this row must leave untouched (absolute, never re-read). */
  readonly picks: number
  /** A notice the refused activation has to surface, if any. */
  readonly notice?: string
}

type OpenBlockedTeardown = () => void | Promise<void>

/**
 * K17 (v5 §3.2/§7, IC-03): the Open control is unusable while ANY owned surface
 * is open OR an intent is active — in **every** phase, so the idle-phase legacy
 * open cannot run behind the telemetry disclosure, Help or Settings and the
 * ready-phase gate cannot run behind Export or the guard.
 *
 * The `opening`/`error` phase cells (and the `intentActive` cross-product) are
 * the pure predicate's own table, kept as the separate test below; this table
 * pins the DOM/wiring for every reachable surface.
 */
const OPEN_BLOCKED_ROWS: readonly OpenBlockedRow[] = [
  {
    label: 'nothing open in ready',
    ready: true,
    arrange: () => undefined,
    surface: null,
    blocked: false,
    click: false,
    picks: 1,
  },
  {
    // A refusal is NOT a state: a held commit (G4) leaves the intent at `none`,
    // so the control stays enabled and the gesture is refused by the gate.
    label: 'a G4 refusal while a commit is materializing',
    ready: true,
    arrange: async () => {
      const { release } = holdNextRefresh()
      const panel = within(screen.getByTestId('schema-panel'))
      await act(async () => {
        fireEvent.click(panel.getByRole('button', { name: 'Rename column label' }))
      })
      const input = panel.getByTestId('column-rename-input')
      await act(async () => {
        fireEvent.change(input, { target: { value: 'tag' } })
        fireEvent.keyDown(input, { key: 'Enter' })
      })
      return async () => {
        await act(async () => {
          release()
        })
        await waitFor(() => {
          expect(screen.queryByTestId('replace-settling-notice')).toBeNull()
        })
      }
    },
    surface: null,
    blocked: false,
    click: true,
    picks: 1,
    notice: 'replace-settling-notice',
  },
  {
    label: 'the Export dialog in ready',
    ready: true,
    arrange: async () => {
      await act(async () => {
        fireEvent.click(screen.getByTestId('export-open'))
      })
      return () => {
        fireEvent.click(screen.getByTestId('export-close'))
      }
    },
    surface: 'export-dialog',
    blocked: true,
    click: true,
    picks: 1,
  },
  {
    label: 'the replace guard (an active intent) in ready',
    ready: true,
    arrange: async () => {
      await makeDirty()
      await clickReadyOpen()
      return () => {
        fireEvent.click(screen.getByTestId('replace-stay'))
      }
    },
    surface: 'replace-guard',
    blocked: true,
    click: true,
    picks: 1,
  },
  {
    label: 'the first-run telemetry disclosure in idle',
    ready: false,
    disclosure: true,
    arrange: () => {
      return () => {
        fireEvent.click(screen.getByTestId('telemetry-keep-on'))
      }
    },
    surface: 'telemetry-disclosure',
    blocked: true,
    click: true,
    picks: 0,
  },
  {
    label: 'Help in idle',
    ready: false,
    arrange: () => {
      fireEvent.click(screen.getByTestId('help-open'))
      return () => {
        fireEvent.click(screen.getByTestId('help-close'))
      }
    },
    surface: 'workbench-help',
    blocked: true,
    click: true,
    picks: 0,
  },
  {
    label: 'Settings in idle',
    ready: false,
    arrange: () => {
      fireEvent.click(screen.getByTestId('settings-toggle'))
      return () => {
        fireEvent.click(screen.getByTestId('settings-toggle'))
      }
    },
    surface: 'settings-dialog',
    closedSurface: 'hidden',
    blocked: true,
    click: true,
    picks: 0,
  },
]

describe('WF-06 — K17: no open path behind an owned modal or an intent', () => {
  it.each(OPEN_BLOCKED_ROWS)('blocks Open behind $label', async (row) => {
    if (row.ready) await openFirstDataset()
    else render(<App telemetry={fakeRuntime({ disclosure: row.disclosure === true }) as never} />)
    const teardown = await row.arrange()

    const phase = row.ready ? 'ready' : 'idle'
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe(phase)
    if (row.surface !== null) expect(screen.queryByTestId(row.surface)).not.toBeNull()
    // The exporter lives inside the READY subtree, so `openModal === 'export'`
    // is unreachable in `idle` (the pure predicate table below covers the cell).
    if (!row.ready) expect(screen.queryByTestId('export-open')).toBeNull()

    const open = screen.getByTestId('open-button') as HTMLButtonElement
    expect(open.hasAttribute('disabled')).toBe(row.blocked)
    if (row.click) {
      // A programmatic activation of a refused control starts nothing.
      await act(async () => {
        fireEvent.click(open)
      })
    }
    // Unchanged by the surface AND by the refused click: no picker ever opened.
    expect(h.pickRequests).toBe(row.picks)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe(phase)
    if (row.notice !== undefined) expect(screen.queryByTestId(row.notice)).not.toBeNull()

    if (teardown !== undefined && teardown !== null) {
      await teardown()
      if (row.surface !== null) {
        if (row.closedSurface === 'hidden') {
          expect(screen.getByTestId(row.surface).hasAttribute('hidden')).toBe(true)
        } else {
          expect(screen.queryByTestId(row.surface)).toBeNull()
        }
      }
      // Dismissing the surface (or letting the commit settle) restores the
      // control: the block was the surface's, never a new state of its own.
      expect(
        (screen.getByTestId('open-button') as HTMLButtonElement).hasAttribute('disabled'),
      ).toBe(false)
    }
  })
})

/**
 * K17 (v5 §3.2/§7, IC-03): the Open control is unusable while ANY owned surface
 * is open — in **every** phase, so the idle-phase legacy open cannot run behind
 * Help, the first-run telemetry disclosure, Export or Settings.
 */
describe('WF-06 — K17: the open predicate itself', () => {
  it('pins the predicate across every phase and owned surface', () => {
    const modals = ['help', 'tour', 'disclosure', 'replace', 'export', 'settings'] as const
    const phases = ['idle', 'opening', 'ready', 'error'] as const
    for (const phase of phases) {
      // No modal, no intent, not opening → usable.
      expect(openControlBlocked({ phase, intentActive: false, openModal: null })).toBe(
        phase === 'opening',
      )
      for (const openModal of modals) {
        expect(openControlBlocked({ phase, intentActive: false, openModal })).toBe(true)
        expect(openControlBlocked({ phase, intentActive: true, openModal: null })).toBe(true)
      }
    }
  })
})

interface FailureStageRow {
  readonly label: string
  /** C10's classified, value-free sentence for this stage. */
  readonly cause: string
  /** Injects this stage's failure into the picker/engine fakes. */
  readonly inject: () => void
  /**
   * The candidate ids the flow opened: a picked-file/format refusal never gets
   * past `engine.open`, so only the post-open stages reach `t2`.
   */
  readonly openCalls: readonly string[]
  /** The raw diagnostic, when this row also owns the C14 detail assertions. */
  readonly detail?: string
  /** N9: the candidate's `engine.schema` call count after the failure. */
  readonly candidateSchemaCalls?: number
  /** C11: the row also proves that retry re-enters `choosing`. */
  readonly retry?: boolean
}

const RAW_DIAGNOSTIC = 'Invalid Input Error: marker-9f3a no magic bytes'
const CANDIDATE_FILE = (): File => new File(['order_id,region\n1,SG\n'], 'orders.csv')

/**
 * The candidate-failure stage table: the live session survives every stage the
 * preparation can fail at, and each stage routes through the SAME classified
 * cause path. The classification truth table itself (which raw diagnostic maps
 * to which cause, including the DOM-exception-name cases) is owned by
 * `apps/web/src/edit/session.test.ts:298-425`; what is proved here is that the
 * App-level failure path asks for it at every stage and never touches the
 * session.
 *
 * The raw diagnostic's home (a CLOSED `<details>` outside the announced alert,
 * IC-04) is asserted once, in the picked-file row that carries it.
 */
const FAILURE_STAGES: readonly FailureStageRow[] = [
  {
    label: 'a picked-file read rejection reports the unreadable cause',
    cause: UNREADABLE_CAUSE,
    inject: () => {
      h.picks = [{ getFileError: new Error(RAW_DIAGNOSTIC) }]
    },
    openCalls: ['t1'],
    detail: RAW_DIAGNOSTIC,
    retry: true,
  },
  {
    label: 'an unsupported-format engine refusal reports the unsupported cause',
    cause: UNSUPPORTED_CAUSE,
    inject: () => {
      h.picks = [{ file: new File(['x'], 'notes.txt') }]
      h.openFailure =
        'unsupported dataset format: this engine reads .parquet, .csv, .jsonl and .json files'
    },
    openCalls: ['t1'],
  },
  {
    label: 'a candidate BASE schema read failure stays cause-neutral (T9b)',
    cause: NEUTRAL_CAUSE,
    inject: () => {
      h.picks = [{ file: CANDIDATE_FILE() }]
      h.schemaFailure = 'view materialization failed'
    },
    openCalls: ['t1', 't2'],
  },
  {
    label: 'a candidate BASE row count failure stays cause-neutral (T9b)',
    cause: NEUTRAL_CAUSE,
    inject: () => {
      h.picks = [{ file: CANDIDATE_FILE() }]
      // A post-registration failure at the BASE-metadata stage: `engine.open`
      // succeeded and `engine.schema` succeeded, then the explicit
      // pre-provider `engineClient.rowCount` read fails. One retained
      // candidate table (ADR 0047).
      h.rowCountFailure = 'view materialization failed'
    },
    openCalls: ['t1', 't2'],
  },
  {
    label: 'a PROVIDER read inside model.load() stays cause-neutral (N9)',
    cause: NEUTRAL_CAUSE,
    inject: () => {
      h.picks = [{ file: CANDIDATE_FILE() }]
      // Fail the SECOND `engine.schema` call made for the candidate handle.
      // Call 1 is App's explicit base read; call 2 is
      // `DuckDbGridProvider.schema()` awaited by `GridViewportModel.load()` — so
      // the failure really comes from the provider/model load, after
      // `engineClient.open` succeeded and after the provider was constructed.
      h.schemaFailureAtCandidateCall = 2
    },
    openCalls: ['t1', 't2'],
    candidateSchemaCalls: 2,
  },
]

describe('WF-06 — candidate failure keeps the live session (C10/C14)', () => {
  it.each(FAILURE_STAGES)('$label', async (row) => {
    await openFirstDataset()
    expect(h.beginCalls).toBe(1)
    row.inject()
    await clickReadyOpen()
    await waitFor(() => {
      expect(screen.queryByTestId('replace-error')).not.toBeNull()
    })

    // C10 is the classified, value-free sentence — never the raw diagnostic.
    expect(failureText()).toBe(row.cause + FAILURE_SUFFIX)

    if (row.detail !== undefined) {
      // IC-04: a CLOSED <details> whose only content block is the raw <pre>.
      const details = screen.getByTestId('replace-error-details') as HTMLDetailsElement
      expect(details.tagName).toBe('DETAILS')
      expect(details.open).toBe(false)
      expect(details.querySelectorAll('pre')).toHaveLength(1)
      expect(details.querySelector('pre')?.textContent).toBe(row.detail)
      expect(within(details).getByText('Technical detail')).not.toBeNull()
      // The announced alert lives OUTSIDE the non-live details subtree and
      // carries only the cause — the raw text is parked in the disclosure.
      const alert = screen.getByTestId('replace-error-text')
      expect(alert.getAttribute('role')).toBe('alert')
      expect(alert.contains(details)).toBe(false)
      expect(alert.textContent ?? '').not.toContain(row.detail)
    }

    // The live session is untouched (no adoption ⇒ no reset) and stays `ready`.
    expect(liveColumns()).toEqual(COLUMNS_A)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(h.openCalls).toEqual(row.openCalls)
    expect(h.beginCalls).toBe(1)
    if (row.candidateSchemaCalls !== undefined) {
      expect(h.candidateSchemaCalls).toBe(row.candidateSchemaCalls)
    }

    if (row.retry === true) {
      // C11: retry re-enters `choosing`; it is never the destroy-first flow.
      expect(screen.getByTestId('replace-retry').textContent).toBe(APPROVED.retry)
      h.picks = [{ cancel: true }]
      await act(async () => {
        fireEvent.click(screen.getByTestId('replace-retry'))
      })
      await waitFor(() => {
        expect(screen.getByTestId('replace-notice').textContent).toBe(APPROVED.pickerNotice)
      })
      expect(screen.queryByTestId('replace-error')).toBeNull()
      expect(liveColumns()).toEqual(COLUMNS_A)
    }
  })
})

/** Apply one rename so the live session is dirty (one applied history op). */
async function makeDirty(): Promise<void> {
  const panel = within(screen.getByTestId('schema-panel'))
  await act(async () => {
    fireEvent.click(panel.getByRole('button', { name: 'Rename column label' }))
  })
  const input = panel.getByTestId('column-rename-input')
  await act(async () => {
    fireEvent.change(input, { target: { value: 'tag' } })
    fireEvent.keyDown(input, { key: 'Enter' })
  })
  // Synchronisation point, not a copy pin: the settled commit is published with
  // the history summary (the `History · N pending` copy itself is owned by
  // `App.section-summaries.test.tsx:315`).
  await waitFor(() => {
    expect(screen.getByTestId('section-summary-history').textContent).toBe('History · 1 pending')
  })
}

/**
 * Drafts the adoption must discard (v5 §3.4 T8): the SQL pane's statement, the
 * filter compose fields and a column rename/cast draft. They are panel-local
 * state, preserved by Stay/cancel/failure and lost at adoption — the tool-panel
 * region is keyed by the dataset identity, so adoption remounts it once.
 */
function seedDrafts(): void {
  fireEvent.change(screen.getByTestId('sql-input'), {
    target: { value: 'SELECT 8675309 AS prior_session_marker' },
  })
  // A cast-selector draft on a different column (the panel allows one rename
  // draft and one cast draft at a time, one per column).
  const controls = within(screen.getByTestId('schema-panel'))
  fireEvent.click(controls.getByRole('button', { name: 'Cast column id' }))
  fireEvent.change(controls.getByTestId('column-cast-select'), { target: { value: 'VARCHAR' } })
  // The FilterBar's compose row is inside its own disclosure; open it first,
  // then write an unapplied draft (no Apply click — a draft is not a change).
  if (screen.getByTestId('filter-toggle').getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(screen.getByTestId('filter-toggle'))
  }
  fireEvent.change(screen.getByTestId('filter-compose-value'), {
    target: { value: 'draft-value' },
  })
  const panel = within(screen.getByTestId('schema-panel'))
  fireEvent.click(panel.getByRole('button', { name: 'Rename column label' }))
  fireEvent.change(panel.getByTestId('column-rename-input'), {
    target: { value: 'label_draft' },
  })
}

function readDrafts(): {
  sql: string
  filter: string
  rename: string | null
  cast: string | null
} {
  const sql = screen.getByTestId('sql-input') as HTMLTextAreaElement
  // An absent compose field means the bar's disclosure closed (the remount); a
  // draft cannot survive it, so absence reads as the empty draft.
  const filter = screen.queryByTestId('filter-compose-value') as HTMLInputElement | null
  const rename = within(screen.getByTestId('schema-panel')).queryByTestId('column-rename-input')
  const cast = within(screen.getByTestId('schema-panel')).queryByTestId('column-cast-select')
  return {
    sql: sql.value,
    filter: filter?.value ?? '',
    rename: rename === null ? null : (rename as HTMLInputElement).value,
    // The selector's presence + value is the draft: it is only committed by
    // the explicit Cast control.
    cast: cast === null ? null : (cast as HTMLSelectElement).value,
  }
}

const SEEDED_DRAFTS = {
  sql: 'SELECT 8675309 AS prior_session_marker',
  filter: 'draft-value',
  rename: 'label_draft',
  cast: 'VARCHAR',
}

interface DraftPathRow {
  readonly label: string
  /** T3 (Stay) runs on the dirty path, so one rename is applied first. */
  readonly dirty?: boolean
  /**
   * Drives the path up to (and past) its own observable, then returns the row's
   * settle step — `undefined` for every path that ends in a non-adoption.
   */
  readonly run: () => Promise<(() => Promise<void>) | undefined>
}

/**
 * Every NON-adoption path in one table: Stay, a picker cancel, a picked-file
 * read rejection, a post-registration failure and the held preparation window.
 * The shared tail is the point — every one of them must leave the seeded
 * panel-local drafts byte-identical and must not run a single session reset.
 *
 * The OPPOSING case (an adoption discards every draft) is the separate test
 * below: it is the only proof that the reset actually fires.
 */
const DRAFT_PATHS: readonly DraftPathRow[] = [
  {
    label: 'Stay on the guard (T3)',
    dirty: true,
    run: async () => {
      await clickReadyOpen()
      expect(screen.getByTestId('replace-guard')).not.toBeNull()
      await act(async () => {
        fireEvent.click(screen.getByTestId('replace-stay'))
      })
      return undefined
    },
  },
  {
    label: 'a picker cancel (T6)',
    run: async () => {
      h.picks = [{ cancel: true }]
      await clickReadyOpen()
      await waitFor(() => {
        expect(screen.getByTestId('replace-notice')).not.toBeNull()
      })
      return undefined
    },
  },
  {
    label: 'a picked-file read rejection (T9)',
    run: async () => {
      h.picks = [{ getFileError: new Error('Invalid Input Error: no magic bytes') }]
      await clickReadyOpen()
      await waitFor(() => {
        expect(screen.queryByTestId('replace-error')).not.toBeNull()
      })
      return undefined
    },
  },
  {
    label: 'a failure after the candidate provider exists (T9b)',
    run: async () => {
      h.picks = [{ getFileError: new Error('Invalid Input Error: no magic bytes') }]
      await clickReadyOpen()
      await waitFor(() => {
        expect(screen.queryByTestId('replace-error')).not.toBeNull()
      })
      // The second, post-registration failure on the retry: the picker succeeds
      // and `engine.open` succeeds, then the BASE row count read fails. One
      // retained candidate table may exist (ADR 0047); the session is untouched.
      h.rowCountFailure = 'view materialization failed'
      h.picks = [{ file: new File(['id,label\n1,x\n'], 'again.csv') }]
      await act(async () => {
        fireEvent.click(screen.getByTestId('replace-retry'))
      })
      await waitFor(() => {
        expect(h.openCalls).toEqual(['t1', 't2'])
      })
      await waitFor(() => {
        expect(screen.queryByTestId('replace-error')).not.toBeNull()
      })
      return undefined
    },
  },
  {
    label: 'the candidate preparation window held (T7)',
    run: async () => {
      // Park the candidate's `engine.open`, so the whole `opening-candidate`
      // window is stable while the shared tail runs: the draft state must be
      // untouched and no reset may have run yet (the ready subtree did not
      // remount during the preparation).
      let release: () => void = () => undefined
      h.upcomingOpenGate = new Promise<void>((resolve) => {
        release = resolve
      })
      h.picks = [{ file: new File(['id,label\n2,y\n'], 'held.csv') }]
      await clickReadyOpen()
      await waitFor(() => {
        expect(screen.queryByTestId('replace-progress')).not.toBeNull()
      })
      return async () => {
        h.upcomingOpenGate = null
        release()
        await waitFor(() => {
          expect(h.beginCalls).toBe(2)
        })
      }
    },
  },
]

describe('WF-06 — adoption-disposable drafts (T8/§3.4)', () => {
  it.each(DRAFT_PATHS)('keeps every draft across $label', async (row) => {
    await openFirstDataset()
    expect(h.beginCalls).toBe(1)
    if (row.dirty === true) await makeDirty()
    seedDrafts()
    expect(readDrafts()).toEqual(SEEDED_DRAFTS)

    const settle = await row.run()

    // Shared tail: no adoption ⇒ every panel-local draft survives byte-for-byte
    // and NO session reset ran. `beginSession` is the single reset point for
    // every slot (editing, validation, diff, pipeline, app-local requests), so
    // one counter is one proof for all of them.
    expect(readDrafts()).toEqual(SEEDED_DRAFTS)
    expect(h.beginCalls).toBe(1)
    expect(liveColumns()).toEqual(COLUMNS_A)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')

    await settle?.()
  })

  it('discards every draft when a replacement is adopted (T8)', async () => {
    await openFirstDataset()
    seedDrafts()
    // Same column shape on the candidate, so "the draft is gone" cannot be
    // confused with "the column disappeared".
    h.sameSchema = true
    h.picks = [{ file: new File(['id,label\n2,y\n'], 'same-shape.csv') }]
    await clickReadyOpen()
    await waitFor(() => {
      expect(h.openCalls).toEqual(['t1', 't2'])
    })
    await waitFor(() => {
      expect(readDrafts()).toEqual({ sql: '', filter: '', rename: null, cast: null })
    })
    // The remount is the adoption's (one reset), not a preparation one.
    expect(h.beginCalls).toBe(2)
    // The panel is back in its idle controls for the same column.
    expect(
      within(screen.getByTestId('schema-panel')).getByRole('button', {
        name: 'Rename column label',
      }),
    ).toBeTruthy()
  })
})

/** Drain the resolved-promise hops of an async chain (no timers). */
async function flush(ticks = 32): Promise<void> {
  await act(async () => {
    for (let index = 0; index < ticks; index += 1) await Promise.resolve()
  })
}

/** Open a column's cast editor and submit it (the check may park). */
async function startCast(column: string, target = 'VARCHAR'): Promise<void> {
  const panel = within(screen.getByTestId('schema-panel'))
  await act(async () => {
    fireEvent.click(panel.getByRole('button', { name: `Cast column ${column}` }))
  })
  await act(async () => {
    fireEvent.change(panel.getByTestId('column-cast-select'), { target: { value: target } })
  })
  await act(async () => {
    fireEvent.click(panel.getByTestId('column-cast-commit'))
  })
}

describe('WF-06 — N17: the aggregate cast set, non-committing B first', () => {
  it('stays refused while ANY check is pending, and clears only when the LAST settles', async () => {
    await openFirstDataset()
    h.castHold = true
    await startCast('id')
    await startCast('label')
    expect(h.castHeld.map((held) => held.column)).toEqual(['id', 'label'])
    expect(document.querySelectorAll('[data-testid="column-cast-pending"]')).toHaveLength(2)

    // Both pending: Open is refused with C16 and no picker/guard appears. The
    // idle open of this harness consumed exactly one pick, and the refused
    // gesture adds none.
    await clickReadyOpen()
    expect(screen.getByTestId('replace-cast-notice').textContent).toBe(APPROVED.cast)
    expect(screen.queryByTestId('replace-guard')).toBeNull()
    expect(h.pickRequests).toBe(1)

    // Resolve B FIRST as a NON-COMMITTING outcome (a refusal appends nothing,
    // so no mutation starts and C15 cannot take precedence): A is still in
    // flight, so the aggregate must stay blocked.
    await act(async () => {
      h.castHeld.find((held) => held.column === 'label')?.resolve({ hasNonConvertibleValues: true })
    })
    await flush()
    expect(document.querySelectorAll('[data-testid="column-cast-pending"]')).toHaveLength(1)
    expect(screen.getByTestId('replace-cast-notice')).not.toBeNull()
    await clickReadyOpen()
    expect(screen.queryByTestId('replace-guard')).toBeNull()
    expect(h.pickRequests).toBe(1)

    // Resolve A (also non-committing): count 0, C16 clears, and the next Open
    // proceeds into the picker.
    await act(async () => {
      h.castHeld.find((held) => held.column === 'id')?.resolve({ hasNonConvertibleValues: true })
    })
    await flush()
    expect(document.querySelectorAll('[data-testid="column-cast-pending"]')).toHaveLength(0)
    await waitFor(() => {
      expect(screen.queryByTestId('replace-cast-notice')).toBeNull()
    })
    h.picks = [{ cancel: true }]
    await clickReadyOpen()
    expect(h.pickRequests).toBe(2)
    await waitFor(() => {
      expect(screen.getByTestId('replace-notice').textContent).toBe(APPROVED.pickerNotice)
    })
  })
})

/**
 * T5 — Choose is the ONE adopting exit from the guard, and it is the strongest
 * proof of the close order: `ReplaceGuard` closes the native `<dialog>`
 * synchronously before it calls the handler, the intent then drops to `none` so
 * the gate's G1 check passes, and the picker opens on that same gesture. The
 * fake picker records whether the dialog was still open at call time, so "the
 * modal closed first" is observed rather than assumed; the adoption (and its
 * single reset) follows only after the candidate is fully prepared.
 */
describe('WF-06 — T5 closes the guard before the picker', () => {
  it('closes the guard dialog synchronously before the gate re-run and the picker, and only then adopts', async () => {
    await openFirstDataset()
    await makeDirty()
    expect(h.beginCalls).toBe(1)
    h.picks = [{ file: new File(['order_id,region\n1,SG\n'], 'orders.csv') }]
    await clickReadyOpen()
    const guard = screen.getByTestId('replace-guard') as HTMLDialogElement
    expect(guard.open).toBe(true)

    // Observe only the guard's own pick (the idle open's pick is not the case).
    h.pickSawOpenGuard = []
    await act(async () => {
      fireEvent.click(screen.getByTestId('replace-choose'))
    })
    // The picker recorded whether the guard dialog was still open at call time.
    expect(h.pickSawOpenGuard).toEqual([false])
    await waitFor(() => {
      expect(h.openCalls).toEqual(['t1', 't2'])
    })
    await waitFor(() => {
      expect(liveColumns()).toEqual(COLUMNS_B)
    })
    // Adoption is the only path that resets the session, and it ran after the
    // candidate was ready (never before the picker).
    expect(h.beginCalls).toBe(2)
    // The adopted session has no history and no guard-visible staged state.
    expect(screen.queryByTestId('section-summary-history')).toBeNull()
  })
})

interface C16IntrusionRow {
  readonly label: string
  /** The column whose held cast check keeps C16 live. */
  readonly column: string
  /** Applies the higher-priority refusal/modal and pins ITS own observable. */
  readonly intrude: () => Promise<void>
  /** Clears that refusal and pins that C16 survived the clear too. */
  readonly clear: () => Promise<void>
}

/**
 * Round-2 review CRITICAL 1 — C15/C16 are lifecycle-derived (K40/v5 §3.7).
 *
 * A refusal for a HIGHER-priority reason (G3 editor, G1 modal) must not clear a
 * pending-work notice: C16 may only disappear when `castPendingCount` reaches
 * zero, and C15 only when the mutation counter does. C13 stays gesture-scoped.
 */
const C16_INTRUSIONS: readonly C16IntrusionRow[] = [
  {
    label: 'a G3 refusal and its C13 clear',
    column: 'id',
    intrude: async () => {
      // Open the BOOLEAN cell's editor: the kind with no blur handler, so the
      // scripted double click leaves it open and the next gesture is G3.
      const cells = screen.getAllByTestId('grid-cell')
      await act(async () => {
        fireEvent.doubleClick(cells[2] as HTMLElement)
      })
      await waitFor(() => {
        expect(screen.queryByTestId('grid-editor-boolean')).not.toBeNull()
      })
      await clickReadyOpen()
      // G3 wins the gate order: C13 shows and NO picker/guard appears.
      expect(screen.getByTestId('replace-draft-notice').textContent).toBe(APPROVED.draft)
      expect(screen.queryByTestId('replace-guard')).toBeNull()
      expect(h.pickRequests).toBe(1)
      expect(document.activeElement?.getAttribute('data-testid')).toBe('grid-editor-boolean')
    },
    clear: async () => {
      await act(async () => {
        fireEvent.keyDown(screen.getByTestId('grid-editor-boolean'), { key: 'Escape' })
      })
      await waitFor(() => {
        expect(screen.queryByTestId('replace-draft-notice')).toBeNull()
      })
      // C13 is gesture-scoped and gone; C16 is STILL there, because its own
      // observable is still live.
      expect(screen.getByTestId('replace-cast-notice')).not.toBeNull()
    },
  },
  {
    label: 'an unrelated G1 modal (the existing exporter)',
    column: 'label',
    intrude: async () => {
      await act(async () => {
        fireEvent.click(screen.getByTestId('export-open'))
      })
      expect(screen.getByTestId('export-dialog')).not.toBeNull()
    },
    clear: async () => {
      await act(async () => {
        fireEvent.click(screen.getByTestId('export-close'))
      })
      expect(screen.getByTestId('replace-cast-notice')).not.toBeNull()
    },
  },
]

describe('WF-06 — C15/C16 lifecycle independence from refusals', () => {
  it.each(C16_INTRUSIONS)('keeps C16 across $label until the cast settles', async (row) => {
    await openFirstDataset()
    h.castHold = true
    await startCast(row.column)
    expect(h.castHeld.map((held) => held.column)).toEqual([row.column])
    // Lifecycle-derived: C16 is live as soon as its own observable is live,
    // before any gesture.
    expect(screen.getByTestId('replace-cast-notice').textContent).toBe(APPROVED.cast)

    await row.intrude()
    // The higher-priority refusal did NOT clear C16.
    expect(screen.getByTestId('replace-cast-notice')).not.toBeNull()

    await row.clear()
    // …and it is still there after that refusal cleared.

    // The cast settles: C16 clears with it, and only then does Open proceed.
    await act(async () => {
      h.castHeld
        .find((held) => held.column === row.column)
        ?.resolve({ hasNonConvertibleValues: true })
    })
    await waitFor(() => {
      expect(screen.queryByTestId('replace-cast-notice')).toBeNull()
    })
    h.picks = [{ cancel: true }]
    await clickReadyOpen()
    expect(h.pickRequests).toBe(2)
    await waitFor(() => {
      expect(screen.getByTestId('replace-notice').textContent).toBe(APPROVED.pickerNotice)
    })
  })

  it('derives C15 from the mutation counter and lets it win over C16', async () => {
    await openFirstDataset()

    // 1. Park a commit (rename a column): C15 is live from its own counter.
    const { release } = holdNextRefresh()
    const panel = within(screen.getByTestId('schema-panel'))
    await act(async () => {
      fireEvent.click(panel.getByRole('button', { name: 'Rename column id' }))
    })
    const input = panel.getByTestId('column-rename-input')
    await act(async () => {
      fireEvent.change(input, { target: { value: 'identifier' } })
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    await waitFor(() => {
      expect(screen.getByTestId('replace-settling-notice')).not.toBeNull()
    })

    // 2. A cast check started while the commit is in flight: C15 wins, so C16
    //    must NOT render even though `castPendingCount > 0`.
    h.castHold = true
    await startCast('label')
    expect(h.castHeld.map((held) => held.column)).toEqual(['label'])
    expect(screen.getByTestId('replace-settling-notice')).not.toBeNull()
    expect(screen.queryByTestId('replace-cast-notice')).toBeNull()

    // 3. The commit settles: C15 clears and the still-pending cast surfaces C16.
    await act(async () => {
      release()
    })
    await waitFor(() => {
      expect(screen.queryByTestId('replace-settling-notice')).toBeNull()
    })
    expect(screen.getByTestId('replace-cast-notice')).not.toBeNull()

    // 4. The cast settles (non-committing): C16 clears with its own observable.
    await act(async () => {
      h.castHeld.find((held) => held.column === 'label')?.resolve({ hasNonConvertibleValues: true })
    })
    await waitFor(() => {
      expect(screen.queryByTestId('replace-cast-notice')).toBeNull()
    })
  })
})
