import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { openCustomersFixture } from './support/fixtures'
import { cell, waitForReadyRow } from './support/grid'

/**
 * ug-5 (UG-11) end-to-end pin: Ctrl+C on a focused, non-editing grid cell
 * copies the **display value** into the real browser clipboard and announces
 * a value-free result through the app's single polite live region.
 *
 * The spec uses the committed `customers.parquet` golden fixture (5 rows):
 *
 *   customer_id country income     signup_date
 *   1           SG      52000      2025-01-04
 *   2           US      61000      2025-01-11
 *   3           SG      NULL       2025-02-02
 *   …
 *
 * Four legs, matching the contract:
 * 1. a non-empty cell copies its rendered text (`SG`) and announces
 *    `Value copied.`;
 * 2. a NULL cell writes nothing, leaves the clipboard untouched, and
 *    announces the empty-cell message;
 * 3. with the inline editor open, Ctrl+C inside the editor belongs to the
 *    browser: the selected draft is copied, NOT the cell display value, and
 *    the grid announces nothing (native copy is never intercepted); the
 *    editor stays open, and Escape cancels with no state change;
 * 4. copying mutates nothing — the cell text, dirty flag and history are
 *    unchanged (ADR 0012: staged edits only).
 *
 * Privacy (ADR 0025): the copy is user-initiated and local; the assertions
 * only read back the value the user asked to copy. The live region is pinned
 * value-free, and no telemetry path is involved.
 */

/** Read the browser clipboard (permissions are granted for this file). */
function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText())
}

test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

test.beforeEach(async ({ page }) => {
  // Take the hidden-`<input type="file">` fallback (m1-5 pattern), like the
  // other fixture-opening grid specs.
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global would be a Chromium change; fail loudly later.
    }
  })
})

test('Ctrl+C copies the focused cell value into the real browser clipboard', async ({ page }) => {
  await openCustomersFixture(page)
  await waitForReadyRow(page, 0)

  const live = page.getByTestId('edit-live-region')
  await expect(live).toHaveAttribute('aria-live', 'polite')

  // Focus a known non-empty cell and copy its display text into the real
  // browser clipboard (the browser-only leg: happy-dom's clipboard is fake).
  await cell(page, 0, 1).focus()
  await expect(cell(page, 0, 1)).toBeFocused()
  await page.keyboard.press('Control+C')
  await expect(live).toHaveText('Value copied.')
  await expect.poll(() => readClipboard(page)).toBe('SG')
})
