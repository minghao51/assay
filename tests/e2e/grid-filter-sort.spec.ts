import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { readGridStats } from './support/grid-stats'
import { openCustomersFixture, openFilterBar } from './support/fixtures'

// Task m2-3 proof (handoff §6): the web filter/sort UI over the full stack —
// header sort toggle → GridViewportModel.setSort → DuckDbGridProvider → the
// engine's filtered/sorted windows (m2-2), and the compose-row predicate
// editor → setFilters → filtered windows + filtered rowCount. The app under
// test is the real composition root served at '/' by the first webServer in
// playwright.config.ts, opened on the COMMITTED golden fixture
// customers.parquet (5 rows; income of customer 3 is NULL; DuckDB's default
// null order is NULLS LAST in both directions):
//
//   customer_id country income     signup_date
//   1           SG      52000      2025-01-04
//   2           US      61000      2025-01-11
//   3           SG      NULL       2025-02-02
//   4           DE      48000      2025-02-19
//   5           US      75000      2025-03-01
//
// The component-level state tables (sort cycling, chips, draft markers, the
// reload-failure copy) are owned by `apps/web/src/grid/FilterBar.test.tsx`
// and the model tests; this file keeps the real-DuckDB sort+filter journey.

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

async function clickSort(page: Page, column: string): Promise<void> {
  await page.locator(`[data-testid="grid-sort-toggle"][data-col-name="${column}"]`).click()
}

/** Assert the header sort toggle's visible state (none/asc/desc). */
async function expectSortState(page: Page, column: string, state: string): Promise<void> {
  await expect(
    page.locator(`[data-testid="grid-sort-toggle"][data-col-name="${column}"]`),
  ).toHaveAttribute('data-sort', state)
}

/**
 * The customer_id cells of every READY grid row, in row order (the fixture's
 * 5 rows all fit one viewport window, so the virtualizer renders them all).
 *
 * ug-11: the row's first child is its 1-based row-number gutter, so schema
 * column 0 is `:nth-child(2)` (income, column 2, is `:nth-child(4)`).
 */
function expectCustomerOrder(page: Page, ids: string[]): Promise<void> {
  return expect(
    page.locator(
      '[data-testid="grid-row"][data-status="ready"] [data-testid="grid-cell"]:nth-child(2)',
    ),
  ).toHaveText(ids)
}

/** Open the collapsed `SQL predicates` escape hatch (ug-18). */
async function openSqlPredicates(page: Page): Promise<void> {
  const disclosure = page.getByTestId('filter-sql-disclosure')
  if ((await disclosure.getAttribute('open')) === null) {
    await disclosure.locator('summary').click()
  }
  await expect(disclosure).toHaveAttribute('open', '')
}

/** Drive the one compose row (ug-18). */
async function composeFilter(
  page: Page,
  column: string,
  operator: string,
  value?: string,
): Promise<void> {
  await page.getByTestId('filter-compose-column').selectOption(column)
  await page.getByTestId('filter-compose-operator').selectOption(operator)
  if (value !== undefined) await page.getByTestId('filter-compose-value').fill(value)
  await page.getByTestId('filter-compose-apply').click()
}

function activeRow(page: Page, column: string) {
  return page.locator(`[data-testid="filter-active-row"][data-col-name="${column}"]`)
}

test('column-header sort honours the compiled ORDER BY and DuckDB NULLs-last', async ({ page }) => {
  await openCustomersFixture(page)
  await expectCustomerOrder(page, ['1', '2', '3', '4', '5']) // natural order

  // asc by income: 48000, 52000, 61000, 75000, NULL — the NULL row moves last
  // (DuckDB's default null order in both directions).
  await clickSort(page, 'income')
  await expectSortState(page, 'income', 'asc')
  await expect(
    page.locator(
      '[data-testid="grid-row"][data-status="ready"] [data-testid="grid-cell"]:nth-child(4)',
    ),
  ).toHaveText(['48000', '52000', '61000', '75000', 'NULL'])
  await expectCustomerOrder(page, ['4', '1', '2', '5', '3'])

  // desc by income: reversed, NULL still last.
  await clickSort(page, 'income')
  await expectSortState(page, 'income', 'desc')
  await expect(
    page.locator(
      '[data-testid="grid-row"][data-status="ready"] [data-testid="grid-cell"]:nth-child(4)',
    ),
  ).toHaveText(['75000', '61000', '52000', '48000', 'NULL'])
  await expectCustomerOrder(page, ['5', '2', '1', '4', '3'])
})

test('filter + sort journey: compose row, sort composition, windowed refetch, escape hatch', async ({
  page,
}) => {
  await openCustomersFixture(page)
  await openFilterBar(page)

  // Client-side rejection: a value-requiring operator with no value shows
  // readable copy inline and never changes the view.
  await composeFilter(page, 'income', 'gt')
  await expect(page.getByTestId('filter-builder-error')).toHaveText(
    'Enter a value for this operator.',
  )
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')

  // Numeric compose: income > 50000 narrows to 3 rows, refetched windowed.
  await composeFilter(page, 'income', 'gt', '50000')
  await expect(page.getByTestId('grid-total-rows')).toHaveText('3') // model re-read the filtered total
  await expect(page.getByRole('grid')).toHaveAttribute('aria-rowcount', '4') // + header row
  await expectCustomerOrder(page, ['1', '2', '5'])
  await expect(page.locator('[data-testid="filter-chip"] code')).toHaveText(['income > 50000'])
  await expect(
    page.locator('[data-testid="filter-active-remove"][data-col-name="income"]'),
  ).toBeVisible()
  await expect(activeRow(page, 'income')).toHaveCount(1)
  await expect(
    page.locator('[data-testid="filter-active-predicate"][data-col-name="income"]'),
  ).toHaveValue('> 50000')
  const stats = await readGridStats(page)
  expect(stats.fetches).toBeGreaterThanOrEqual(1)
  expect(stats.requested).toBe(3)
  expect(stats.maxSpan).toBeLessThanOrEqual(1000)

  // Sort the filtered view: income desc orders the matches 75000 → 61000 →
  // 52000 (the real DuckDB ORDER BY composed with the predicate).
  await clickSort(page, 'income')
  await clickSort(page, 'income')
  await expectSortState(page, 'income', 'desc')
  await expectCustomerOrder(page, ['5', '2', '1'])

  // The active row edits the predicate in place (SQL-fragment semantics).
  await page
    .locator('[data-testid="filter-active-predicate"][data-col-name="income"]')
    .fill('> 70000')
  await page.locator('[data-testid="filter-active-apply"][data-col-name="income"]').click()
  await expect(page.getByTestId('grid-total-rows')).toHaveText('1')
  await expectCustomerOrder(page, ['5'])

  // Categorical compose: country contains "U" (compiled to an escaped LIKE),
  // composing with the numeric filter.
  await composeFilter(page, 'country', 'contains', 'U')
  await expect(page.getByTestId('grid-total-rows')).toHaveText('1')
  await expectCustomerOrder(page, ['5'])
  await expect(page.getByTestId('filter-toggle')).toHaveText('Filters · 2 active: income, country')
  await expect(
    page.locator('[data-testid="filter-chip"][data-col-name="country"] code'),
  ).toHaveText("country LIKE '%U%' ESCAPE '\\'")

  // Removing one active row keeps the other filter (country = US → ids 5, 2,
  // sorted income desc).
  await page.locator('[data-testid="filter-active-remove"][data-col-name="income"]').click()
  await expect(page.getByTestId('grid-total-rows')).toHaveText('2')
  await expectCustomerOrder(page, ['5', '2'])
  await expect(page.getByTestId('filter-toggle')).toHaveText('Filters · 1 active: country')

  // The SQL escape hatch is collapsed by default and still compiles fragments
  // (the preserved m2-3 path); it replaces the same column's filter.
  await expect(page.getByTestId('filter-sql-disclosure')).not.toHaveAttribute('open', '')
  await openSqlPredicates(page)
  await page.locator('[data-testid="filter-input"][data-col-name="country"]').fill("= 'SG'")
  await page.locator('[data-testid="filter-apply"][data-col-name="country"]').click()
  await expect(page.getByTestId('grid-total-rows')).toHaveText('2')
  await expectCustomerOrder(page, ['1', '3'])
  await expect(page.getByTestId('filter-toggle')).toHaveText('Filters · 1 active: country')

  // Clearing the last filter returns all rows and the bare summary.
  await page.locator('[data-testid="filter-active-remove"][data-col-name="country"]').click()
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')
  await expect(page.getByTestId('filter-toggle')).toHaveText('Filters')
  await expect(page.getByTestId('filter-empty')).toBeVisible()
})
