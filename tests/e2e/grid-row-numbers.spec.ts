import { expect, test } from './support/fixture'
import { openCustomersFixture } from './support/fixtures'

// ug-11 (UG-12) browser-only nugget: the row-number gutter paints on an
// OPAQUE, striped background (two distinct non-transparent computed colours)
// so it covers the cells that scroll underneath it while keeping the row
// alternation. The 1-based numbering, header order and dock agreement are
// pinned at the component level (`DataGrid.row-number.test.tsx`).

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global is a Chromium change; fail loudly later.
    }
  })
})

test('the row-number gutter paints two distinct opaque backgrounds', async ({ page }) => {
  await openCustomersFixture(page)

  const gutters = page.getByTestId('grid-row-number')
  await expect(gutters).toHaveCount(5)

  const backgrounds = await gutters.evaluateAll((elements) =>
    elements.map((element) => getComputedStyle(element).backgroundColor),
  )
  expect(new Set(backgrounds).size).toBe(2)
  for (const background of backgrounds) expect(background).not.toBe('rgba(0, 0, 0, 0)')
})
