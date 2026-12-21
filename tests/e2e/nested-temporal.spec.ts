import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'

/**
 * R-5 / WF-O2 real-engine wiring pin: declared temporal types inside nested
 * containers must reach the grid's parsed type tree from the real engine —
 * the schema → parsed-tree wiring that makes the nested decode legal.
 *
 * The rendered leaf strings themselves are pinned at the unit level
 * (`web:grid/nested-preview.test.ts`); this browser-only leg keeps the one
 * claim a synthesized vector cannot make: the real DuckDB-WASM schema
 * actually delivers the STRUCT/MAP labels to `data-col-type`.
 *
 * Picker path: as in the other web specs, the FSA global is removed so the
 * hidden-input fallback drives Playwright's filechooser.
 */

const FIXTURE = path.join(process.cwd(), 'fixtures', 'parquet', 'nested-temporal.parquet')

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global: the chooser assertion fails loudly instead.
    }
  })
})

async function openNestedTemporal(page: Page): Promise<void> {
  await page.goto('/')
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('open-button').click()
  const chooser = await chooserPromise
  await chooser.setFiles(FIXTURE)
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('4')
}

test('declared nested STRUCT/MAP types arrive in the grid from the real engine', async ({
  page,
}) => {
  await openNestedTemporal(page)

  await expect(page.locator('[data-testid="grid-header-cell"][data-col-name="s"]')).toHaveAttribute(
    'data-col-type',
    /STRUCT\(t TIMESTAMP, ns TIMESTAMP_NS/u,
  )
  await expect(page.locator('[data-testid="grid-header-cell"][data-col-name="m"]')).toHaveAttribute(
    'data-col-type',
    'MAP(VARCHAR, TIMESTAMP)',
  )
})
