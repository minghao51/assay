import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'

/**
 * wf-01 (WFD-06 = B) real-engine wiring pin: the declared temporal column
 * types (DATE / TIMESTAMP / TIMESTAMP_NS / TIME) reach the grid's
 * `data-col-type` from the real DuckDB-WASM engine.
 *
 * The display text per family and per precision is pinned at the unit level
 * (`web:grid/temporal-display.test.ts`, `web:grid/provider.test.ts`).
 */

const TEMPORAL_FIXTURE = path.join(process.cwd(), 'fixtures', 'parquet', 'temporal.parquet')

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global: the chooser assertion fails loudly instead.
    }
  })
})

async function openTemporal(page: Page): Promise<void> {
  await page.goto('/')
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('open-button').click()
  const chooser = await chooserPromise
  await chooser.setFiles(TEMPORAL_FIXTURE)
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('4')
}

test('declared temporal column types reach the grid from the real engine', async ({ page }) => {
  await openTemporal(page)

  await expect(page.locator('[data-testid="grid-header-cell"][data-col-name="d"]')).toHaveAttribute(
    'data-col-type',
    'DATE',
  )
  await expect(
    page.locator('[data-testid="grid-header-cell"][data-col-name="ts"]'),
  ).toHaveAttribute('data-col-type', 'TIMESTAMP')
  await expect(
    page.locator('[data-testid="grid-header-cell"][data-col-name="ts_ns"]'),
  ).toHaveAttribute('data-col-type', 'TIMESTAMP_NS')
  await expect(page.locator('[data-testid="grid-header-cell"][data-col-name="t"]')).toHaveAttribute(
    'data-col-type',
    'TIME',
  )
})
