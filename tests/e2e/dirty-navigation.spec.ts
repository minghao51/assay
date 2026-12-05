// SPDX-License-Identifier: AGPL-3.0-or-later

import path from 'node:path'
import { expect, test } from './support/fixture'
import { openCustomersFixture } from './support/fixtures'
import { cell, editCell } from './support/grid'

/**
 * WA-01 — the BEST-EFFORT native beforeunload warning for applied session
 * work. Playwright can arm a real dialog handler and dismiss/accept it; no
 * production hook or custom modal is used. The browser may omit the event on
 * some clients, so these cases prove the Chromium path the audit measured,
 * not a universal guarantee.
 *
 * Stay must leave the engine and overlay live enough to serve another grid
 * action; Leave may discard in-memory work and start a fresh session.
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

test('clean session reloads without a native warning', async ({ page }) => {
  await openCustomersFixture(page, CUSTOMERS)
  let dialogs = 0
  page.on('dialog', (dialog) => {
    dialogs += 1
    void dialog.dismiss()
  })

  await page.reload()
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle')
  expect(dialogs).toBe(0)
})

test('dismissed warning keeps the session, engine and undo usable', async ({ page }) => {
  await openCustomersFixture(page, CUSTOMERS)
  const before = await stageOneEdit(page)
  const types: string[] = []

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
  types.push(raised.type())
  await raised.dismiss()

  expect(types).toEqual(['beforeunload'])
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
})

test('accepted warning leaves a fresh session and does not change the source', async ({ page }) => {
  await openCustomersFixture(page, CUSTOMERS)
  await stageOneEdit(page)
  const types: string[] = []

  const dialog = page.waitForEvent('dialog')
  await page.evaluate(() => {
    setTimeout(() => window.location.reload(), 0)
  })
  const raised = await dialog
  types.push(raised.type())
  await raised.accept()

  expect(types).toEqual(['beforeunload'])
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle')
  await expect(page.getByTestId('grid-total-rows')).toHaveCount(0)
})
