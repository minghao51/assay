// SPDX-License-Identifier: AGPL-3.0-or-later

import path from 'node:path'
import { expect, test } from './support/fixture'
import { openCustomersFixture } from './support/fixtures'
import { cell, editCell } from './support/grid'

/**
 * WA-01 — the BEST-EFFORT native beforeunload warning for applied session
 * work. Playwright can arm a real dialog handler and dismiss/accept it; no
 * production hook or custom modal is used. The browser may omit the event on
 * some clients, so this case proves the Chromium path the audit measured,
 * not a universal guarantee.
 *
 * Stay leaves the engine and overlay live enough to serve another grid
 * action; Leave discards in-memory work and starts a fresh session.
 */
const CUSTOMERS = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')

test.beforeEach(async ({ page }) => {
  // The hidden-file fallback is the picker path the shared open helper drives.
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // A non-configurable picker would fail loudly instead of silently opening.
    }
  })
})

async function stageOneEdit(page: import('@playwright/test').Page): Promise<string> {
  const before = await cell(page, 0, 2).innerText()
  await editCell(page, 0, 2, '99000')
  await expect(cell(page, 0, 2)).toHaveText('99000')
  await expect(page.getByTestId('section-summary-history')).toHaveText('History · 1 pending')
  await expect(page.getByTestId('edit-live-region')).toContainText('Edit committed.')
  return before
}

test('a real beforeunload warning: dismissing keeps the session, accepting leaves a fresh session', async ({
  page,
}) => {
  await openCustomersFixture(page, CUSTOMERS)
  const before = await stageOneEdit(page)

  // Arm the handler BEFORE navigation: relying on Playwright's default
  // auto-dismiss would not prove the app actually requested the prompt.
  // Drive the navigation from the page so a CANCELLED reload does not make
  // Playwright's own reload lifecycle treat the abort as a failed navigation.
  const dialog = page.waitForEvent('dialog')
  await page.evaluate(() => {
    // Return from evaluate BEFORE the navigation destroys this context.
    setTimeout(() => window.location.reload(), 0)
  })
  const raised = await dialog
  expect(raised.type()).toBe('beforeunload')
  await raised.dismiss()

  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready')
  await expect(cell(page, 0, 2)).toHaveText('99000')
  await expect(page.getByTestId('section-summary-history')).toHaveText('History · 1 pending')
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')

  // A real undo proves the worker still serves grid work after Stay; the
  // warning must not have disposed it.
  await page.getByTestId('task-change').click()
  await page.getByTestId('history-undo').click()
  await expect(cell(page, 0, 2)).toHaveText(before)
  await expect(page.getByTestId('section-summary-history')).toHaveCount(0)

  // Accepting the same warning leaves a fresh session and does not change
  // the source: stage an edit again, reload, then accept the dialog.
  await editCell(page, 0, 2, '99000')
  await expect(cell(page, 0, 2)).toHaveText('99000')
  const acceptDialog = page.waitForEvent('dialog')
  await page.evaluate(() => {
    setTimeout(() => window.location.reload(), 0)
  })
  const accepted = await acceptDialog
  expect(accepted.type()).toBe('beforeunload')
  await accepted.accept()
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle')
  await expect(page.getByTestId('grid-total-rows')).toHaveCount(0)
})
