import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { expandAllSections, openFixture } from './support/fixtures'

// Task m2-6 proof (handoff §6): the profile panel over the real stack —
// trigger → engineClient.profile() (the m2-5 `engine/profile` FIFO op).
//
// Browser-only legs kept here: the real single-FIFO serialization (a profile
// queued behind an in-flight SQL query shows its running state until the slot
// frees) and the re-open property (a profile started on table A never renders
// after the table is re-opened). The statistical values, chart math and
// accessibility names are pinned at the unit level
// (`web:profile/format-stats.test.ts`, `quantile-strip.test.ts`,
// `topk-bars.test.ts`, `ProfilePanel.test.tsx`, `pkg:engine-duckdb/profile-*`).
//
// Picker path (m1-5/m1-6 pattern): an init script removes the FSA global so
// the app takes the hidden-<input type="file"> fallback. Privacy (ADR 0025):
// the panel never renders the picked file's name, and nothing is logged.

const FIXTURES_DIR = path.join(process.cwd(), 'fixtures', 'parquet')
const CUSTOMERS_FIXTURE = path.join(FIXTURES_DIR, 'customers.parquet')
const NESTED_FIXTURE = path.join(FIXTURES_DIR, 'nested.parquet')

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // Non-configurable global would be a Chromium change; the fallback
      // would then be skipped and the test would fail loudly at the chooser.
    }
  })
})

/**
 * Open a second file in the SAME page session (no reload): the re-open leg
 * needs the app to survive a re-open while engine ops are in flight — a
 * reload would reset the worker and prove nothing about the panel.
 */
async function reopenFixture(page: Page, fixturePath: string): Promise<void> {
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('open-button').click()
  const chooser = await chooserPromise
  await chooser.setFiles(fixturePath)
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  // q-15: a re-open remounts the ready frame, so the pane resets to the
  // one-section default; re-expand the tool sections this spec drives.
  await expandAllSections(page)
}

/** Occupy the engine's single FIFO slot with a deliberately slow query. */
async function runSlowProbe(page: Page): Promise<void> {
  await page
    .getByTestId('sql-input')
    .fill('SELECT sum(a.i * b.i) FROM range(20000) AS a(i), range(20000) AS b(i)')
  await page.getByTestId('sql-run').click()
  await expect(page.getByTestId('sql-panel')).toHaveAttribute('data-state', 'running')
}

test('a queued profile shows its running state on the real FIFO and a re-open drops the stale profile', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await openFixture(page, CUSTOMERS_FIXTURE)

  // 1. The profile queues behind the in-flight SQL query on the single FIFO
  // and shows its running state (a polite live region) until the slot frees.
  await runSlowProbe(page)
  await page.getByTestId('profile-run').click()
  const running = page.getByTestId('profile-running')
  await expect(running).toBeVisible()
  await expect(running).toHaveAttribute('role', 'status')

  // The queued profile completes once the engine frees up — result renders.
  await expect(page.getByTestId('profile-section')).toHaveAttribute('data-state', 'done', {
    timeout: 90_000,
  })
  await expect(page.getByTestId('profile-rowcount-value')).toHaveText('5')

  // 2. m2-6 fix-round pin: a profile started on table A never renders after
  // re-opening the table — the panel returns to idle for table B.
  // The completed profile leaves no run trigger, so re-open the same fixture
  // to return the panel to its idle trigger before starting the second profile.
  await reopenFixture(page, CUSTOMERS_FIXTURE)
  const tableIdA = await page.getByTestId('profile-table-id').textContent()
  expect(tableIdA).toBeTruthy()
  await runSlowProbe(page)
  await page.getByTestId('profile-run').click()
  await expect(page.getByTestId('profile-section')).toHaveAttribute('data-state', 'running')

  // Re-open (table B) while A's profile is still in flight.
  await reopenFixture(page, NESTED_FIXTURE)

  // Ordering guarantee: every engine op serializes through the single FIFO
  // (op-channel), and B's `engine/open` queued *behind* A's profile — so by
  // the time B is ready, A's profile has already settled and its guarded
  // delivery decision is final. The fresh panel for B must be back at idle.
  const section = page.getByTestId('profile-section')
  await expect(section).toHaveAttribute('data-state', 'idle')
  expect(await page.getByTestId('profile-table-id').textContent()).not.toEqual(tableIdA)
  await expect(page.getByTestId('profile-run')).toBeVisible() // the idle trigger is back
  await expect(page.getByTestId('profile-rowcount')).toHaveCount(0) // A's result never rendered
  await expect(page.getByTestId('profile-columns')).toHaveCount(0)
})
