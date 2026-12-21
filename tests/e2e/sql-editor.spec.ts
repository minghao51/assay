import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { openFixtureAndGetTableId } from './support/fixtures'

// Task m2-4 proof (handoff §6): the SQL editor + result pane over the full
// stack — editor → web-side LIMIT/OFFSET wrap (the engine `query()` op has no
// wire-level paging) → engineClient.query() → first Arrow batch → projected
// page (reusing the grid's ArrowTableLike/projectBatchToRows seam).
//
// Browser-only legs kept here:
// (a) a real DuckDB query returns rows into the pane (wiring),
// (b) a deliberately slow query can be cancelled while in flight (UI-level
//     abandonment — the engine has no interrupt) and a follow-up query works,
// (c) real DuckDB binder error text reaches the pane,
// (d) a typed SQL result renders exactly what the grid renders for the same
//     value in the real engine (cross-surface parity has no faster owner).
//
// The app under test is the real composition root served at '/' by the first
// webServer in playwright.config.ts, opened on the COMMITTED golden fixtures.
// Picker path (m1-5/m1-6 pattern): an init script removes the FSA global so
// the app takes the hidden-<input type="file"> fallback. Privacy (ADR 0025):
// the pane never renders the picked file's name, and nothing about the SQL or
// results is logged.

const FIXTURES_DIR = path.join(process.cwd(), 'fixtures', 'parquet')
const CUSTOMERS_FIXTURE = path.join(FIXTURES_DIR, 'customers.parquet')
const TEMPORAL_FIXTURE = path.join(FIXTURES_DIR, 'temporal.parquet')

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global would be a Chromium change; the fallback
      // would then be skipped and the test would fail loudly at the chooser.
    }
  })
})

/** Type a statement into the editor and press Run. */
async function runSql(page: Page, sql: string): Promise<void> {
  await page.getByTestId('sql-input').fill(sql)
  await page.getByTestId('sql-run').click()
}

/**
 * The SQL-facing view name for an opened table: the engine registers the
 * DuckDB view under its `assay_` namespace (`assay_t1`), while the UI
 * displays the bare id (`t1`). The same convention is pinned by unit tests
 * on both sides (engine-duckdb table-registry, web paged-query).
 */
function sqlTable(tableId: string): string {
  return `assay_${tableId}`
}

test('runs a query against the opened fixture and renders its contents as data', async ({
  page,
}) => {
  const tableId = await openFixtureAndGetTableId(page, CUSTOMERS_FIXTURE)
  await expect(page.getByTestId('sql-table-id')).toHaveText(tableId)

  await runSql(page, `SELECT customer_id, country, income FROM "${sqlTable(tableId)}"`)
  await expect(page.getByTestId('sql-panel')).toHaveAttribute('data-state', 'done')
  await expect(page.getByTestId('sql-status')).toHaveText('Done')
  // A real DuckDB query returns rows into the pane (wiring only: headers,
  // paging and copy are owned by SqlPanel.result.test.tsx / paged-query.test.ts).
  await expect(page.locator('[data-testid="sql-result-row"]')).toHaveCount(5)
})

test('cancels a running slow query (abandonment) and a follow-up query still works', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await openFixtureAndGetTableId(page, CUSTOMERS_FIXTURE)

  // A deliberately slow aggregate: a 400M-pair product summed per pair.
  // Measured in this browser build while authoring: ~2.8 s end-to-end (native
  // multi-threaded DuckDB needs ~0.3 s; the app's single-threaded mvp WASM
  // bundle is far slower) — reliably long enough that the pane is
  // demonstrably in flight when Cancel lands. (It returns its one row only
  // after computing everything, so the engine stays busy until the FIFO slot
  // frees — exactly the abandonment scenario.)
  await runSql(page, 'SELECT sum(a.i * b.i) FROM range(20000) AS a(i), range(20000) AS b(i)')
  await expect(page.getByTestId('sql-panel')).toHaveAttribute('data-state', 'running')
  await expect(page.getByTestId('sql-cancel')).toBeEnabled()

  // q-5: the pane's own `running` state (asserted just above; the engine op is
  // dispatched synchronously before that state renders) is the observable that
  // the query is in flight, so the fixed 300 ms settle is gone. Cancel still
  // lands while the ~2.8 s aggregate computes, and the `cancelled` assertion
  // below fails if it did not.
  await page.getByTestId('sql-cancel').click()

  // Cancelled is a first-class pane state — with the honest semantics note:
  // the engine has no interrupt, the abandoned query keeps running
  // worker-side, and its late result never renders.
  await expect(page.getByTestId('sql-panel')).toHaveAttribute('data-state', 'cancelled')
  await expect(page.getByTestId('sql-status')).toHaveText('Cancelled')
  await expect(page.getByTestId('sql-cancel-note')).toBeVisible()
  await expect(page.getByTestId('sql-error')).toHaveCount(0)
  await expect(page.getByTestId('sql-cancel')).toBeDisabled()
  await expect(page.getByTestId('sql-run')).toBeEnabled() // the pane accepts a new run

  // The follow-up queues behind the abandoned query on the worker's FIFO,
  // then answers normally — allow generous time.
  await runSql(page, 'SELECT 41 + 1 AS answer')
  await expect(page.getByTestId('sql-panel')).toHaveAttribute('data-state', 'running')
  await expect(page.getByTestId('sql-panel')).toHaveAttribute('data-state', 'done', {
    timeout: 90_000,
  })
  await expect(page.getByTestId('sql-result-header')).toHaveText(['answer'])
  await expect(page.locator('[data-testid="sql-result-cell"]')).toHaveText('42')
})

test('real DuckDB binder error text reaches the pane', async ({ page }) => {
  const tableId = await openFixtureAndGetTableId(page, CUSTOMERS_FIXTURE)

  // The real engine's own binder diagnostic surfaces in the alert.
  await runSql(page, `SELECT nope FROM "${sqlTable(tableId)}"`)
  await expect(page.getByTestId('sql-panel')).toHaveAttribute('data-state', 'error')
  await expect(page.getByTestId('sql-error')).toBeVisible()
  await expect(page.getByTestId('sql-error')).toContainText('Binder Error')
  await expect(page.getByTestId('sql-error')).toContainText('nope')
  await expect(page.getByTestId('sql-status')).toHaveText('Failed')
  await expect(page.getByTestId('sql-result')).toHaveCount(0) // no stale page
})

// ---- R-5 (WF-O2): a typed SQL result renders like the grid ----------------
//
// The pane reads each result field's Arrow TYPE (probe record §5: present for
// base columns, aliases and computed expressions alike, and preserved through
// the pane's own LIMIT/OFFSET wrap) and parses it once per field. Every SQL run
// is that wrap — `SELECT * FROM (<user sql>) AS _assay_page LIMIT 50 OFFSET 0` —
// so a typed first page proves the wrap preserves the metadata.
test('a typed SQL result renders exactly what the grid renders for the same value', async ({
  page,
}) => {
  const tableId = await openFixtureAndGetTableId(page, TEMPORAL_FIXTURE)
  await expect(page.getByTestId('grid-total-rows')).toHaveText('4')

  // The grid's own row 0 cell text — the display-text authority for parity.
  const row0 = page.locator('[data-testid="grid-row"][data-row-index="0"]')
  await expect(row0).toHaveAttribute('data-status', 'ready')
  const gridText = await row0
    .getByTestId('grid-cell')
    .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()))
  expect(gridText).toHaveLength(4)

  await runSql(
    page,
    `SELECT d, ts, ts_ns, t, ts AS renamed, d + 1 AS next_day FROM "${sqlTable(tableId)}"`,
  )
  await expect(page.getByTestId('sql-panel')).toHaveAttribute('data-state', 'done')
  const cells = page
    .locator('[data-testid="sql-result-row"]')
    .first()
    .locator('[data-testid="sql-result-cell"]')

  // Base columns: byte-identical to the grid cell (DATE, TIMESTAMP, the raw
  // TIMESTAMP_NS fallback, TIME) — one value, one display text.
  for (const [index, expected] of gridText.entries()) {
    await expect(cells.nth(index)).toHaveText(expected)
  }
  await expect(cells.nth(2)).not.toContainText('T') // TIMESTAMP_NS stays raw
  // An alias over a base column keeps the base column's declared type.
  await expect(cells.nth(4)).toHaveText('2024-02-29T13:45:12.123456Z')
  // A computed DATE expression renders through the DATE rule (probe §6: date
  // arithmetic is declared DATE by both the shipped and the pinned engine).
  await expect(cells.nth(5)).toHaveText('2024-03-01')

  // An UNTYPED value stays raw: `NULL` typed as an ordinary integer is not a
  // temporal and must never be decoded.
  await runSql(page, `SELECT NULL AS maybe FROM "${sqlTable(tableId)}" LIMIT 1`)
  await expect(page.getByTestId('sql-panel')).toHaveAttribute('data-state', 'done')
  await expect(
    page.locator('[data-testid="sql-result-row"]').first().getByTestId('sql-result-cell').first(),
  ).toHaveText('')
})
