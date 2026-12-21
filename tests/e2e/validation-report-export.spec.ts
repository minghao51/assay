import { mkdirSync, readFileSync } from 'node:fs'
import { expect, test } from './support/fixture'
import type { Download, Page } from '@playwright/test'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { writeValidationDatasetB } from './support/validation-datasets'
import { expandAllSections } from './support/fixtures'

// m5-3 journey 2: the failure report export browser-only nuggets — two real
// `download` events with the delivered extension, and the stale flag flipping
// in a real export. The bounded-set honesty, filter-to-failures, CSV bytes and
// JSON envelope are owned by `report-export.test.ts` / `report-model.test.ts`
// at the unit level.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
    } catch {
      // Non-configurable global would be a Chromium change; fail loudly later.
    }
  })
})

async function openDatasetB(page: Page): Promise<void> {
  const dataset = writeValidationDatasetB()
  await page.goto('/')
  let chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('open-button').click()
  await (await chooserPromise).setFiles(dataset.dataPath)
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('120')
  // q-15: expand the two-pane tool sections this journey drives (validation).
  // rd-3b: Validation is a Check section, so the open flow ends on Check.
  await expandAllSections(page, { endTask: 'check' })
  chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('validation-open-contract').click()
  await (await chooserPromise).setFiles(dataset.contractPath)
  await expect(page.getByTestId('validation-contract-name')).toHaveText('orders-audit')
}

/** Export through the panel, capturing the real download event. */
async function exportReport(page: Page, format: 'csv' | 'json'): Promise<Download> {
  await page.getByTestId(`validation-export-format-${format}`).check()
  const downloadPromise = page.waitForEvent('download')
  await page.getByTestId('validation-export-run').click()
  return downloadPromise
}

/** Persist a download under its suggested name (Playwright path is temp). */
async function saveDownload(download: Download): Promise<string> {
  const dir = path.join(tmpdir(), 'assay-m5-3-export')
  mkdirSync(dir, { recursive: true })
  const target = path.join(dir, `m5-3-${String(Date.now())}-${download.suggestedFilename()}`)
  await download.saveAs(target)
  return target
}

test('real download events carry the report extension and a stale verdict exports stale', async ({
  page,
}) => {
  test.setTimeout(240_000)
  await openDatasetB(page)

  // A real verdict is needed before exporting.
  await page.getByTestId('validation-run').click()
  await expect(page.getByTestId('validation-verdict')).toHaveText(
    '3 of 12 rules fail (120 rows checked).',
  )

  // --- Export CSV: a real download event with the .csv extension. ---
  const csv = await exportReport(page, 'csv')
  expect(csv.suggestedFilename().endsWith('.csv')).toBe(true)
  const csvPath = await saveDownload(csv)
  expect(csvPath.endsWith('.csv')).toBe(true)

  // --- Export JSON: the same, .json. ---
  const json = await exportReport(page, 'json')
  expect(json.suggestedFilename().endsWith('.json')).toBe(true)
  const jsonPath = await saveDownload(json)
  expect(jsonPath.endsWith('.json')).toBe(true)
  const payload = JSON.parse(readFileSync(jsonPath, 'utf8')) as { stale: boolean; valid: boolean }
  expect(payload.valid).toBe(false)
  expect(payload.stale).toBe(false)

  // --- Stale export honesty: an edit flags the exported verdict stale. ---
  const firstDataRow = page.locator('[data-testid="grid-row"][data-row-index="0"]')
  await expect(firstDataRow).toHaveAttribute('data-status', 'ready')
  await firstDataRow.getByTestId('grid-cell').nth(2).dblclick()
  await page.getByTestId('grid-editor-input').fill('10')
  await page.getByTestId('grid-editor-input').press('Enter')
  await expect(page.getByTestId('validation-stale')).toBeVisible()
  const staleJson = await exportReport(page, 'json')
  const stalePath = await saveDownload(staleJson)
  const stalePayload = JSON.parse(readFileSync(stalePath, 'utf8')) as { stale: boolean }
  expect(stalePayload.stale).toBe(true)
})
