import path from 'node:path'
import { expect, test } from './support/fixture'
import { openFixture } from './support/fixtures'
import { waitForReadyRow } from './support/grid'

// UI-RD-01 / rd-3 — task framing in a real browser.
//
// The task membership/defaults and keyboard radio-group behaviour are owned by
// `web:workbench/tasks.test.ts`, `TaskNav.test.tsx` and
// `App.task-switch.test.tsx`. This file keeps only the browser-only facts:
// switching task does not remount/refetch the real-engine grid, the context
// action's real focus hand-off, and the narrow stacked layout (ADR 0044).

const CUSTOMERS = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      /* non-configurable global would fail the open flow loudly */
    }
  })
})

async function openCustomers(page: import('@playwright/test').Page): Promise<void> {
  await openFixture(page, CUSTOMERS, { assertFileNameHidden: true, expandSections: false })
  await waitForReadyRow(page, 0)
}

test('switching task keeps the real-engine grid mounted and ready', async ({ page }) => {
  await openCustomers(page)

  await page.getByTestId('task-check').click()
  await expect(page.getByTestId('grid')).toBeVisible()
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')
})

test('the context action moves focus to the contract opener', async ({ page }) => {
  await openCustomers(page)

  await page.getByTestId('context-action').click()
  await expect(page.getByTestId('validation-open-contract')).toBeFocused()
})

test('below 1024px the same sections stack and every section stays reachable', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 })
  await openCustomers(page)

  await expect(page.getByTestId('task-nav')).toBeVisible()
  await expect(page.getByTestId('section-nav').locator('a')).toHaveCount(12)

  const yOf = async (id: string): Promise<number> => {
    const box = await page.locator(`#section-${id}`).boundingBox()
    if (box === null) throw new Error(`missing box for ${id}`)
    return box.y
  }
  // Documented slice-1 order: schema → grid → editing … (no task filtering).
  expect(await yOf('schema')).toBeLessThan(await yOf('grid'))
  expect(await yOf('grid')).toBeLessThan(await yOf('editing'))

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)
})
