import { expect, test } from './support/fixture'
import { openNestedFixture } from './support/fixtures'

// Task m3-2 (handoff §6): nested cell previews in the grid. Opens the
// committed `fixtures/jsonl/nested.jsonl` golden fixture through the app's real
// fixture-loading path and pins the browser-only overflow policy: the grid's
// ellipsis pattern is a CSS concern and cells carry no `title` tooltips.
//
// The exact preview strings are pinned at the unit level
// (`nested-preview.test.ts`); the real-engine arrival is proven by
// `nested-journey.spec.ts`.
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

test('overflow stays a CSS concern; cells carry no title tooltips (m3-2 policy)', async ({
  page,
}) => {
  await openNestedFixture(page)
  const deepCell = page.locator('[data-testid="grid-row"][data-row-index="0"] .grid-cell').nth(4)
  // The grid's ellipsis pattern clips visually; the text node itself is the
  // bounded preview (≤ 120 chars — property-tested), never the full value.
  await expect(deepCell).toHaveCSS('text-overflow', 'ellipsis')
  await expect(deepCell).toHaveCSS('overflow', 'hidden')
  // Title policy: no `title` attribute anywhere on data cells — a title
  // mirroring cell text would duplicate previews into DOM attributes (and
  // pre-m3-2 risked multi-KB tooltips over raw JSON).
  const titles = await page
    .locator('[data-testid="grid-row"] [data-testid="grid-cell"]')
    .evaluateAll((cells) => cells.filter((cell) => cell.hasAttribute('title')).length)
  expect(titles).toBe(0)
})
