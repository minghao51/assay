// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TelemetryProvider } from '../telemetry/TelemetryContext'
import { SqlPanel } from './SqlPanel'
import { SQL_PAGE_SIZE } from './paged-query'
import { fakeRuntime } from '../testing/fake-runtime'

/**
 * Result-pane honesty pins — what one delivered page SAYS about itself.
 *
 * The pane renders exactly one bounded page, so every claim it makes about the
 * whole result set is an inference; these tests pin the four inferences that
 * can be wrong in a plausible way, plus the per-column typing contract:
 *
 * - a page that exceeded one Arrow batch says so (`hasMore` → the truncation
 *   note), and a complete page never claims it;
 * - an empty page past the first reads as "the result set ended before it",
 *   never as "the query returned no rows" — the two are different facts;
 * - "End of results" appears only on a short *non-empty* final page (an empty
 *   page contradicting itself on screen is the bug guarded here);
 * - a new run clears the previous page instead of leaving stale rows visible
 *   while the new statement is still `running`;
 * - a typed cell is typed by ITS OWN column, so a multi-column result cannot
 *   render every cell under column 1's declared type.
 *
 * Errors, focus/reveal, telemetry entry points and union typing are pinned
 * elsewhere (`SqlPanel.errors/reveal/telemetry/union.test.tsx`); nothing here
 * re-derives them.
 */

const h = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('../lib/engine', () => ({
  engineClient: { query: h.query },
}))

/** One delivered page: `rows` rows in one `id` column, plus the engine's `hasMore`. */
function result(rows: number, hasMore = false) {
  const column = { get: () => 1 }
  return {
    batch: {
      numRows: rows,
      numCols: 1,
      getChildAt: () => column,
      schema: { fields: [{ name: 'id' }] },
    },
    hasMore,
  }
}

/** Arrow's `Type` wire values the pane's crosswalk reads (measured, see `paged-query.ts`). */
const ARROW_DATE = 8
const ARROW_TIMESTAMP = 10
/** Arrow's `TimeUnit` for a microsecond timestamp. */
const ARROW_UNIT_MICROSECOND = 2

/** One fixture column: its header name, its declared Arrow type, its projected payload. */
interface FixtureColumn {
  readonly name: string
  readonly type: { readonly typeId: number; readonly unit?: number | null }
  readonly value: unknown
}

/**
 * A one-row result whose columns each declare their OWN type — the shape the
 * engine delivers for `SELECT CAST(… AS DATE), CAST(… AS TIMESTAMP)`.
 */
function typedResult(columns: readonly FixtureColumn[]) {
  return {
    batch: {
      numRows: 1,
      numCols: columns.length,
      getChildAt: (index: number) => ({ get: (): unknown => columns[index]?.value }),
      schema: { fields: columns.map((column) => ({ name: column.name, type: column.type })) },
    },
    hasMore: false,
  }
}

function renderPanel() {
  return render(
    <TelemetryProvider runtime={fakeRuntime()}>
      <SqlPanel tableId="t1" runRequest={null} claimRequest={() => true} />
    </TelemetryProvider>,
  )
}

/** The composer-owned page wrap for one page (`composePageQuery`). */
function pageSql(sql: string, offset = 0): string {
  return `SELECT * FROM (${sql}) AS _assay_page LIMIT ${String(SQL_PAGE_SIZE)} OFFSET ${String(offset)}`
}

/** Type a statement and press Run (the manual entry point). */
function runQuery(sql: string): void {
  fireEvent.change(screen.getByTestId('sql-input'), { target: { value: sql } })
  fireEvent.click(screen.getByTestId('sql-run'))
}

afterEach(cleanup)
beforeEach(() => {
  h.query.mockReset()
})

const TRUNCATION_NOTE =
  'This page exceeded one Arrow batch — only its first batch was delivered by the engine.'

describe('SQL result pane — a page says what it actually delivered', () => {
  it.each([true, false])(
    'reports transport truncation only for a page with hasMore=%s',
    async (hasMore) => {
      // A page larger than one transported Arrow batch is presented honestly:
      // the note is the only thing distinguishing a partial page from the
      // complete one, so its absence for a complete page is asserted too.
      h.query.mockResolvedValueOnce(result(2, hasMore))
      renderPanel()
      runQuery('SELECT id FROM "assay_t1"')

      await screen.findByTestId('sql-result')
      if (hasMore) {
        expect(screen.getByTestId('sql-result-truncated').textContent).toBe(TRUNCATION_NOTE)
      } else {
        expect(screen.queryByTestId('sql-result-truncated')).toBeNull()
      }
    },
  )

  it('distinguishes an empty page past the first from an empty result', async () => {
    // offset === 0: the query itself returned nothing.
    h.query.mockResolvedValueOnce(result(0))
    renderPanel()
    runQuery('SELECT * FROM "assay_t1" WHERE 1 = 0')
    expect((await screen.findByTestId('sql-result-empty')).textContent).toBe(
      'The query returned no rows.',
    )

    // offset > 0: a full first page, then a page past the (page-aligned) end.
    // Saying "the query returned no rows" here would be a false claim about a
    // query that plainly had rows, and the user would stop trusting paging.
    cleanup()
    h.query.mockResolvedValueOnce(result(SQL_PAGE_SIZE))
    h.query.mockResolvedValueOnce(result(0))
    renderPanel()
    runQuery('SELECT * FROM "assay_t1"')
    await screen.findByTestId('sql-result')

    fireEvent.click(screen.getByTestId('sql-page-next'))
    expect((await screen.findByTestId('sql-result-empty')).textContent).toBe(
      'No rows on this page — the result set ended before it.',
    )
    // The second page really was the second page (offset 50), not a re-run of
    // the first one that happened to come back empty.
    expect(h.query).toHaveBeenLastCalledWith(pageSql('SELECT * FROM "assay_t1"', SQL_PAGE_SIZE))
  })

  const endOfResultsCases = [
    { label: 'a full page', rows: SQL_PAGE_SIZE, exhausted: false },
    { label: 'a short final page', rows: 10, exhausted: true },
    { label: 'an empty page', rows: 0, exhausted: false },
  ] as const

  it.each(endOfResultsCases)(
    'shows the end-of-results note only for $label (fewer rows than a full page, but not zero)',
    async ({ rows, exhausted }) => {
      // The note says "this page had fewer rows than a full page" — above an
      // EMPTY page it would contradict itself on screen.
      h.query.mockResolvedValueOnce(result(rows))
      renderPanel()
      runQuery('SELECT * FROM "assay_t1"')

      await screen.findByTestId(rows === 0 ? 'sql-result-empty' : 'sql-result')
      // The note is about a page WITH rows: assert the page really has them, so
      // "end of results" cannot be pinned over a table that rendered none.
      expect(screen.queryAllByTestId('sql-result-row')).toHaveLength(rows)
      if (exhausted) {
        expect(screen.getByTestId('sql-result-exhausted').textContent).toBe(
          'End of results — this page had fewer rows than a full page.',
        )
      } else {
        expect(screen.queryByTestId('sql-result-exhausted')).toBeNull()
      }
    },
  )

  it('clears the previous page when a new run starts instead of showing stale rows', async () => {
    h.query.mockResolvedValueOnce(result(2))
    renderPanel()
    runQuery('SELECT first')
    expect(await screen.findAllByTestId('sql-result-row')).toHaveLength(2)

    // The second run is still in flight: the old rows must already be gone, or
    // the user reads the previous statement's data as this statement's output.
    let settle: ((value: unknown) => void) | undefined
    h.query.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve
        }),
    )
    runQuery('SELECT second')

    expect(screen.getByTestId('sql-panel').getAttribute('data-state')).toBe('running')
    expect(screen.queryByTestId('sql-result')).toBeNull()
    expect(screen.queryByTestId('sql-result-empty')).toBeNull()

    await act(async () => {
      settle?.(result(3))
    })
    expect(screen.getAllByTestId('sql-result-row')).toHaveLength(3)
    expect(h.query).toHaveBeenNthCalledWith(2, pageSql('SELECT second'))
  })

  it('types each cell by its own column, not by the first column', async () => {
    // Column 1 is a DATE (TypeId 8, integral epoch-ms payload); column 2 is a
    // TIMESTAMP (TypeId 10, µs unit, fractional epoch-ms payload). Handing
    // every cell column 1's type would render the timestamp cell raw
    // (`1709214312123.456`) — a plausible-but-wrong render, which is exactly
    // what the R-5 per-column contract exists to prevent.
    h.query.mockResolvedValueOnce(
      typedResult([
        { name: 'd', type: { typeId: ARROW_DATE }, value: 1709164800000 },
        {
          name: 'ts',
          type: { typeId: ARROW_TIMESTAMP, unit: ARROW_UNIT_MICROSECOND },
          value: 1709214312123.456,
        },
      ]),
    )
    renderPanel()
    runQuery(
      "SELECT CAST('2024-02-29' AS DATE) AS d, CAST('2024-02-29 13:45:12.123456' AS TIMESTAMP) AS ts",
    )

    await screen.findByTestId('sql-result')
    expect(screen.getAllByTestId('sql-result-header').map((header) => header.textContent)).toEqual([
      'd',
      'ts',
    ])
    expect(screen.getAllByTestId('sql-result-cell').map((cell) => cell.textContent)).toEqual([
      '2024-02-29',
      '2024-02-29T13:45:12.123456Z',
    ])
  })
})
