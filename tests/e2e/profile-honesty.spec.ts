import path from 'node:path'
import { expect, test } from './support/fixture'
import { openFixture } from './support/fixtures'
import { cell, editCell } from './support/grid'

/**
 * R-7 (ADR 0012 amendment 2026-12-05) — the decisive real-engine profile
 * honesty fact: the same column statistic differs between the edited view and
 * the file as opened, and the default run profiles the edited view.
 *
 * The label/note copy and undo behaviour are pinned at the component level
 * (`web:App.profile-honesty.test.tsx`, `web:profile/ProfilePanel.honesty.test.tsx`);
 * this browser-only leg keeps the real-engine numbers: income max = 99999 for
 * the edited view vs 75000 for the file as opened.
 *
 * Privacy (ADR 0025): the picked file name never renders.
 */

const CUSTOMERS_FIXTURE = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')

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

test('the default profile computes the edited view from the real engine; the file as opened stays reachable', async ({
  page,
}) => {
  // Keep the shell defaults so the journey really expands Profile itself.
  await openFixture(page, CUSTOMERS_FIXTURE, { expandSections: false })

  // Stage one cell edit (income of the first customer: 52000 → 99999).
  await editCell(page, 0, 2, '99999')
  await expect(cell(page, 0, 2)).toHaveText('99999')

  await page.getByTestId('profile-toggle').click()
  await expect(page.getByTestId('profile-toggle')).toHaveAttribute('aria-expanded', 'true')
  await page.getByTestId('profile-run').click()
  await expect(page.getByTestId('profile-section')).toHaveAttribute('data-state', 'done', {
    timeout: 30_000,
  })
  await expect(page.getByTestId('profile-rowcount-value')).toHaveText('5')
  // The edited number comes back from the real overlay profile query.
  await expect(columnMax(page, 'income')).toHaveText('99999')

  // "Compute for the file as opened": the file's own max (75000).
  await page.getByTestId('profile-run-other').click()
  await expect(columnMax(page, 'income')).toHaveText('75000')

  // Privacy (ADR 0025): no picked file name in the panel copy.
  await expect(page.getByTestId('profile-section')).not.toContainText('customers.parquet')
})
