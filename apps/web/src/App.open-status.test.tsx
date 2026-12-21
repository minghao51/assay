// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EngineTableHandle } from '@assay/engine-duckdb'
import { App } from './App'
import type { ArrowTableLike } from './grid/provider'
import { OPEN_CANCEL_LABEL, OPEN_PROGRESS_LABEL } from './lib/app'

/**
 * ux-2 (UX-2 + UX-10) pins, driven through the REAL App composition root with
 * only the picker/engine boundaries faked (the `App.test.tsx` posture). This
 * file pins the human open-flow copy contract and the open-completion
 * announcement/focus behavior:
 *
 * 1. `open-status` carries a stable machine token on `data-phase` and renders
 *    ONLY human copy — never the raw `phase.kind` ("idle"/"opening"/"ready").
 *    2. The `table-info` line drops the engine handle: "Dataset · N rows · M
 *    columns" (the SQL pane keeps `assay_t1` for SQL, pinned by e2e).
 * 3. On the transition into `ready` (and only then) a polite `role="status"`
 *    region announces the completion with value-free copy, and focus moves
 *    off the Open button to the first ready panel (the schema disclosure
 *    toggle).
 * 4. The idle frame (welcome copy + both entry points) exists in `idle` only.
 * 5. A failed open states a single-line human cause per cause class, never the
 *    raw diagnostic, which lives only inside a closed `<details>`.
 *
 * Folded (test-audit): the per-phase idle-block absences (A1), the open-failure
 * cause classes (A2), the phase copy table (A3), the opening-only affordance
 * absences (A4) and the two entry points (A5) are `it.each` tables, so each
 * rule has ONE owner. The idle-capability / format / example copy pins were
 * deleted: `lib/app.test.ts` and `tests/e2e/smoke.spec.ts` own those bytes.
 *
 * Mutation-observability (drilled in the task report): rendering
 * `{phase.kind}` again fails the phase-copy table; restoring the
 * `open-table-id` handle fails the ready row; dropping `role="status"` or the
 * focus move fails the announcement pin.
 */

/** Fake open result: the engine's opaque handle shape (engine-generated id). */
const FAKE_HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }

/**
 * When `deferOpen` is set, `engineClient.open` parks on a promise that the test
 * never resolves, so the app stays in the `opening` phase for the copy pins.
 */
const h = vi.hoisted(() => ({
  deferOpen: false,
  openError: false,
  openErrorMessage: 'corrupt dataset',
  /**
   * An exact exception value to reject `open` with (UG-5 live-path pins): a
   * `DOMException` carries its cause in the NAME, not the generic message.
   */
  openThrown: null as unknown,
  /** Force the post-open schema stage to fail (stage-neutral cause pin). */
  schemaError: null as string | null,
  openResolvers: [] as Array<(value: unknown) => void>,
  openCalls: [] as Array<{ name: string; getFile: () => Promise<File> }>,
  schemaCalls: 0,
  pickerCalls: 0,
}))

/** DESCRIBE-shaped fake schema: three columns so the plural copy is exercised. */
const FAKE_SCHEMA: readonly { name: string; type: string }[] = [
  { name: 'id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
  { name: 'amount', type: 'DOUBLE' },
]

/** One-row fake Arrow batch, structurally shaped for the provider seam. */
function fakeBatch(): ArrowTableLike {
  const columns = [{ get: () => 1 }, { get: () => 'SG' }, { get: () => 10 }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } }> => {
    h.pickerCalls += 1
    return { source: { getFile: async () => new File(['id\n1\n'], 'open-status.jsonl') } }
  },
}))

vi.mock('./lib/engine', () => ({
  engineClient: {
    open: async (source: { name: string; getFile: () => Promise<File> }) => {
      h.openCalls.push(source)
      if (h.deferOpen) {
        await new Promise<unknown>((resolve) => h.openResolvers.push(resolve))
      }
      if (h.openThrown !== null) throw h.openThrown
      if (h.openError) throw new Error(h.openErrorMessage)
      return FAKE_HANDLE
    },
    schema: async () => {
      h.schemaCalls += 1
      if (h.schemaError !== null) throw new Error(h.schemaError)
      return FAKE_SCHEMA
    },
    rowCount: async () => 1,
    fetchRange: async () => ({ batch: fakeBatch(), hasMore: false }),
  },
}))

// The two engine-calling panels are orthogonal to this pin (they have e2e
// coverage) and would otherwise need query/profile fakes. SchemaPanel stays
// real so the focus target exists.
vi.mock('./sql/SqlPanel', () => ({ SqlPanel: () => null }))
vi.mock('./profile/ProfilePanel', () => ({ ProfilePanel: () => null }))

afterEach(() => {
  cleanup()
  h.deferOpen = false
  h.openError = false
  h.openErrorMessage = 'corrupt dataset'
  h.openThrown = null
  h.schemaError = null
  h.openResolvers = []
  h.openCalls = []
  h.schemaCalls = 0
  h.pickerCalls = 0
})

/** Open the faked fixture through the real flow and wait for the ready UI. */
async function open(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
}

/** Click the primary control and let the faked open chain settle as far as it goes. */
async function clickOpen(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
}

/**
 * The idle frame's own children (`WelcomeBlock` + the R-05 entry point). All of
 * them are `idle`-only by contract, so every non-idle row asserts their
 * absence from the live document.
 */
const IDLE_BLOCK_TESTIDS = [
  'idle-intro',
  'idle-capability',
  'idle-formats',
  'idle-engine-line',
  'idle-engine-note',
  'idle-drop-hint',
  'example-data-button',
  'example-data-helper',
] as const

/**
 * A1 — "the idle block is idle-only": one row per non-idle phase. The
 * welcome copy (R-03), the static engine explanation (R-12) and the bundled-
 * example entry all leave the document together, and `open-status` answers with
 * the phase's own copy: human text while opening, nothing once another surface
 * (`table-info`, the error alert) owns the state.
 */
describe('A1 — the idle block survives in the idle phase only', () => {
  interface IdleOnlyRow {
    readonly phase: 'opening' | 'ready' | 'error'
    /** Visible `open-status` copy for the phase (empty where another surface owns it). */
    readonly statusText: string
    readonly drive: () => Promise<void>
  }

  const rows: readonly IdleOnlyRow[] = [
    {
      phase: 'opening',
      statusText: 'Opening…',
      drive: async () => {
        h.deferOpen = true
        await clickOpen()
      },
    },
    { phase: 'ready', statusText: '', drive: open },
    {
      phase: 'error',
      statusText: '',
      drive: async () => {
        h.openError = true
        await clickOpen()
        await screen.findByTestId('open-error')
      },
    },
  ]

  it.each(rows)('renders no idle-block copy or entry in $phase', async (row) => {
    render(<App />)
    // Every row starts from the normal idle frame, so the absences below are a
    // transition out of it, never a never-rendered artefact.
    expect(screen.getByTestId('idle-capability')).toBeTruthy()
    expect(screen.getByTestId('idle-engine-line')).toBeTruthy()
    expect(screen.getByTestId('example-data-button')).toBeTruthy()

    await row.drive()

    const status = screen.getByTestId('open-status')
    expect(status.getAttribute('data-phase')).toBe(row.phase)
    expect(status.textContent).toBe(row.statusText)
    for (const testId of IDLE_BLOCK_TESTIDS) {
      expect(screen.queryByTestId(testId), `${testId} is idle-only`).toBeNull()
    }

    if (row.phase === 'error') {
      // The alert owns the failure copy and it is the ONLY copy: the status
      // span is empty in `error` (an unasserted gap until this row existed),
      // and the open control stays available for another attempt.
      const alert = screen.getByTestId('open-error')
      expect(alert.getAttribute('role')).toBe('alert')
      expect(alert.textContent).toContain('corrupt dataset')
      expect(screen.getByTestId('open-button').hasAttribute('disabled')).toBe(false)
    }
  })
})

/**
 * UG-5 pins: a failed open states a one-line human cause, offers the same open
 * path back through the exact retry label, and keeps the full multi-line
 * engine diagnostic behind a `<details>` disclosure. Raw engine text must never
 * be the visible cause and must never survive as a second visible line.
 *
 * A2 — one row per cause class. The classes are the contract: file evidence
 * ("could not be read"), an unsupported extension, and everything else
 * (pipeline glue, post-open stage failures, generic rejections) which must stay
 * CAUSE-NEUTRAL — it may not claim the file was unreadable when the failure
 * happened after the read, or when the text is not file evidence at all.
 */
describe('UG-5 — open-failure causes', () => {
  /** A realistic multi-line DuckDB diagnostic for a corrupt file. */
  const CORRUPT_DETAIL =
    "Invalid Input Error: No magic bytes found at end of file 't1'\n" +
    'LINE 1: SELECT * FROM read_parquet(t1)'
  const UNSUPPORTED_DETAIL =
    'unsupported dataset format: this engine reads .parquet, .csv, .jsonl and .json files'
  /** The WASM reader's opaque glue failure — not file evidence (see below). */
  const GLUE_DETAIL = '_setThrew is not defined'
  const SCHEMA_DETAIL = 'Binder Error: Referenced column "id" not found in FROM clause!'
  const DOM_MISSING_FILE =
    'A requested file or directory could not be found at the time this operation was executed.'

  const UNREADABLE_CAUSE =
    'The file could not be opened. The file could not be read. ' +
    'It may be corrupt, truncated, or not the format its name suggests.'
  const UNSUPPORTED_CAUSE =
    'The file could not be opened. This file type is not supported — ' +
    'open a .parquet, .csv, .jsonl or .json file.'
  /** The fallback for every failure that carries no file evidence. */
  const NEUTRAL_CAUSE = 'The file could not be opened. You can try another file.'

  interface FailureRow {
    readonly name: string
    /** Arm the fake boundary that produces the failure. */
    readonly arm: () => void
    /** The exact raw text: allowed in the disclosure only. */
    readonly raw: string
    /** The visible one-line human cause. */
    readonly cause: string
    /** True when the cause must carry no corruption/format claim at all. */
    readonly neutral: boolean
  }

  const rows: readonly FailureRow[] = [
    {
      name: 'the multi-line corrupt detail as unreadable',
      arm: () => {
        h.openError = true
        h.openErrorMessage = CORRUPT_DETAIL
      },
      raw: CORRUPT_DETAIL,
      cause: UNREADABLE_CAUSE,
      neutral: false,
    },
    {
      name: 'an unsupported extension as unsupported',
      arm: () => {
        h.openError = true
        h.openErrorMessage = UNSUPPORTED_DETAIL
      },
      raw: UNSUPPORTED_DETAIL,
      cause: UNSUPPORTED_CAUSE,
      neutral: false,
    },
    {
      // The glue text can also mean an operation collision, so it is not file
      // evidence: the cause is the neutral fallback, never "could not be read".
      name: 'the opaque `_setThrew` glue error as neutral',
      arm: () => {
        h.openError = true
        h.openErrorMessage = GLUE_DETAIL
      },
      raw: GLUE_DETAIL,
      cause: NEUTRAL_CAUSE,
      neutral: true,
    },
    {
      // `openDataFile` catches schema/row-count/view/panel-import failures in
      // the same handler as file reads. This one is forced AFTER a successful
      // `open`, so its copy may not claim the file was unreadable — and the
      // DuckDB `not found` here is a missing column, not a missing file.
      name: 'a post-open-stage (schema) failure as neutral',
      arm: () => {
        h.schemaError = SCHEMA_DETAIL
      },
      raw: SCHEMA_DETAIL,
      cause: NEUTRAL_CAUSE,
      neutral: true,
    },
    {
      // The ONLY pin of the `errorName` wiring: `getFile()` rejects with a
      // `DOMException` whose message is a generic sentence, so the NAME is the
      // only file evidence there is. The open chain stores `error.name` in
      // `Phase['error']` and the alert renders
      // `openFailureMessage(phase.message, phase.errorName)`; drop the name
      // from that wiring and this row falls to the neutral cause and fails.
      name: 'a DOMException(NotFoundError) on the live path as unreadable',
      arm: () => {
        h.openThrown = new DOMException(DOM_MISSING_FILE, 'NotFoundError')
      },
      raw: DOM_MISSING_FILE,
      cause: UNREADABLE_CAUSE,
      neutral: false,
    },
    {
      name: 'a generic Error rejection on the live path as neutral',
      arm: () => {
        h.openThrown = new Error('boom')
      },
      raw: 'boom',
      cause: NEUTRAL_CAUSE,
      neutral: true,
    },
  ]

  it.each(rows)('renders $name and keeps the raw text in the disclosure', async (row) => {
    row.arm()
    render(<App />)
    await clickOpen()

    const alert = await screen.findByTestId('open-error')
    expect(alert.getAttribute('role')).toBe('alert')

    // The visible cause is human, single-line, and never the raw diagnostic.
    const cause = screen.getByTestId('open-error-cause')
    expect(cause.textContent).toBe(row.cause)
    expect(cause.textContent).not.toMatch(/\r|\n/)
    expect(cause.textContent).not.toContain(row.raw)
    if (row.neutral) {
      // Cause-neutral is a claim, not a wording preference: no corruption,
      // truncation or format verdict may appear for a non-file-evidence class.
      expect(cause.textContent).not.toMatch(/corrupt|truncated|format/i)
    }

    // The full raw text is behind a collapsed <details>, rendered as text.
    const disclosure = screen.getByTestId('open-error-details') as HTMLDetailsElement
    expect(disclosure.tagName).toBe('DETAILS')
    expect(disclosure.open).toBe(false)
    const detail = screen.getByTestId('open-error-detail')
    expect(detail.tagName).toBe('PRE')
    expect(detail.textContent).toBe(row.raw)
    expect(detail.parentElement).toBe(disclosure)

    // The retry is labelled exactly (single U+2026 ellipsis) and stays usable.
    const retry = screen.getByTestId('open-error-retry') as HTMLButtonElement
    expect(retry.textContent).toBe('Choose a different file…')
    expect(retry.textContent).not.toContain('...')
    expect(retry.disabled).toBe(false)
    expect(screen.getByTestId('open-button').hasAttribute('disabled')).toBe(false)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('error')
  })

  it('re-triggers the same open path on retry and recovers to ready', async () => {
    h.openError = true
    h.openErrorMessage = CORRUPT_DETAIL
    render(<App />)

    await clickOpen()
    await screen.findByTestId('open-error-retry')
    expect(h.pickerCalls).toBe(1)

    // The next pick is a readable file: the retry must go through the SAME
    // guarded open chain as the Open control (picker + engine open).
    h.openError = false
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-error-retry'))
    })

    await screen.findByTestId('schema-section')
    expect(h.pickerCalls).toBe(2)
    expect(h.openCalls).toHaveLength(2)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(screen.queryByTestId('open-error')).toBeNull()
  })
})

/**
 * R-05 bundled example entry (A5): the example control opens the fixture
 * WITHOUT the picker, while the primary control always goes through it. The
 * file name/size the example produces are the fake's own values, so they are
 * not asserted; the picker-call count IS the claim, and it is the same claim
 * the (deleted) primary-control pin made.
 */
describe('R-05 — entry points', () => {
  it.each([
    { button: 'example-data-button', pickerCalls: 0 },
    { button: 'open-button', pickerCalls: 1 },
  ])('reaches ready from $button with $pickerCalls picker call(s)', async (row) => {
    render(<App />)

    await act(async () => {
      fireEvent.click(screen.getByTestId(row.button))
    })
    await screen.findByTestId('schema-section')

    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(h.pickerCalls).toBe(row.pickerCalls)
    expect(h.openCalls).toHaveLength(1)
  })
})

/**
 * ux-2 phase copy (A3): `data-phase` carries the machine token and the visible
 * text is human copy only — the raw `phase.kind` never reaches the screen.
 * `ready` folds its state into `table-info` and `error` into the alert, so both
 * render an empty status span.
 */
describe('ux-2 — human open/status copy', () => {
  interface PhaseCopyRow {
    readonly phase: 'idle' | 'opening' | 'ready' | 'error'
    /** Visible `open-status` copy (empty where another surface owns the state). */
    readonly statusText: string
    readonly drive: (() => Promise<void>) | null
  }

  const rows: readonly PhaseCopyRow[] = [
    { phase: 'idle', statusText: 'No file open', drive: null },
    {
      phase: 'opening',
      // `open` never settles here, so the app is parked in `opening`.
      statusText: 'Opening…',
      drive: async () => {
        h.deferOpen = true
        await clickOpen()
      },
    },
    { phase: 'ready', statusText: '', drive: open },
    {
      phase: 'error',
      statusText: '',
      drive: async () => {
        h.openError = true
        await clickOpen()
        await screen.findByTestId('open-error')
      },
    },
  ]

  it.each(rows)('renders human copy in $phase, never the raw phase token', async (row) => {
    render(<App />)
    if (row.drive !== null) await row.drive()

    const status = screen.getByTestId('open-status')
    expect(status.getAttribute('data-phase')).toBe(row.phase)
    expect(status.textContent).toBe(row.statusText)
    // The raw token lives on the attribute only, never in visible copy.
    expect(status.textContent).not.toContain(row.phase)

    if (row.phase === 'ready') {
      // The info line is human and drops the engine handle. Shape-asserted
      // rather than pinned to exact digits: exact singularisation is covered
      // separately below.
      expect(screen.getByTestId('table-info').textContent).toMatch(
        /^Dataset · \d+ rows? · \d+ columns?$/,
      )
      expect(screen.queryByTestId('open-table-id')).toBeNull()
    }
  })

  it('singularises the table info line for a single row', async () => {
    render(<App />)
    await open()
    expect(screen.getByTestId('table-info').textContent).toBe('Dataset · 1 row · 3 columns')
  })
})

describe('ux-10 — open-completion announcement + focus move', () => {
  it('announces through role=status and moves focus to the first ready panel', async () => {
    render(<App />)
    await open()

    const live = screen.getByTestId('open-live-region')
    expect(live.getAttribute('role')).toBe('status')
    await waitFor(() => {
      expect(live.textContent).toBe('Dataset opened · 1 row · 3 columns')
    })

    const toggle = screen.getByTestId('schema-toggle')
    expect(document.activeElement).toBe(toggle)
    expect(document.activeElement).not.toBe(screen.getByTestId('open-button'))
  })
})

/**
 * ug-21 pins: the opening state exposes an indeterminate progress affordance
 * and a Cancel control. Cancel reuses the dataset-session token guard
 * (`beginSession`) and returns the NORMAL idle frame; a late result from the
 * cancelled open is dropped.
 */
describe('ug-21 — opening progress and cancel', () => {
  it('renders an indeterminate, named progress affordance and a named Cancel control while opening', async () => {
    h.deferOpen = true
    render(<App />)

    // Neither affordance exists on the normal idle frame.
    expect(screen.queryByTestId('open-progress')).toBeNull()
    expect(screen.queryByTestId('open-cancel')).toBeNull()

    await clickOpen()

    const opening = screen.getByTestId('open-status')
    expect(opening.getAttribute('data-phase')).toBe('opening')
    expect(opening.textContent).toBe('Opening…')
    expect(screen.getByTestId('open-button').hasAttribute('disabled')).toBe(true)

    // A native <progress> with no value/max is genuinely indeterminate; the
    // axe-relevant contract also forbids an aria-valuenow percentage.
    const progress = screen.getByTestId('open-progress')
    expect(progress.tagName).toBe('PROGRESS')
    expect(progress.hasAttribute('value')).toBe(false)
    expect(progress.hasAttribute('max')).toBe(false)
    expect(progress.hasAttribute('aria-valuenow')).toBe(false)
    expect(progress.hasAttribute('aria-valuetext')).toBe(false)
    expect(progress.getAttribute('aria-label')).toBe(OPEN_PROGRESS_LABEL)
    expect(screen.getByRole('progressbar', { name: OPEN_PROGRESS_LABEL })).toBe(progress)
    // It is an affordance, not a second live region.
    expect(progress.hasAttribute('aria-live')).toBe(false)
    expect(progress.closest('[aria-live]')).toBeNull()

    const cancel = screen.getByTestId('open-cancel')
    expect(cancel.tagName).toBe('BUTTON')
    expect(cancel.textContent).toBe(OPEN_CANCEL_LABEL)
    expect(screen.getByRole('button', { name: OPEN_CANCEL_LABEL })).toBe(cancel)
    expect(cancel.hasAttribute('aria-live')).toBe(false)
  })

  it('Cancel returns to idle, drops the late open, and a follow-up open reaches ready', async () => {
    h.deferOpen = true
    render(<App />)

    await clickOpen()
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('opening')
    expect(h.openResolvers).toHaveLength(1)

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-cancel'))
    })

    // The normal idle frame is restored: no error, no failure announcement,
    // and the example/drop affordances are back.
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')
    expect(screen.getByTestId('open-status').textContent).toBe('No file open')
    expect(screen.queryByTestId('open-error')).toBeNull()
    expect(screen.queryByTestId('open-progress')).toBeNull()
    expect(screen.queryByTestId('open-cancel')).toBeNull()
    expect(screen.getByTestId('open-button').hasAttribute('disabled')).toBe(false)
    expect(screen.getByTestId('example-data-button')).toBeTruthy()
    expect(screen.getByTestId('idle-drop-hint')).toBeTruthy()
    expect(screen.queryByTestId('open-live-region')?.textContent).toBe('')

    // Resolve the parked engine open AFTER the cancel. `beginSession` bumped
    // the token, so the chain's post-await comparison must discard it: no
    // schema request, no error, no dataset, still idle.
    await act(async () => {
      h.openResolvers[0]?.(FAKE_HANDLE)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')
    expect(screen.queryByTestId('open-error')).toBeNull()
    expect(screen.queryByTestId('schema-section')).toBeNull()
    expect(screen.queryByTestId('grid')).toBeNull()
    expect(h.schemaCalls).toBe(0)
    expect(h.openCalls).toHaveLength(1)

    // A subsequent open behaves exactly as today and reaches ready.
    h.deferOpen = false
    await clickOpen()
    await screen.findByTestId('schema-section')
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(screen.queryByTestId('open-progress')).toBeNull()
    expect(screen.queryByTestId('open-cancel')).toBeNull()
    expect(h.schemaCalls).toBeGreaterThan(0)
    expect(h.openCalls).toHaveLength(2)
  })

  // A4 — the affordances are opening-only: one row per phase that must not show
  // them (the opening row above owns the positive half).
  it.each([
    { phase: 'idle' as const, drive: null },
    {
      phase: 'error' as const,
      drive: async () => {
        h.openError = true
        await clickOpen()
        await screen.findByTestId('open-error')
      },
    },
    { phase: 'ready' as const, drive: open },
  ])('renders neither affordance in $phase', async (row) => {
    render(<App />)
    if (row.drive !== null) await row.drive()

    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe(row.phase)
    expect(screen.queryByTestId('open-progress')).toBeNull()
    expect(screen.queryByTestId('open-cancel')).toBeNull()
  })
})
