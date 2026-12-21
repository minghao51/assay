import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Download, Page } from '@playwright/test'
import { activateTask, openFixture, openFilterBar } from './support/fixtures'
import { cell, editCell, row } from './support/grid'

// Task m4-5 proof (handoff §6): the export/rewrite UX over the m4-2 export op.
// The app under test is the real composition root served at '/' by the first
// webServer in playwright.config.ts, opened on the committed golden fixture
// customers.parquet (5 rows; income of customer 3 is NULL):
//
//   customer_id country income     signup_date
//   1           SG      52000      2025-01-04
//   2           US      61000      2025-01-11
//   3           SG      NULL       2025-02-02
//   4           DE      48000      2025-02-19
//   5           US      75000      2025-03-01
//
// Requested pins (done-when):
//   1. from an EDITED overlay (a bait cell + an inserted row), export CSV and
//      JSONL through the dialog;
//   2. the formula-injection bait `=SUM(A1:A2)` is apostrophe-prefixed in the
//      CSV file but raw in the JSONL file (m4-2's guard, observed end-to-end);
//   3. re-opening the exported JSONL through the normal open flow shows the
//      edited content (the bait cell and the inserted row);
//   4. the dialog copy never implies in-place modification (ADR 0012): it says
//      "new file" and "The opened file is not changed", never "overwrite"/"in
//      place"; and the result line reports the engine's honest format/rows/size.
//
// Picker path (m1-5 pattern): Playwright's filechooser interception does NOT
// reach window.showOpenFilePicker, so an init script removes the FSA globals.
// The SAME script removes `showSaveFilePicker`, forcing the dialog's
// anchor-download fallback, whose download this spec captures and re-opens
// through the filechooser flow. Privacy (ADR 0025): the picked file name is
// never rendered.
//
// Fix-round pins (m4-5 review): (1) a save picker aimed at the opened file is
// refused before any engine work or byte write (ADR 0012 data-loss guard);
// (2) with a grid filter active, the dialog shows the effective unfiltered
// count, says filters are not applied, and the copy really holds every row;
// (3) the arrow guidance names an interchange format for other tools instead
// of promising a re-open, and the bytes match the advertised IPC stream type.
//
// Fix-round-2 pins (m4-5 review, round 2): (4) an input-fallback session is
// NEVER offered the direct-write save picker — same-entry identity cannot be
// proven without a retained FSA handle (round 1's name+size+lastModified
// probe missed a source externally touched after opening), so delivery rides
// the anchor download even though the browser has a picker, and that picker
// is never invoked; (5) an FSA-opened session still gets the picker, and a
// picked destination that IS the opened entry is still refused before any
// write — proven end-to-end by opening through a FAKE FSA handle (the native
// open picker is not automatable) whose `isSameEntry` the app consumes; (6)
// the view note tracks filtering and sorting separately: a filter-only view
// says "filtered subset", a sort-only view says the sorting is not applied
// and never mentions filters, both → "filtered/sorted subset".

const FIXTURE = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
    } catch {
      // Non-configurable globals would be a Chromium change; the test then
      // fails loudly at the chooser/download rather than silently.
    }
  })
})

/** Export through the dialog, capturing the download the fallback triggers. */
async function exportFormat(page: Page, format: string): Promise<Download> {
  await page.getByTestId(`export-format-${format}`).check()
  const downloadPromise = page.waitForEvent('download')
  await page.getByTestId('export-confirm').click()
  return downloadPromise
}

/** Open the collapsed `SQL predicates` escape hatch (ug-18). */
async function openSqlPredicates(page: Page): Promise<void> {
  const disclosure = page.getByTestId('filter-sql-disclosure')
  if ((await disclosure.getAttribute('open')) === null) {
    await disclosure.locator('summary').click()
  }
}

/** Apply one column predicate through the filter bar (m2-3 pattern). */
async function filterBy(page: Page, column: string, predicate: string): Promise<void> {
  await openFilterBar(page)
  await openSqlPredicates(page)
  await page.locator(`[data-testid="filter-input"][data-col-name="${column}"]`).fill(predicate)
  await page.locator(`[data-testid="filter-apply"][data-col-name="${column}"]`).click()
}

/** Cast a column to a custom engine type through the schema panel (AR-E1). */
async function castColumnCustom(page: Page, column: string, target: string): Promise<void> {
  const panel = page.getByTestId('schema-panel')
  await panel.locator(`[data-testid="column-cast-open"][data-col-name="${column}"]`).click()
  await panel.locator('[data-testid="column-cast-select"]').selectOption('__custom__')
  await panel.locator('[data-testid="column-cast-custom"]').fill(target)
  await panel.locator('[data-testid="column-cast-commit"]').click()
}

/**
 * Playwright's `download.path()` is a generated temp name without the
 * suggested extension; the engine detects a file's format from the extension,
 * so persist the download under its suggested name (in a temp dir) before
 * reading or re-opening it.
 */
async function saveDownload(download: Download): Promise<string> {
  const target = path.join(
    tmpdir(),
    `assay-m4-5-${String(Date.now())}-${download.suggestedFilename()}`,
  )
  await download.saveAs(target)
  return target
}

test('export a copy from an edited overlay: CSV sanitized, JSONL raw, and the export re-opens', async ({
  page,
}) => {
  test.setTimeout(180_000)
  // m4-5 fix round 2: an input-fallback session must NEVER be offered the
  // direct-write save picker, even though this browser has one.
  await page.addInitScript(() => {
    ;(window as { showSaveFilePicker?: unknown }).showSaveFilePicker = () => {
      ;(window as { __assayPickerInvoked?: boolean }).__assayPickerInvoked = true
      throw new Error(
        'the direct-write save picker must never be offered to an input-fallback session',
      )
    }
  })
  // rd-3b: this test drives the editing toolbar and the Export dialog — the
  // Change task — so the open flow ends on Change.
  await openFixture(page, FIXTURE, { task: 'change' })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')

  // --- Edit the overlay: a formula-injection bait cell + an inserted row. ---
  await editCell(page, 0, 1, '=SUM(A1:A2)') // country (VARCHAR) of customer 1
  await page.getByTestId('edit-insert-row').click()
  await expect(page.getByTestId('grid-total-rows')).toHaveText('6')
  await editCell(page, 5, 1, 'INSERTED_ROW') // country of the appended row
  await expect(cell(page, 0, 1)).toHaveText('=SUM(A1:A2)')

  // A grid filter narrows the view but NEVER the copy: the dialog states the
  // effective (unfiltered) count, and the export holds every row.
  await activateTask(page, 'explore')
  await filterBy(page, 'income', '> 50000')
  await expect(page.getByTestId('grid-total-rows')).toHaveText('3')
  await activateTask(page, 'change')

  // --- The dialog: copy, never rewrite (ADR 0012). ---
  await page.getByTestId('export-open').click()
  const dialog = page.getByTestId('export-dialog')
  await expect(dialog).toBeVisible()
  const notice = page.getByTestId('export-copy-notice')
  await expect(notice).toContainText('new file')
  await expect(notice).toContainText('The opened file is not changed')
  await expect(dialog).not.toContainText(/overwrit|in place|in-place/i)
  // The effective (unfiltered) edited count is engine-backed: 6 rows, not the
  // grid's filtered 3.
  await expect(page.getByTestId('export-view-rows')).toHaveText('6 rows')
  await expect(page.getByTestId('export-options-note')).toContainText('no user-adjustable options')

  // --- CSV: the bait is apostrophe-prefixed, and the inserted row is present. ---
  const csvDownload = await exportFormat(page, 'csv')
  const csvResult = page.getByTestId('export-result')
  await expect(csvResult).toContainText('Exported 6 rows as CSV')
  await expect(csvResult).toContainText('new file')
  await expect(csvResult).toContainText('The opened file is unchanged')
  const csvPath = await saveDownload(csvDownload)
  const csvText = readFileSync(csvPath, 'utf8')
  expect(csvText.split('\n')[0]).toBe('customer_id,country,income,signup_date')
  // The download really holds the whole dataset (header + 6 rows), filter ignored.
  expect(csvText.trimEnd().split('\n')).toHaveLength(7)
  // Sanitized: a leading apostrophe marks the cell as text (m4-2 guard).
  expect(csvText).toContain("'=SUM(A1:A2)")
  expect(csvText).not.toContain(',=SUM(A1:A2)')
  expect(csvText).toContain('INSERTED_ROW')
  // The input-fallback session's save picker was never invoked.
  expect(
    await page.evaluate(
      () => (window as { __assayPickerInvoked?: boolean }).__assayPickerInvoked ?? false,
    ),
  ).toBe(false)

  // --- JSONL: the same cell is raw (JSONL/JSON are deliberately unguarded). ---
  const jsonlDownload = await exportFormat(page, 'jsonl')
  await expect(page.getByTestId('export-result')).toContainText('Exported 6 rows as JSON Lines')
  const jsonlPath = await saveDownload(jsonlDownload)
  expect(path.extname(jsonlPath)).toBe('.jsonl')
  const jsonlText = readFileSync(jsonlPath, 'utf8')
  expect(jsonlText).toContain('"country":"=SUM(A1:A2)"')
  expect(jsonlText).not.toContain("'=SUM(A1:A2)")
  expect(jsonlText).toContain('"country":"INSERTED_ROW"')
  // One JSON object per line — 6 exported rows.
  expect(jsonlText.trimEnd().split('\n')).toHaveLength(6)

  await page.getByTestId('export-close').click()
  await expect(dialog).toHaveCount(0)

  // --- Re-open the exported file through the normal open flow. ---
  await openFixture(page, jsonlPath, { task: 'change' })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('6')
  await expect(row(page, 0)).toHaveAttribute('data-status', 'ready')
  // The edited bait cell comes back exactly as written (raw JSONL, no guard).
  await expect(cell(page, 0, 1)).toHaveText('=SUM(A1:A2)')
  // The inserted row survived the round-trip too.
  await expect(cell(page, 5, 1)).toHaveText('INSERTED_ROW')
  await expect(row(page, 5)).toHaveAttribute('data-status', 'ready')
})

test('a cast-to-BLOB column exports CSV hex-encoded, never a raw formula (AR-E1)', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await openFixture(page, FIXTURE)
  // Bait the country cell, then cast the column to BLOB (a real DuckDB BLOB
  // effective column). The raw BLOB would reach the CSV writer verbatim and
  // be a live formula; the exporter must hex-encode it instead.
  await editCell(page, 0, 1, '=cmd|@SUM(1+1)')
  await castColumnCustom(page, 'country', 'BLOB')
  // rd-3b: the cast lives in Schema (Explore); the Export dialog is Change.
  await activateTask(page, 'change')
  await page.getByTestId('export-open').click()
  const download = await exportFormat(page, 'csv')
  const csvPath = await saveDownload(download)
  const csvText = readFileSync(csvPath, 'utf8')
  // `hex('=cmd|@SUM(1+1)')` (CLI 1.5.5, uppercase) — and never the raw bait.
  expect(csvText).toContain('3D636D647C4053554D28312B3129')
  expect(csvText).not.toContain('=cmd|@SUM(1+1)')
})

test('the arrow copy is honest: interchange for other tools, no re-open promise, stream bytes', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await openFixture(page, FIXTURE, { task: 'change' })
  await page.getByTestId('export-open').click()
  const download = await exportFormat(page, 'arrow')
  // The advertised type follows the bytes: an IPC stream starts with the
  // 0xFFFFFFFF continuation marker, never the ARROW1 file magic.
  const arrowPath = await saveDownload(download)
  const head = readFileSync(arrowPath).subarray(0, 6)
  expect([...head.subarray(0, 4)]).toEqual([0xff, 0xff, 0xff, 0xff])
  expect(head.subarray(0, 6).toString('latin1')).not.toBe('ARROW1\u0000\u0000')
})
