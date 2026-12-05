import path from 'node:path'
import { expect, test } from './support/fixture'
import { openFixture, openSection } from './support/fixtures'
import { cell, editCell } from './support/grid'

/**
 * R-7 (ADR 0012 amendment 2026-12-05) — profile honesty journey over the real
 * stack, with the edited view as the default subject:
 *
 * open fixture → stage one cell edit → expand Profile → the label names the
 * current dataset view and the note says the staged change will be included →
 * compute (the DEFAULT run profiles the current dataset view) → the numbers
 * contain the edit (income max = 99999) and the note states the applied count →
 * "Compute for the file as opened" → the numbers revert to the file's (income
 * max = 75000) and the label/note say so → undo → the note disappears.
 *
 * This is the decisive pin: the same column statistic differs between the two
 * views, and each result is labelled with the view it describes. Copy is
 * byte-pinned (em dash included). Privacy (ADR 0025): the copy is value-free and
 * the picked file name never renders.
 */

const CUSTOMERS_FIXTURE = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')

const NEXT_CURRENT = 'Statistics will describe the current dataset view.'
const LABEL_CURRENT = 'Statistics describe the current dataset view.'
const LABEL_OPENED = 'Statistics describe the file as opened.'
const PENDING_ONE = '1 staged change will be included in these statistics.'
const INCLUDED_ONE = '1 staged change was applied when these statistics were computed.'
const EXCLUDED_ONE = '1 staged change is not included in these statistics.'

/** One column's Max statistic cell (the panel renders one def-list per column). */
function columnMax(page: import('@playwright/test').Page, name: string) {
  return page
    .locator(`[data-testid="profile-column"][data-col-name="${name}"]`)
    .getByTestId('profile-stat-max')
}

test.beforeEach(async ({ page }) => {
  // Hidden-<input type="file"> fallback (the m1-5 pattern).
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global would be a Chromium change; fail loudly later.
    }
  })
})

test('the default profile describes the edited view, and the file as opened stays reachable', async ({
  page,
}) => {
  // Keep the shell defaults so the journey really expands Profile itself.
  await openFixture(page, CUSTOMERS_FIXTURE, { expandSections: false })

  // Stage one cell edit (income of the first customer: 52000 → 99999).
  await editCell(page, 0, 2, '99999')
  await expect(cell(page, 0, 2)).toHaveText('99999')

  // Expand Profile: the label names the next run's subject (the current view)
  // and the note says the staged change will be included.
  await page.getByTestId('profile-toggle').click()
  await expect(page.getByTestId('profile-toggle')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('profile-section')).toHaveAttribute('data-state', 'idle')
  await expect(page.getByTestId('profile-standing-hint')).toHaveText(NEXT_CURRENT)
  await expect(page.getByTestId('profile-staged-note')).toHaveText(PENDING_ONE)
  // The idle explanatory body (and the element other specs read) is intact.
  await expect(page.getByTestId('profile-table-id')).toBeVisible()

  // Compute (default = the current dataset view): the edit is IN the numbers.
  await page.getByTestId('profile-run').click()
  await expect(page.getByTestId('profile-section')).toHaveAttribute('data-state', 'done', {
    timeout: 30_000,
  })
  await expect(page.getByTestId('profile-rowcount-value')).toHaveText('5')
  await expect(columnMax(page, 'income')).toHaveText('99999')
  await expect(page.getByTestId('profile-standing-hint')).toHaveText(LABEL_CURRENT)
  await expect(page.getByTestId('profile-staged-note')).toHaveText(INCLUDED_ONE)

  // The file as opened stays one labelled click away — and its numbers are the
  // file's, not the edited view's.
  await page.getByTestId('profile-run-other').click()
  await expect(columnMax(page, 'income')).toHaveText('75000')
  await expect(page.getByTestId('profile-standing-hint')).toHaveText(LABEL_OPENED)
  await expect(page.getByTestId('profile-staged-note')).toHaveText(EXCLUDED_ONE)

  // Undo back to zero active operations: nothing is staged any more, so the
  // note disappears. The label keeps describing the view those numbers came
  // from (the run's stamp), never a claim about "now".
  await openSection(page, 'history')
  await page.getByTestId('history-undo').click()
  await expect(cell(page, 0, 2)).toHaveText('52000')
  await expect(page.getByTestId('profile-staged-note')).toHaveCount(0)
  await expect(page.getByTestId('profile-standing-hint')).toHaveText(LABEL_OPENED)

  // Privacy (ADR 0025): no picked file name in the panel copy.
  await expect(page.getByTestId('profile-section')).not.toContainText('customers.parquet')
})
