import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { openFixture } from './support/fixtures'
import { cell, openEditor, waitForReadyRow } from './support/grid'

/**
 * ug-6 (UG-10) end-to-end pin: document-level Undo/Redo shortcuts plus the
 * first-append History cue, over the real composition root and the real
 * DuckDB-WASM engine on the committed `customers.parquet` golden fixture
 * (row 0, `income` = 52000).
 *
 * The fixture opens with `expandSections: false` so this leg sees the REAL
 * first paint (only Schema expanded, History collapsed) — the cue, not the
 * legacy shared helper, is what has to open History.
 *
 * Browser-only legs kept here (the component suite owns the rest):
 *
 * 1. a real document-level `Control+Z` inside the open cell editor keeps the
 *    browser's native text undo — the staged history never moves while an
 *    editor owns the key;
 * 2. `Control+Y` (the browser's alternative redo key) drives the staged
 *    history.
 *
 * Privacy (ADR 0025): assertions read the user's own local grid/history text
 * only; nothing is copied, announced or telemetered.
 */

const CUSTOMERS_FIXTURE = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')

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

/** Commit one cell edit through the inline editor (double-click, type, Enter). */
async function editCell(page: Page, value: string): Promise<void> {
  await openEditor(page, 0, 2)
  const editor = page.getByTestId('grid-editor-input')
  await editor.fill(value)
  await editor.press('Enter')
  await expect(page.getByTestId('grid-cell-editor')).toHaveCount(0)
}

test('document-level Undo/Redo shortcuts reach the app while an editor owns the key', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await openFixture(page, CUSTOMERS_FIXTURE, {
    assertFileNameHidden: true,
    expandSections: false,
  })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')
  await waitForReadyRow(page, 0)

  const income = cell(page, 0, 2)
  await expect(income).toHaveText('52000')
  await editCell(page, '99999')
  await expect(income).toHaveText('99999')

  // While the editor is open, a real document-level keydown reaches the app
  // (the browser key map fires) but native text undo wins: history does not
  // move and the editor stays open.
  await openEditor(page, 0, 2)
  await expect(page.getByTestId('grid-editor-input')).toHaveValue('99999')
  await page.getByTestId('grid-editor-input').press('Control+Z')
  await expect(page.getByTestId('grid-cell-editor')).toBeVisible()
  await expect(page.getByTestId('history-cursor')).toHaveText('Step 1 of 1 applied')
  await page.getByTestId('grid-editor-input').press('Escape')
  await expect(page.getByTestId('grid-cell-editor')).toHaveCount(0)

  // Control+Z and Control+Y (the browser's alternative redo key) drive the
  // staged history at the document level.
  await income.focus()
  await page.keyboard.press('Control+Z')
  await expect(income).toHaveText('52000')
  await expect(page.getByTestId('history-cursor')).toHaveText('Step 0 of 1 applied')
  await page.keyboard.press('Control+Y')
  await expect(income).toHaveText('99999')
  await expect(page.getByTestId('history-cursor')).toHaveText('Step 1 of 1 applied')
})
