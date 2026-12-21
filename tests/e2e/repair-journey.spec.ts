import type { Page } from '@playwright/test'
import { expect, test } from './support/fixture'
import { activateTask, openCustomersFixture } from './support/fixtures'

/**
 * EW-04I — the column-repair journey on the real engine (DuckDB-WASM in the
 * worker) and the real overlay SQL composer.
 *
 * Browser-only leg kept here: the real engine repair-preview returns the
 * affected count (a genuine `overlay_repair` query result). The preview
 * counts/examples, Apply one-history-entry, undo/redo, trim semantics, the
 * refusal legs and the U1/U2 gates are owned by the component/unit suites
 * (`web:App.repair.test.tsx`, `web:edit/repair/preview.test.ts`,
 * `useRepairPreview.test.tsx`, `useEditingSession.repair.test.tsx`).
 *
 * Privacy (ADR 0025): the picked file's name never renders (the shared open
 * helper pins it).
 */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // A non-configurable global is a Chromium change; the file-input
      // fallback below would fail loudly, which is what we want.
    }
  })
  await openCustomersFixture(page)
})

/** Reveal the editing surface (Change task) and open the repair dialog. */
async function openRepairSurface(page: Page): Promise<void> {
  await activateTask(page, 'change')
  const toggle = page.getByTestId('section-toggle-editing')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await page.getByTestId('repair-open').click()
  await expect(page.getByTestId('repair')).toBeVisible()
}

test('the real engine repair preview returns the affected row count', async ({ page }) => {
  await openRepairSurface(page)

  await page.getByTestId('repair-column').selectOption('country')
  await page.getByTestId('repair-mapping').fill('SG => Singapore')
  await page.getByTestId('repair-preview').click()

  // 5 scanned / 2 changed / 3 unchanged from one real overlay_repair query.
  await expect(page.getByTestId('repair-count-affected')).toHaveText('2', { timeout: 20_000 })
})
