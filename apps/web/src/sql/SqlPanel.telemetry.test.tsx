// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DURATION_BUCKETS } from '@assay/telemetry'
import type { QueryKind, TelemetryPayload } from '@assay/telemetry'
import { TelemetryProvider } from '../telemetry/TelemetryContext'
import type { WebTelemetryRuntime } from '../telemetry/runtime'
import { SqlPanel } from './SqlPanel'
import type { SqlRunRequest } from './SqlPanel'
import { SQL_PAGE_SIZE } from './paged-query'
import { fakeRuntime } from '../testing/fake-runtime'

/**
 * design §2/Appendix C — `query_run` telemetry from the SQL pane.
 *
 * Every entry point that can issue a query (a manual Run `user_sql`, a
 * composed external request `nested_action`, and paging `paging`) emits ONE
 * `query_run` carrying the entry-point class plus coarse buckets — never SQL
 * text and never result cells. The buckets are asserted by membership in the
 * closed enums `@assay/telemetry` declares, not by value: `duration_bucket` is
 * wall-clock dependent, so pinning `'lt_50ms'` was a CI flake, not a contract.
 *
 * Cancel is UI-level abandonment (the engine has no client-facing interrupt):
 * the abandoned run's late result must never render, and `query_run` records
 * the abandonment as `outcome: 'cancelled'`.
 */

const h = vi.hoisted(() => ({ query: vi.fn(), cancelQuery: vi.fn() }))

vi.mock('../lib/engine', () => ({
  engineClient: { query: h.query, cancelQuery: h.cancelQuery },
}))

/** The `query_run` payload as the schema declares it (enums included). */
type QueryRunPayload = TelemetryPayload['query_run']

/** A runtime whose `query_run` payloads are captured verbatim for assertions. */
function captureRuntime(): { runtime: WebTelemetryRuntime; runs: QueryRunPayload[] } {
  const runs: QueryRunPayload[] = []
  const runtime: WebTelemetryRuntime = {
    ...fakeRuntime(),
    // The pane emits only `query_run`; capture the payload the schema would
    // have validated (the bucket enum assertions below read it back).
    emit: (_event, payload) => {
      runs.push(payload as unknown as QueryRunPayload)
    },
  }
  return { runtime, runs }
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

const allowRequest = (): boolean => true

function renderPanel(runtime: WebTelemetryRuntime, runRequest: SqlRunRequest | null = null) {
  render(
    <TelemetryProvider runtime={runtime}>
      <SqlPanel tableId="t1" runRequest={runRequest} claimRequest={allowRequest} />
    </TelemetryProvider>,
  )
}

/** The `query_run` payloads captured so far, by entry point. */
function kinds(runs: readonly QueryRunPayload[]): QueryKind[] {
  return runs.map((run) => run.query_kind)
}

/**
 * Drive the UI through one entry point and wait until THAT entry point's
 * `query_run` has been captured (the emitted payload is the thing asserted,
 * so it is also the only synchronisation device used here).
 */
async function exerciseEntryPoint(
  entry: QueryKind,
  runtime: WebTelemetryRuntime,
  runs: readonly QueryRunPayload[],
): Promise<void> {
  if (entry === 'nested_action') {
    renderPanel(runtime, { sql: 'SELECT 1', seq: 1, session: 1 })
    await waitFor(() => {
      expect(kinds(runs)).toContain('nested_action')
    })
    return
  }
  renderPanel(runtime)
  fireEvent.change(screen.getByTestId('sql-input'), { target: { value: 'SELECT 1' } })
  fireEvent.click(screen.getByTestId('sql-run'))
  await waitFor(() => {
    expect(kinds(runs)).toContain('user_sql')
  })
  if (entry !== 'paging') return
  fireEvent.click(screen.getByTestId('sql-page-next'))
  await waitFor(() => {
    expect(kinds(runs)).toContain('paging')
  })
}

afterEach(cleanup)
beforeEach(() => {
  h.query.mockReset()
  h.query.mockResolvedValue(result(SQL_PAGE_SIZE))
  // Plumbing only (R-9/ADR 0052): the Cancel control now also asks the
  // engine to stop. The assertions below are unchanged and pin the same
  // abandonment/telemetry contract.
  h.cancelQuery.mockReset()
  h.cancelQuery.mockResolvedValue({ cancelSent: true })
})

describe('SqlPanel telemetry — query_run (design §2/Appendix C)', () => {
  it.each(['user_sql', 'nested_action', 'paging'] as const)(
    'emits query_run with a coarse row bucket for a successful %s run',
    async (entry) => {
      const { runtime, runs } = captureRuntime()
      await exerciseEntryPoint(entry, runtime, runs)

      const run = runs.find((candidate) => candidate.query_kind === entry)
      if (run === undefined) throw new Error(`no query_run emitted for ${entry}`)

      expect(run.query_kind).toBe(entry)
      expect(run.outcome).toBe('success')
      // `bucketRowCount` wiring: a full page of rows is one coarse bucket.
      expect(run.row_count_bucket).toBe('1_1k')
      // A closed enum, so only membership is asserted — never a wall-clock
      // value (that was the flake).
      expect(DURATION_BUCKETS).toContain(run.duration_bucket)
    },
  )

  it('emits cancelled when a running query is abandoned, and the late result is discarded', async () => {
    let resolveQuery: ((value: unknown) => void) | undefined
    h.query.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveQuery = resolve
        }),
    )
    const { runtime, runs } = captureRuntime()
    renderPanel(runtime)
    fireEvent.change(screen.getByTestId('sql-input'), { target: { value: 'SELECT 1' } })
    fireEvent.click(screen.getByTestId('sql-run'))
    fireEvent.click(screen.getByTestId('sql-cancel'))

    const cancelled = runs.find((run) => run.outcome === 'cancelled')
    if (cancelled === undefined) throw new Error('no cancelled query_run emitted')
    expect(cancelled.query_kind).toBe('user_sql')
    expect(kinds(runs)).toContain('user_sql')

    // The abandoned run stays abandoned: resolve the in-flight query with a
    // non-empty page and let the promise tail run. Nothing may render and no
    // success may be reported for a run the user has already cancelled.
    await act(async () => {
      resolveQuery?.(result(3))
    })
    expect(screen.queryByTestId('sql-result')).toBeNull()
    expect(screen.getByTestId('sql-status').textContent).toBe('Cancelled')
    expect(runs.map((run) => run.outcome)).not.toContain('success')
  })
})
