// SPDX-License-Identifier: AGPL-3.0-or-later

import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSqlRequestLedger } from '../App'
import { TelemetryProvider } from '../telemetry/TelemetryContext'
import type { WebTelemetryRuntime } from '../telemetry/runtime'
import { SqlPanel } from './SqlPanel'
import type { SqlRunRequest } from './SqlPanel'
import { SQL_PAGE_SIZE } from './paged-query'
import { fakeRuntime } from '../testing/fake-runtime'

/**
 * ug-1 / R-01–R-02 reveal pins (component level), plus the R-07 external
 * request lifetime the pane shares with App's claim ledger.
 *
 * An external `runRequest` (a nested one-click action) must reveal and focus
 * the outcome that belongs to THAT request sequence:
 *
 * - populated  → the named, focusable `.sql-result` scroll region;
 * - empty      → the `.sql-result-empty` status target;
 * - rejection  → the `.sql-error` alert target.
 *
 * A later sequence re-arms the reveal (and focuses its own outcome), while
 * manual Run / paging / typing must not steal focus — the reveal is
 * external-only. The engine call count proves the sequence (exactly once, not
 * merely "at least once"); the composed page wrap itself is pinned byte-for-
 * byte in `paged-query.test.ts` and is not re-derived here.
 *
 * The claim ledger's own R-07 semantics (a late acknowledgment can never erase
 * a newer claim) live in `App.sql-ledger.test.ts`, next to the App-owned
 * implementation they pin.
 */

const h = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('../lib/engine', () => ({
  engineClient: { query: h.query },
}))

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

/** Every request is new for the pure reveal pins. */
const allowRequest = (): boolean => true

/** The dataset-session token the App-owned ledger is claiming for. */
const SESSION = 1

/** The external request the lifetime pins replay. */
const nestedRequest: SqlRunRequest = { sql: 'SELECT nested', seq: 1, session: SESSION }

/** A claim seam backed by the App-owned ledger (see `App.sql-ledger.test.ts`). */
function claimer(
  ledger: ReturnType<typeof createSqlRequestLedger>,
  token: number,
): (request: SqlRunRequest) => boolean {
  return (candidate: SqlRunRequest): boolean => ledger.claim(candidate, token)
}

/** The pane under test, wrapped in the telemetry provider the app gives it. */
function panel(
  runtime: WebTelemetryRuntime,
  runRequest: SqlRunRequest | null,
  claimRequest: (request: SqlRunRequest) => boolean = allowRequest,
) {
  return (
    <TelemetryProvider runtime={runtime}>
      <SqlPanel tableId="t1" runRequest={runRequest} claimRequest={claimRequest} />
    </TelemetryProvider>
  )
}

function renderPanel(
  runtime: WebTelemetryRuntime,
  runRequest: SqlRunRequest | null = null,
  claimRequest: (request: SqlRunRequest) => boolean = allowRequest,
) {
  return render(panel(runtime, runRequest, claimRequest))
}

/** The composer-owned page wrap for one page (`composePageQuery`). */
function pageSql(sql: string, offset = 0): string {
  return `SELECT * FROM (${sql}) AS _assay_page LIMIT ${String(SQL_PAGE_SIZE)} OFFSET ${String(offset)}`
}

afterEach(cleanup)
beforeEach(() => {
  h.query.mockReset()
})

describe('SqlPanel reveal (ug-1 / R-01–R-02)', () => {
  /** The two "outcome target" fixtures: empty result and rejected request. */
  const outcomeCases = [
    {
      fixture: 'no rows returned',
      testId: 'sql-result-empty',
      role: 'status',
      sql: 'SELECT * FROM empty_view',
      arrange: (): void => {
        h.query.mockResolvedValue(result(0))
      },
    },
    {
      fixture: 'a rejected request',
      testId: 'sql-error',
      role: 'alert',
      sql: 'SELECT * FROM missing_view',
      arrange: (): void => {
        h.query.mockRejectedValue(new Error('Catalog Error: Table does not exist'))
      },
    },
  ] as const

  it.each(outcomeCases)(
    'focuses the $testId target (role $role, tabindex="-1") for an external request with $fixture',
    async ({ testId, role, sql, arrange }) => {
      arrange()
      renderPanel(fakeRuntime(), { sql, seq: 1, session: SESSION })

      const target = await screen.findByTestId(testId)
      await waitFor(() => {
        expect(document.activeElement).toBe(target)
      })

      // A bare <p> cannot receive programmatic focus; without tabindex="-1"
      // the reveal silently drops focus in a real browser.
      expect(target.getAttribute('tabindex')).toBe('-1')
      expect(target.getAttribute('role')).toBe(role)
      // The user always sees the exact statement that ran.
      expect((screen.getByTestId('sql-input') as HTMLTextAreaElement).value).toBe(sql)
      expect(h.query).toHaveBeenCalledTimes(1)
      // …and it is that statement that ran, not some other one: the reveal
      // could otherwise focus the right target for the wrong query.
      expect(h.query).toHaveBeenCalledWith(pageSql(sql))
    },
  )

  it('re-arms the reveal for a newer sequence after an error (new target, not the old one)', async () => {
    h.query.mockRejectedValueOnce(new Error('first request failed'))
    const runtime = fakeRuntime()
    const { rerender } = renderPanel(runtime, { sql: 'SELECT broken', seq: 1, session: SESSION })

    const error = await screen.findByTestId('sql-error')
    await waitFor(() => {
      expect(document.activeElement).toBe(error)
    })

    h.query.mockResolvedValueOnce(result(3))
    rerender(panel(runtime, { sql: 'SELECT repaired', seq: 2, session: SESSION }))

    const region = await screen.findByTestId('sql-result')
    await waitFor(() => {
      expect(document.activeElement).toBe(region)
    })

    // The newer sequence re-armed the reveal and it landed on the NEW
    // outcome: the stale error target is gone and does not hold focus.
    expect(screen.queryByTestId('sql-error')).toBeNull()
    expect(document.activeElement).not.toBe(error)
    expect((screen.getByTestId('sql-input') as HTMLTextAreaElement).value).toBe('SELECT repaired')
  })

  it('does not steal focus to the result on a manual Run', async () => {
    h.query.mockResolvedValue(result(2))
    renderPanel(fakeRuntime())

    fireEvent.change(screen.getByTestId('sql-input'), { target: { value: 'SELECT 42' } })
    const runButton = screen.getByTestId('sql-run')
    runButton.focus()
    fireEvent.click(runButton)

    // The rendered result (not the status copy) is the settle signal.
    await screen.findByTestId('sql-result')
    await act(async () => {})

    expect(document.activeElement).toBe(runButton)
    expect(h.query).toHaveBeenCalledTimes(1)
    expect(h.query).toHaveBeenCalledWith(pageSql('SELECT 42'))
  })

  it('keeps focus off the result on unrelated typing/rerender and on paging', async () => {
    h.query.mockResolvedValue(result(SQL_PAGE_SIZE))
    const runtime = fakeRuntime()
    const request = { sql: 'SELECT page_one', seq: 1, session: SESSION }
    const { rerender } = renderPanel(runtime, request)

    const region = await screen.findByTestId('sql-result')
    await waitFor(() => {
      expect(document.activeElement).toBe(region)
    })

    // Unrelated draft typing / rerender: the reveal effect depends only on the
    // settle state, so focus must stay on the revealed outcome.
    fireEvent.change(screen.getByTestId('sql-input'), { target: { value: 'SELECT typed' } })
    rerender(panel(runtime, request))
    await act(async () => {})
    expect(document.activeElement).toBe(region)

    // Paging is a user-initiated run, not a reveal: the next page must not be
    // focused programmatically, and it pages the LAST EXECUTED statement, not
    // the edited draft (`lastRunSql` snapshot semantics).
    fireEvent.click(screen.getByTestId('sql-page-next'))
    await waitFor(() => {
      expect(h.query).toHaveBeenCalledTimes(2)
    })
    expect(h.query).toHaveBeenNthCalledWith(2, pageSql('SELECT page_one', SQL_PAGE_SIZE))
    expect(h.query).not.toHaveBeenCalledWith(pageSql('SELECT typed', SQL_PAGE_SIZE))
    await screen.findByTestId('sql-result')
    await act(async () => {})
    expect(document.activeElement).not.toBe(screen.getByTestId('sql-result'))
  })

  it('runs an initial external request exactly once, and exactly one more for a genuinely new sequence', async () => {
    h.query.mockResolvedValue(result(2))
    const claim = claimer(createSqlRequestLedger(), SESSION)
    const runtime = fakeRuntime()
    const { rerender } = renderPanel(runtime, nestedRequest, claim)

    // Mount ⇒ exactly one query — "exactly", because a replay bug is the
    // thing under test.
    await waitFor(() => {
      expect(h.query).toHaveBeenCalledTimes(1)
    })
    expect(h.query).toHaveBeenNthCalledWith(1, pageSql('SELECT nested'))
    await act(async () => {})
    expect(h.query).toHaveBeenCalledTimes(1)

    // A genuinely newer sequence ⇒ exactly one MORE.
    rerender(panel(runtime, { sql: 'SELECT newer', seq: 2, session: SESSION }, claim))
    await waitFor(() => {
      expect(h.query).toHaveBeenCalledTimes(2)
    })
    await act(async () => {})
    expect(h.query).toHaveBeenCalledTimes(2)
  })
})

describe('SqlPanel external request lifetime (R-07)', () => {
  /**
   * StrictMode runs every effect twice for the same sequence. The App-owned
   * ledger already consumed seq 1 in the first pass, so the second pass issues
   * ZERO additional queries.
   */
  async function strictModeDoubleEffect(): Promise<void> {
    h.query.mockResolvedValue(result(2))
    const claim = claimer(createSqlRequestLedger(), SESSION)
    render(<StrictMode>{panel(fakeRuntime(), nestedRequest, claim)}</StrictMode>)
    await waitFor(() => {
      expect(h.query).toHaveBeenCalledTimes(1)
    })
    await act(async () => {})
    expect(h.query).toHaveBeenCalledTimes(1)
  }

  /**
   * A true remount (boundary retry, close/reopen) sees the earlier claim in App
   * state — not in a panel-local ref — so it issues ZERO additional queries.
   * `setDraft` runs BEFORE the claim, so the composed statement stays visible
   * in the editor for an explicit manual Run.
   */
  async function trueRemount(): Promise<void> {
    h.query.mockResolvedValue(result(2))
    const claim = claimer(createSqlRequestLedger(), SESSION)
    const first = renderPanel(fakeRuntime(), nestedRequest, claim)
    await waitFor(() => {
      expect(h.query).toHaveBeenCalledTimes(1)
    })
    first.unmount()
    renderPanel(fakeRuntime(), nestedRequest, claim)
    await act(async () => {})
    expect(h.query).toHaveBeenCalledTimes(1)
    expect((screen.getByTestId('sql-input') as HTMLTextAreaElement).value).toBe('SELECT nested')
  }

  /**
   * R-07 data integrity: a request composed in a REPLACED dataset session must
   * never run against the live one. The live session (2) refuses the stale
   * request's carried token (1) with zero queries, then accepts the
   * replacement exactly once.
   */
  async function staleSessionRequest(): Promise<void> {
    h.query.mockResolvedValue(result(2))
    const claim = claimer(createSqlRequestLedger(), 2)
    const runtime = fakeRuntime()
    const view = renderPanel(runtime, { sql: 'SELECT stale', seq: 9, session: 1 }, claim)
    await act(async () => {})
    expect(h.query).not.toHaveBeenCalled()

    view.rerender(panel(runtime, { sql: 'SELECT fresh', seq: 10, session: 2 }, claim))
    await waitFor(() => {
      expect(h.query).toHaveBeenCalledTimes(1)
    })
    expect(h.query).toHaveBeenCalledWith(pageSql('SELECT fresh'))
  }

  const refusalCases = [
    { trigger: 'a StrictMode double effect', run: strictModeDoubleEffect },
    { trigger: 'a true remount', run: trueRemount },
  ]

  it.each(refusalCases)(
    'runs zero additional queries when $trigger refuses the claim',
    async ({ run }) => {
      await run()
    },
  )

  it('runs exactly one query for the accepted replacement of a stale session', async () => {
    // R-07 data integrity is the point here, not the refusal: a request
    // composed in a REPLACED dataset session must run zero queries against the
    // live one, and the live session's request must then run exactly once —
    // with its own statement, not the stale one.
    await staleSessionRequest()
  })
})
