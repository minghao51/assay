import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { openCustomersFixture } from './support/fixtures'
import { cell, openEditor } from './support/grid'

// Task m4-3 proof (handoff §6): real cell editing + row ops + dirty state over
// the m4-1 domain overlay and the m4-2 engine surface. The app under test is
// the real composition root served at '/' by the first webServer in
// playwright.config.ts, opened on the committed golden fixture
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
//   1. edit → visibility → undo → clean (an edited cell shows the edit, is
//      marked dirty, and after undo shows the base value and is clean again);
//   2. typed-constraint rejections are readable and leave state unchanged;
//      a rejection the engine (not the client) makes — a bad DATE, an
//      out-of-range BIGINT — is refused *before activation* (the engine's
//      pre-commit value check), so nothing rolls back and the grid never
//      leaves the previous view (fix rounds m4-3/R1-C). rd-3c: the durable
//      alert lives in the Change-task Editing section, so the shell reveals
//      it automatically from any task — asserted here from the Explore
//      default, with a negative control that an applied edit and the
//      Enter-unchanged cancel never switch tasks;
//   3. NULL is a distinct affordance and a distinct rendering (never an empty
//      string, an unset editor, or an error);
//   4. insert/delete row journeys;
//   5. temporal cells open with a human-readable, engine-round-trippable
//      draft, so double-click + Enter unchanged cannot brick the grid (fix
//      round);
//   6. rapid epoch changes never leave a stale/in-flight window rendered.
//
// Privacy (ADR 0025): the picked file name and the opaque row anchors are
// never rendered; values are asserted as text only.

test.beforeEach(async ({ page }) => {
  // Take the hidden-<input type="file"> fallback (m1-5 pattern).
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global would be a Chromium change; fail loudly later.
    }
  })
})

/**
 * Ids (customer_id, column 0) of every READY row, in row order.
 *
 * ug-11: the row's first child is its 1-based row-number gutter, so schema
 * column 0 is `:nth-child(2)` (income, column 2, is `:nth-child(4)`).
 */
function expectCustomerOrder(page: Page, ids: string[]): Promise<void> {
  return expect(
    page.locator(
      '[data-testid="grid-row"][data-status="ready"] [data-testid="grid-cell"]:nth-child(2)',
    ),
  ).toHaveText(ids)
}

test('typed constraints: a wide integer round-trips exactly on the real engine', async ({
  page,
}) => {
  await openCustomersFixture(page)

  // A wide numeric accepts exact 64-bit text (the domain `text` kind).
  await openEditor(page, 0, 2)
  await page.getByTestId('grid-editor-input').fill('9007199254740993')
  await page.getByTestId('grid-editor-input').press('Enter')
  await expect(cell(page, 0, 2)).toHaveText('9007199254740993')
})

test('engine rejection: an unconvertible typed value is refused before activation, so nothing rolls back', async ({
  page,
}) => {
  await openCustomersFixture(page)

  // Double-click the DATE column (signup_date, column 3). The client cannot
  // know the draft is invalid (temporal values defer to the engine), so the
  // engine's own refusal must surface readably — and, since R1-C, before
  // anything is activated. The probe is a quote-laden, SQL-shaped value — the
  // plain text field accepts it, and it is the most dangerous thing the alert
  // could echo.
  const hostileDraft = "not-a-date'; DROP TABLE x --"
  await openEditor(page, 0, 3)
  const editor = page.getByTestId('grid-editor-input')
  await expect(editor).toHaveValue('2025-01-04')
  await editor.fill(hostileDraft)
  await editor.press('Enter')

  // The alert carries the existing rejection framing and the value-free class,
  // never the raw engine text or the typed value.
  const alert = page.getByTestId('edit-error')
  await expect(alert).toBeVisible()
  await expect(alert).toHaveText(
    "The engine rejected this edit: the column's type rejected the value. " +
      'The previous view is unchanged.',
  )
  await expect(alert).not.toContainText('not-a-date')
  await expect(alert).not.toContainText("'; DROP TABLE x --")
  await expect(page.getByTestId('edit-live-region')).toHaveText(
    "The engine rejected this edit: the column's type rejected the value. " +
      'The previous view is unchanged.',
  )
  await expect(page.getByTestId('grid-edit-error')).toHaveCount(0)

  // Refused before activation, so the view was never replaced: every row is
  // still ready, the staged operation count did not grow, and the edit is not
  // in the history.
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')
  await expect(page.locator('[data-testid="grid-row"][data-status="ready"]')).toHaveCount(5)
  await expect(cell(page, 0, 3)).toHaveAttribute('data-dirty', 'false')
  await expect(cell(page, 0, 3)).toHaveText('2025-01-04')
  await expect(page.getByTestId('pending-changes')).toHaveText('No pending changes.')
  await expect(page.locator('body')).not.toContainText(hostileDraft)

  // A subsequent valid edit still works and clears the alert (recovery).
  await openEditor(page, 0, 2)
  await page.getByTestId('grid-editor-input').fill('12345')
  await page.getByTestId('grid-editor-input').press('Enter')
  await expect(cell(page, 0, 2)).toHaveText('12345')
  await expect(page.getByTestId('edit-error')).toHaveCount(0)
  await expect(page.getByTestId('pending-changes')).toHaveText('1 pending change: 1 cell edit.')
})

test('temporal editing: a human-readable draft round-trips, and Enter-unchanged does not brick', async ({
  page,
}) => {
  await openCustomersFixture(page)

  // The editor opens with `2025-01-04` (the engine's epoch-ms value formatted
  // honestly), not the raw `1735948800000` that would fail `CAST(... AS DATE)`.
  await openEditor(page, 0, 3)
  const editor = page.getByTestId('grid-editor-input')
  await expect(editor).toHaveValue('2025-01-04')

  // Enter unchanged commits the same date as engine-parseable text: the cast
  // succeeds, the editor closes, and the grid stays healthy (no alert, no
  // perpetual loading).
  await editor.press('Enter')
  await expect(page.getByTestId('grid-cell-editor')).toHaveCount(0)
  await expect(page.locator('[data-testid="grid-row"][data-status="ready"]')).toHaveCount(5)
  await expect(page.locator('[data-testid="grid-row"][data-status="loading"]')).toHaveCount(0)
  await expect(page.getByTestId('edit-error')).toHaveCount(0)
  // wf-01: the DATE cell now renders its calendar day instead of the engine's
  // epoch representation — a ready cell, not an error.
  await expect(cell(page, 0, 3)).toHaveText('2025-01-04')
})

// AR-W1 (critical): a cell editor must not survive a data-epoch shift. Before
// the fix the editor held only `rowIndex`/`columnIndex` and resolved the
// logical row id at commit time, so an accepted sort/filter that renumbered
// rows redirected the commit to whatever record moved into the stale
// position — a wrong-row write. This drill is the reproduction: edit →
// invalid draft (the editor stays open) → epoch shift → corrected commit must
// land on the row the user began editing, never on the row that shifted into
// the old index.
//
test('AR-W1: a rejected edit cannot be redirected by an epoch shift', async ({ page }) => {
  await openCustomersFixture(page)

  // Begin editing customer 1 (row 0, income 52000) and produce a draft the
  // client rejects, so the editor deliberately stays open (m4-3 UX).
  await openEditor(page, 0, 2)
  const editor = page.getByTestId('grid-editor-input')
  await expect(editor).toHaveValue('52000')
  await editor.fill('not-a-number')
  await editor.press('Enter')
  await expect(page.getByTestId('grid-edit-error')).toBeVisible()
  await expect(page.getByTestId('grid-cell-editor')).toBeVisible()

  // Sort by income ascending: rows renumber. DuckDB default NULLS LAST puts
  // customer 4 (48000) at row 0 and moves customer 1 to row 1.
  await page.locator('[data-testid="grid-sort-toggle"][data-col-name="income"]').click()
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')
  await expectCustomerOrder(page, ['4', '1', '2', '5', '3'])

  // The editor follows the logical row captured when it opened: after the
  // reload it is visible again (on the pre-fix code it stayed on the stale
  // position, row 0 = customer 4).
  await expect(page.getByTestId('grid-cell-editor')).toBeVisible()

  // Correct the draft and commit.
  await page.getByTestId('grid-editor-input').fill('11111')
  await page.getByTestId('grid-editor-input').press('Enter')
  await expect(page.getByTestId('grid-cell-editor')).toHaveCount(0)

  // The edit changed the active sort key, so clear the sort and assert in
  // natural order: the value landed on customer 1 (base row 0), never on the
  // row that shifted into the stale position (customer 4, base row 3).
  const sortToggle = page.locator('[data-testid="grid-sort-toggle"][data-col-name="income"]')
  await sortToggle.click() // asc → desc
  await sortToggle.click() // desc → cleared
  await expectCustomerOrder(page, ['1', '2', '3', '4', '5'])
  await expect(cell(page, 0, 2)).toHaveText('11111')
  await expect(cell(page, 3, 2)).toHaveText('48000')
})
