import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { writeValidationDatasetA } from './support/validation-datasets'
import { expandAllSections, openFixture } from './support/fixtures'

// m5-3 journey 1 (handoff §6 done-when): open a dirty dataset → import a
// contract → validate → jump to a failing row → fix the cell via M4 editing →
// re-validate → clean. The app under test is the real composition root; the
// engine is the real DuckDB-WASM validate op on the query lane; the contract
// is compiled by the real m5-1 compiler against the effective schema; every
// expected number below is CLI-derived (see support/validation-datasets.ts).
//
// The dataset rides the hidden-input fallback (m1-5 pattern), so BOTH pick
// gestures (dataset, contract) arrive as filechooser events.
// The 9-row rule-order/sample matrix is owned by the document/report models;
// this journey keeps the verdict flips + jump focus.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global would be a Chromium change; fail loudly later.
    }
  })
})

async function openDataset(page: Page, dataPath: string, contractPath: string): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
    timeout: 20_000,
  })

  let chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('open-button').click()
  await (await chooserPromise).setFiles(dataPath)
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('7')
  // q-15: expand the two-pane tool sections this journey drives (validation).
  // rd-3b: Validation is a Check section, so the open flow ends on Check.
  await expandAllSections(page, { endTask: 'check' })

  chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('validation-open-contract').click()
  await (await chooserPromise).setFiles(contractPath)
  await expect(page.getByTestId('validation-contract-name')).toHaveText('orders-basic')
  await expect(page.getByTestId('validation-contract-info')).toContainText('9 rules')
}

function ruleRow(page: Page, ruleId: string) {
  return page.locator(`[data-testid="validation-rule"][data-rule-id="${ruleId}"]`)
}

test('zero state downloads a starter contract', async ({ page }) => {
  test.setTimeout(120_000)
  const fixture = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')
  // rd-3b: the zero state and the starter download live in Validation (Check).
  await openFixture(page, fixture, { task: 'check' })

  // The zero state is the on-ramp: no contract is loaded yet.
  await expect(page.getByTestId('validation-contract-none')).toBeVisible()
  const starter = page.getByTestId('validation-starter-contract')
  await expect(starter).toBeVisible()
  await expect(starter).toBeEnabled()

  // The browser-only delivery fact: a real download event with the fixed
  // suggested filename. Content/parse are owned by starter-contract.test.ts.
  const downloadPromise = page.waitForEvent('download')
  await starter.click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('assay-starter-contract.yaml')
})

test('open → validate → jump to failing row → fix → re-validate → clean', async ({ page }) => {
  test.setTimeout(240_000)
  const dataset = writeValidationDatasetA()
  await openDataset(page, dataset.dataPath, dataset.contractPath)
  const main = page.locator('main')

  // --- Validate: the verdict line. ---
  await page.getByTestId('validation-run').click()
  await expect(page.getByTestId('validation-verdict')).toHaveText(
    '4 of 9 rules fail (7 rows checked).',
  )
  // No stale banner on a fresh verdict.
  await expect(page.getByTestId('validation-stale')).toHaveCount(0)

  // --- Jump to the failing row: the allowed-values sample (base #2). ---
  await ruleRow(page, 'columns[1].allowed-values').getByTestId('validation-sample-jump').click()
  const jumpedRow = page.locator('[data-testid="grid-row"][data-row-index="2"]')
  await expect(jumpedRow).toHaveAttribute('data-status', 'ready')
  await expect(jumpedRow).toBeInViewport()
  // ug-12 (UG-26): the jump is announced through the SINGLE polite region in
  // the domain display grammar, and roving focus lands on the target row (not
  // on the panel button that fired the jump). The row owns the grid's tab stop.
  await expect(page.getByTestId('edit-live-region')).toHaveText(
    'Showing base #2 in the grid and record inspector',
  )
  await expect(jumpedRow).toBeFocused()
  await expect(jumpedRow).toHaveAttribute('tabindex', '0')
  // The record inspector opened on the same row and shows the offending text.
  await expect(page.getByTestId('record-inspector')).toBeVisible()
  await expect(page.getByTestId('record-inspector')).toContainText('emea')

  // --- Fix the cell via M4 editing (the row the jump targeted). ---
  await jumpedRow.getByTestId('grid-cell').nth(1).dblclick()
  const editor = page.getByTestId('grid-editor-input')
  await expect(editor).toHaveValue('emea')
  await editor.fill('EMEA')
  await editor.press('Enter')
  await expect(page.getByTestId('grid-cell-editor')).toHaveCount(0)

  // --- Verdict freshness: the edit STALES the verdict immediately. ---
  await expect(page.getByTestId('validation-stale')).toBeVisible()
  await expect(page.getByTestId('validation-stale')).toContainText('stale')
  // The stale verdict stays viewable (its counts are unchanged).
  await expect(page.getByTestId('validation-verdict')).toHaveText(
    '4 of 9 rules fail (7 rows checked).',
  )

  // --- Re-validate: exactly the fixed rule cleared. ---
  await page.getByTestId('validation-run').click()
  await expect(page.getByTestId('validation-verdict')).toHaveText(
    '3 of 9 rules fail (7 rows checked).',
  )
  await expect(page.getByTestId('validation-stale')).toHaveCount(0)

  // --- Fix the remaining three rules (one edit per violating cell). ---
  // amount 999 → 450 (base #1)…
  const amountRow = page.locator('[data-testid="grid-row"][data-row-index="1"]')
  await amountRow.scrollIntoViewIfNeeded()
  await expect(amountRow).toHaveAttribute('data-status', 'ready')
  await amountRow.getByTestId('grid-cell').nth(2).dblclick()
  await page.getByTestId('grid-editor-input').fill('450')
  await page.getByTestId('grid-editor-input').press('Enter')
  // …order_id 1001 → 1006 (base #5, the unique duplicate)…
  const duplicateRow = page.locator('[data-testid="grid-row"][data-row-index="5"]')
  await duplicateRow.scrollIntoViewIfNeeded()
  await expect(duplicateRow).toHaveAttribute('data-status', 'ready')
  await duplicateRow.getByTestId('grid-cell').nth(0).dblclick()
  await page.getByTestId('grid-editor-input').fill('1006')
  await page.getByTestId('grid-editor-input').press('Enter')
  // …and order_id NULL → 1009 (base #6).
  const nullRow = page.locator('[data-testid="grid-row"][data-row-index="6"]')
  await nullRow.scrollIntoViewIfNeeded()
  await expect(nullRow).toHaveAttribute('data-status', 'ready')
  await nullRow.getByTestId('grid-cell').nth(0).dblclick()
  await page.getByTestId('grid-editor-input').fill('1009')
  await page.getByTestId('grid-editor-input').press('Enter')

  // The verdict went stale with every edit and stays honest about it.
  await expect(page.getByTestId('validation-stale')).toBeVisible()

  // --- Re-validate → clean: the journey's done-when. ---
  await page.getByTestId('validation-run').click()
  await expect(page.getByTestId('validation-verdict')).toHaveText(
    'Valid: 0 violations across 9 rules (7 rows checked).',
  )
  await expect(page.getByTestId('validation-stale')).toHaveCount(0)
  for (const row of await page.locator('[data-testid="validation-rule"]').all()) {
    await expect(row).toHaveAttribute('data-failing', 'false')
  }

  // --- Privacy: no file name in the page (ADR 0025). ---
  const dataName = dataset.dataPath.split('/').pop() ?? ''
  const contractName = dataset.contractPath.split('/').pop() ?? ''
  const bodyText = (await main.textContent()) ?? ''
  expect(bodyText).not.toContain(dataName)
  expect(bodyText).not.toContain(contractName)
})
