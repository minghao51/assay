import { expect, test } from './support/fixture'

/**
 * Telemetry surface e2e (design §6/§8; ADR 0037/0045).
 *
 * The e2e server runs the STOCK build: no collector endpoint is configured at
 * build time, so telemetry is inert (R6). The browser-only fact kept here is
 * the absence of collector-shaped network requests; the opt-out preference
 * round-trip across a real reload; the config copy is pinned by
 * `web:telemetry/config.test.ts` and `prefs.test.ts`.
 */

const COLLECTOR_REQUEST = /collector\.example|\/telemetry\/ingest|\/collect$/i

test('stock build is inert: no collector-shaped request is ever made', async ({ page }) => {
  const telemetryRequests: string[] = []
  page.on('request', (request) => {
    if (COLLECTOR_REQUEST.test(request.url())) telemetryRequests.push(request.url())
  })

  await page.goto('/')
  await expect(page.getByTestId('settings-toggle')).toBeVisible()
  expect(telemetryRequests).toEqual([])
})

test('Settings toggle persists the opt-out across a real reload', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('settings-toggle').click()
  const toggle = page.getByTestId('telemetry-toggle')
  await expect(toggle).toBeVisible()
  await toggle.click()

  await page.reload()
  await page.getByTestId('settings-toggle').click()
  await expect(page.getByTestId('telemetry-toggle')).not.toBeChecked()
})
