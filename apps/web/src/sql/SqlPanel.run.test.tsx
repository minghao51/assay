// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DURATION_BUCKETS } from '@assay/telemetry'
import type { TelemetryPayload } from '@assay/telemetry'
import { TelemetryProvider } from '../telemetry/TelemetryContext'
import type { WebTelemetryRuntime } from '../telemetry/runtime'
import { SqlPanel } from './SqlPanel'
import type { SqlRunRequest } from './SqlPanel'
import { SQL_PAGE_SIZE } from './paged-query'
import { fakeRuntime } from '../testing/fake-runtime'

/**
 * The RUN LIFECYCLE of the SQL pane — the six seams a run passes through that
 * no other suite pins:
 *
 * 1. **keyboard** — Ctrl+Enter / ⌘+Enter issues the run and prevents the
 *    default (nothing else in this repo presses a key in the textarea);
 * 2. **gating** — Run stays disabled while the draft cannot compose, so the
 *    composer's human reason (not a raw engine syntax error) is what a user
 *    meets;
 * 3. **re-entrancy** — a trigger arriving while a run is in flight issues no
 *    second query, so the FIFO cannot supersede the visible run;
 * 4. **error telemetry** — a failed run reports `outcome: 'error'` with a
 *    `zero` row bucket, so the allowlisted dimension is not success-only;
 * 5. **cancel honesty** — a refused or throwing engine cancel cannot unwind
 *    the state the user already saw;
 * 6. **compose-failure reveal** — a nested action whose SQL cannot compose is
 *    both surfaced and revealed (R-02 on the composition path).
 *
 * The reveal/engine-rejection cases live in `SqlPanel.reveal.test.tsx` and the
 * per-entry-point `query_run` success/cancel cases in
 * `SqlPanel.telemetry.test.tsx`; the cancelled *state* is pinned there too.
 * Only the run-lifecycle part of each seam is pinned here (the refusal channel
 * for a rejected/throwing cancel, the compose-failure reveal, the error
 * outcome, the keyboard gate), plus the two that no other suite touches at all.
 * Buckets are asserted by membership in the closed enums (a wall-clock value
 * like `'lt_50ms'` would be a CI flake, not a contract).
 */

const h = vi.hoisted(() => ({
  query: vi.fn(),
  /**
   * The cancel seam is a PLAIN function, not a spy: `vi.fn` attaches its own
   * handler to a rejected result (mock bookkeeping), which consumes exactly
   * the escape the refusal cases below are about. A plain function lets a
   * refusal that nobody consumes surface for real.
   */
  cancelQuery: (): Promise<{ readonly cancelSent: boolean }> =>
    Promise.resolve({ cancelSent: true }),
}))

vi.mock('../lib/engine', () => ({
  engineClient: {
    query: h.query,
    // Call through the mutable slot, so each refusal case installs its own
    // shape without replacing the module's binding.
    cancelQuery: () => h.cancelQuery(),
  },
}))

/** The `query_run` payload as the schema declares it (enums included). */
type QueryRunPayload = TelemetryPayload['query_run']

/** One captured emit, as `useTelemetry().emit` received it. */
interface EmittedEvent {
  readonly event: string
  readonly payload: unknown
}

/** A runtime whose emitted events are captured verbatim for assertions. */
function captureRuntime(): { runtime: WebTelemetryRuntime; events: EmittedEvent[] } {
  const events: EmittedEvent[] = []
  const runtime: WebTelemetryRuntime = {
    ...fakeRuntime(),
    emit: (event, payload) => {
      events.push({ event, payload })
    },
  }
  return { runtime, events }
}

/** The `query_run` payloads captured so far, in emit order. */
function queryRuns(events: readonly EmittedEvent[]): QueryRunPayload[] {
  return events
    .filter((entry) => entry.event === 'query_run')
    .map((entry) => entry.payload as QueryRunPayload)
}

function result(rows: number) {
  const column = { get: () => 1 }
  return {
    batch: {
      numRows: rows,
      numCols: 1,
      getChildAt: () => column,
      schema: { fields: [{ name: 'id' }] },
    },
    hasMore: false,
  }
}

/** Every request is allowed: claim semantics are pinned in the reveal suite. */
const allowRequest = (): boolean => true

/** The dataset-session token an external request carries (R-07). */
const SESSION = 1

/** The composer-owned page wrap for one page (`composePageQuery`). */
function pageSql(sql: string, offset = 0): string {
  return `SELECT * FROM (${sql}) AS _assay_page LIMIT ${String(SQL_PAGE_SIZE)} OFFSET ${String(offset)}`
}

/** A control from the pane (this repo has no jest-dom matchers). */
function button(testId: string): HTMLButtonElement {
  const element = screen.getByTestId(testId)
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`${testId} must be a <button>, got <${element.tagName.toLowerCase()}>`)
  }
  return element
}

function editor(): HTMLTextAreaElement {
  const element = screen.getByTestId('sql-input')
  if (!(element instanceof HTMLTextAreaElement)) {
    throw new Error('sql-input must be a <textarea>')
  }
  return element
}

function renderPanel(
  runtime: WebTelemetryRuntime,
  runRequest: SqlRunRequest | null = null,
  claimRequest: (request: SqlRunRequest) => boolean = allowRequest,
) {
  return render(
    <TelemetryProvider runtime={runtime}>
      <SqlPanel tableId="t1" runRequest={runRequest} claimRequest={claimRequest} />
    </TelemetryProvider>,
  )
}

/** Type a draft into the editor the way a user does (one change event). */
function typeDraft(sql: string): void {
  fireEvent.change(editor(), { target: { value: sql } })
}

/** A `query()` promise the test settles by hand, so "while a run is in flight"
 * is a real state and not a timing accident. Each call captures its own
 * resolver; the last one is what a duplicate query would have installed.
 */
function deferQuery(): { resolve: (value: unknown) => void } {
  const deferred: { resolve: (value: unknown) => void } = { resolve: () => undefined }
  h.query.mockImplementation(
    () =>
      new Promise((resolve) => {
        deferred.resolve = resolve
      }),
  )
  return deferred
}

/**
 * Everything the environment would show a user when a click handler's work
 * escapes: a seam that throws out of the handler reaches the window as an
 * `error` event (React does not rethrow handler exceptions out of
 * `fireEvent`), and a rejected promise with no handler reaches Node as an
 * `unhandledRejection`. The pane must produce NEITHER for an engine refusal —
 * a refusal is swallowed, never surfaced.
 */
async function surfacingOf(action: () => void): Promise<{
  readonly windowErrors: readonly string[]
  readonly unhandledRejections: readonly unknown[]
}> {
  const windowErrors: string[] = []
  const unhandledRejections: unknown[] = []
  const onWindowError = (event: Event): void => {
    windowErrors.push(String((event as ErrorEvent).message))
  }
  const onUnhandledRejection = (reason: unknown): void => {
    unhandledRejections.push(reason)
  }
  window.addEventListener('error', onWindowError)
  process.on('unhandledRejection', onUnhandledRejection)
  try {
    action()
    // Give the environment its chance to report either shape: a throw is
    // reported at the end of the dispatch, a rejection on the next tick.
    await new Promise((resolve) => setTimeout(resolve, 0))
  } finally {
    window.removeEventListener('error', onWindowError)
    process.off('unhandledRejection', onUnhandledRejection)
  }
  return { windowErrors, unhandledRejections }
}

afterEach(cleanup)
beforeEach(() => {
  h.query.mockReset()
  // Plumbing only (R-9/ADR 0052): a well-behaved engine accepts the interrupt.
  // The cancel tests below refuse it on purpose.
  h.cancelQuery = (): Promise<{ readonly cancelSent: boolean }> =>
    Promise.resolve({ cancelSent: true })
})

describe('SqlPanel run lifecycle — keyboard run', () => {
  const keyCases = [
    { chord: 'Ctrl+Enter', modifiers: { ctrlKey: true } },
    { chord: '⌘+Enter', modifiers: { metaKey: true } },
  ] as const

  it.each(keyCases)(
    'runs the typed statement on $chord and prevents the default',
    async ({ modifiers }) => {
      h.query.mockResolvedValue(result(1))
      renderPanel(fakeRuntime())
      typeDraft('SELECT 1')

      const input = editor()
      const event = createEvent.keyDown(input, { key: 'Enter', ...modifiers })
      fireEvent(input, event)

      // The textarea must not also insert a newline for a run chord.
      expect(event.defaultPrevented).toBe(true)
      await waitFor(() => {
        expect(h.query).toHaveBeenCalledTimes(1)
      })
      expect(h.query).toHaveBeenCalledWith(pageSql('SELECT 1'))
      // …and the run really was the keyboard one: the pane moved to its running
      // state and then rendered the delivered page.
      expect(await screen.findByTestId('sql-result')).toBeTruthy()
      expect(screen.getByTestId('sql-status').textContent).toBe('Done')
    },
  )
})

describe('SqlPanel run lifecycle — Run is gated on a composable draft', () => {
  it('stays disabled for an empty and a whitespace-only draft, enabled for a statement', () => {
    renderPanel(fakeRuntime())

    // Empty draft on first render: Run must be unreachable, otherwise a click
    // composes `SELECT * FROM () …` and the raw engine syntax error replaces
    // the composer's human reason.
    expect(button('sql-run').disabled).toBe(true)

    typeDraft('   \n\t  ')
    expect(button('sql-run').disabled).toBe(true)

    typeDraft('SELECT 1')
    expect(button('sql-run').disabled).toBe(false)
  })
})

describe('SqlPanel run lifecycle — one run at a time', () => {
  it('issues no second query for triggers that arrive while a run is in flight', async () => {
    const inFlight = deferQuery()
    renderPanel(fakeRuntime())
    typeDraft('SELECT 1')

    fireEvent.click(button('sql-run'))
    expect(h.query).toHaveBeenCalledTimes(1)

    // The pane disables Run while it is running, and React drops clicks on a
    // disabled control — so the DOM gate alone covers a double-click. The
    // keyboard entry point is NOT disabled, so it is the trigger that really
    // does reach `run()` again; the re-entrancy guard is what keeps the count
    // at one (a second query would queue on the engine's FIFO and supersede
    // the run the user is watching).
    fireEvent.click(button('sql-run'))
    fireEvent.click(button('sql-run'))
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(editor(), { key: 'Enter', metaKey: true })
    expect(h.query).toHaveBeenCalledTimes(1)

    await act(async () => {
      inFlight.resolve(result(3))
    })
    expect(await screen.findByTestId('sql-result')).toBeTruthy()
    expect(screen.getByTestId('sql-status').textContent).toBe('Done')
    expect(h.query).toHaveBeenCalledTimes(1)
    expect(h.query).toHaveBeenCalledWith(pageSql('SELECT 1'))
  })
})

describe('SqlPanel run lifecycle — a failed run reaches telemetry', () => {
  it('emits query_run with outcome "error" and a zero row bucket, and frames the alert', async () => {
    h.query.mockRejectedValue(new Error('Catalog Error: Table with name missing does not exist'))
    const { runtime, events } = captureRuntime()
    renderPanel(runtime)
    typeDraft('SELECT * FROM "missing"')
    fireEvent.click(button('sql-run'))

    const alert = await screen.findByTestId('sql-error')
    expect(alert.getAttribute('role')).toBe('alert')
    // The framed message names what did not change (UG-30 framing).
    expect(alert.textContent).toContain('The query could not run:')
    expect(alert.textContent).toContain('The dataset and its staged changes are unchanged.')

    const run = queryRuns(events).find((candidate) => candidate.outcome === 'error')
    if (run === undefined) throw new Error('no error query_run emitted')
    // Exactly one run event, and it is the failure: a payload emitted from
    // anywhere else in the pane would otherwise satisfy the assertions below.
    expect(queryRuns(events)).toHaveLength(1)
    expect(run.query_kind).toBe('user_sql')
    expect(run.row_count_bucket).toBe('zero')
    // Membership in the closed enum — never a wall-clock bucket value.
    expect(DURATION_BUCKETS).toContain(run.duration_bucket)
    // A failed run reports nothing as a success.
    expect(queryRuns(events).map((candidate) => candidate.outcome)).not.toContain('success')
  })
})

describe('SqlPanel run lifecycle — Cancel never depends on the engine answering', () => {
  const refusalCases = [
    {
      shape: 'a rejected cancelQuery promise',
      arrange: (): void => {
        h.cancelQuery = (): Promise<{ readonly cancelSent: boolean }> =>
          Promise.reject(new Error('cancel refused: another op holds the lane'))
      },
    },
    {
      shape: 'a cancelQuery that throws synchronously',
      arrange: (): void => {
        h.cancelQuery = (): Promise<{ readonly cancelSent: boolean }> => {
          throw new Error('cancel refused: another op holds the lane')
        }
      },
    },
  ] as const

  it.each(refusalCases)(
    'stays cancelled and discards the late result under $shape',
    async ({ arrange }) => {
      const inFlight = deferQuery()
      arrange()
      renderPanel(fakeRuntime())
      typeDraft('SELECT 1')
      fireEvent.click(button('sql-run'))
      const surfaced = await surfacingOf(() => {
        fireEvent.click(button('sql-cancel'))
      })

      // The refusal never escapes: it is neither thrown out of the handler nor
      // left as a rejection the environment would report.
      expect(surfaced.windowErrors).toEqual([])
      expect(surfaced.unhandledRejections).toEqual([])

      // The user's press is honoured before the engine answers at all: the run
      // is abandoned, the state is cancelled, and the note explains it.
      expect(screen.getByTestId('sql-panel').getAttribute('data-state')).toBe('cancelled')
      expect(screen.getByTestId('sql-status').textContent).toBe('Cancelled')
      expect(screen.getByTestId('sql-cancel-note').textContent).toContain('Cancelled.')

      // The abandoned run's late result renders nothing and cannot walk the
      // pane back out of its cancelled state.
      await act(async () => {
        inFlight.resolve(result(3))
      })
      expect(screen.queryByTestId('sql-result')).toBeNull()
      expect(screen.getByTestId('sql-panel').getAttribute('data-state')).toBe('cancelled')
      expect(screen.getByTestId('sql-status').textContent).toBe('Cancelled')
      expect(screen.getByTestId('sql-cancel-note')).toBeTruthy()
    },
  )
})

describe('SqlPanel run lifecycle — a nested action that cannot compose is revealed', () => {
  // Both shapes compose to nothing (`stripTrailingStatementTerminator`), so
  // the request never reaches the engine.
  it.each(['   ', ';'])(
    'focuses the framed composition error for an external request whose SQL is %j',
    async (sql) => {
      renderPanel(fakeRuntime(), { sql, seq: 1, session: SESSION })

      const target = await screen.findByTestId('sql-error')
      // Surfaced AND revealed: a one-click action that silently does nothing
      // visible is the R-02 failure this pins.
      await waitFor(() => {
        expect(document.activeElement).toBe(target)
      })
      expect(target.getAttribute('tabindex')).toBe('-1')
      expect(target.textContent).toContain('The query could not run: Enter a SQL query to run.')

      // Nothing ran: a statement that cannot compose never reaches the engine.
      await waitFor(() => {
        expect(h.query).not.toHaveBeenCalled()
      })
    },
  )
})
