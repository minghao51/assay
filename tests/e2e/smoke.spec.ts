import { test, expect } from './support/fixture'

// Cold-start smoke test. ug-2/R-03 also pins the first-run contract here:
// the old milestone/roadmap/docs scaffolding is gone from the visible DOM.
test('the static favicon is served', async ({ page }) => {
  const response = await page.request.get('/favicon.svg')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('image/svg+xml')
})

test('cold start example CTA opens the bundled nested fixture through the ready path', async ({
  page,
}) => {
  const fixtureRequests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('nested.jsonl')) fixtureRequests.push(request.url())
  })
  await page.goto('/')

  await expect(page.getByTestId('example-data-button')).toHaveText('Try with example data')
  await expect(page.getByTestId('example-data-helper')).toHaveText(
    'Explore nested fields with a small synthetic example.',
  )
  await page.getByTestId('example-data-button').click()

  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('grid')).toBeVisible()
  await expect(page.getByTestId('grid-total-rows')).toHaveText('12')
  await expect(page.getByTestId('grid-column-count')).toHaveText('10')
  expect(fixtureRequests).toEqual([])
})

test('cold start shows no roadmap/docs scaffolding copy', async ({ page }) => {
  await page.goto('/')

  const visible = await page.locator('main').innerText()
  for (const forbidden of [
    'MVP complete',
    'PT-0',
    'G0',
    'D12',
    'docs/',
    'Documentation lives',
    'Next:',
    'post-MVP',
    'milestone',
    'roadmap',
  ]) {
    expect(visible).not.toContain(forbidden)
  }
})

// R-12 (uxv-4): the idle engine explanation is static copy on the built app's
// idle frame only. The literals are declared here (not imported) so this pin
// fails if the shipped bundle's text drifts from the spec's verbatim strings.
const IDLE_ENGINE_LINE = 'Powered by DuckDB-WASM · local query execution'
const IDLE_ENGINE_NOTE =
  'Dataset contents are processed locally. Edits are staged; export writes a copy.'

test('idle engine explanation is static, idle-only and free of live/benchmark claims', async ({
  page,
}) => {
  await page.goto('/')

  await expect(page.getByTestId('idle-engine-line')).toHaveText(IDLE_ENGINE_LINE)
  await expect(page.getByTestId('idle-engine-note')).toHaveText(IDLE_ENGINE_NOTE)

  // Both live inside the idle block, in the same frame that carries the R-03
  // capability sentence.
  const idleIntro = page.getByTestId('idle-intro')
  await expect(idleIntro.getByTestId('idle-capability')).toBeVisible()
  await expect(idleIntro.getByTestId('idle-engine-line')).toHaveCount(1)
  await expect(idleIntro.getByTestId('idle-engine-note')).toHaveCount(1)

  // Static text: no live region and no forbidden claim kind (live status,
  // benchmark, timing, memory or version) in the idle block's rendered text.
  const idleText = await idleIntro.innerText()
  for (const claim of [
    'connected',
    'online',
    'offline',
    'status',
    'benchmark',
    'latency',
    'throughput',
    'memory',
    'faster',
    'version',
    'v1.',
    'v2.',
  ]) {
    expect(idleText.toLowerCase()).not.toContain(claim)
  }

  // Opening a dataset replaces the idle frame, so neither line survives it.
  await page.getByTestId('example-data-button').click()
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('idle-engine-line')).toHaveCount(0)
  await expect(page.getByTestId('idle-engine-note')).toHaveCount(0)
})
