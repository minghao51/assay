import { expect, test } from './support/fixture'
import { openNestedFixture } from './support/fixtures'
import { row } from './support/grid'

// Freshness policy under test (pinned in apps/web/src/record/record-state.ts):
// an epoch shift (accepted sort/filter — the grid's row identity is positional
// in v1) CLOSES the inspector; it never re-resolves the position and never
// renders a stale snapshot as if current.
//
// This is the only App-level owner of that wiring; the full-record tree,
// NULL/empty distinctions, expand-all, keyboard close and loading-row click
// are pinned at the component/unit level (`record-tree.test.ts`,
// `RecordInspector.test.tsx`, `record-state.test.ts`).

test.beforeEach(async ({ page }) => {
  // Inject "no FSA picker" capabilities so the app takes its hidden-input
  // fallback; the filechooser event then carries the file (m1-5 precedent).
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global would be a Chromium change; the fallback
      // would then be skipped and the test would fail loudly at the chooser.
    }
  })
})

test('freshness policy: an epoch shift closes the inspector', async ({ page }) => {
  await openNestedFixture(page)
  const target = row(page, 0)
  await expect(target).toHaveAttribute('data-status', 'ready')
  await target.click()
  await expect(page.getByTestId('record-inspector')).toBeVisible()

  // An accepted sort starts a fresh data epoch (setSort → refresh()). Row
  // identity is positional in v1, so the open dock must close.
  await page.locator('[data-testid="grid-sort-toggle"][data-col-name="id"]').click()
  await expect(page.getByTestId('record-inspector')).toHaveCount(0)
})
