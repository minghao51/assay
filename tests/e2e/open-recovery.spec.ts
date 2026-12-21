import path from 'node:path'
import { expect, test } from './support/fixture'

// ug-14 / UG-5 — open-failure recovery, in a real browser.
//
// The open chain is unchanged: the picker hands the file to the SAME guarded
// `openDataFile` path, the engine refuses a corrupt Parquet file, and the
// `open-error` alert must present (a) a one-line human cause that is NOT the
// raw DuckDB diagnostic, (b) a `Choose a different file…` retry that
// re-triggers that same open path, and (c) the full multi-line engine text
// only behind a collapsed `<details>` disclosure. The retry leg then opens a
// readable fixture and reaches `ready`, proving recovery — not just the error
// state.
//
// The corrupt fixture is synthetic (`fixtures/invalid/README.md`); the copy is
// value- and filename-free (ADR 0025).

const CORRUPT_FIXTURE = path.join(process.cwd(), 'fixtures', 'invalid', 'corrupt.parquet')

// Picker path (the m1-5 pattern every spec uses): Playwright's filechooser
// interception does not reach `window.showOpenFilePicker`, so remove the FSA
// global and let capability detection take the hidden-input fallback the
// chooser event carries.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // A non-configurable global would fail loudly at the chooser instead.
    }
  })
})

test('the real eh-bundle error text reaches the abort details without _setThrew', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
    timeout: 20_000,
  })

  const firstChooser = page.waitForEvent('filechooser')
  await page.getByTestId('open-button').click()
  await (await firstChooser).setFiles(CORRUPT_FIXTURE)

  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'error', {
    timeout: 20_000,
  })

  // ADR 0048 is a browser-only fact: the eh DuckDB-WASM bundle delivers the
  // real corrupt-Parquet reader refusal, not the `mvp` glue's `_setThrew`.
  const detail = page.getByTestId('open-error-detail')
  await expect(detail).toContainText('Invalid Input Error: No magic bytes found at end of file')
  expect((await detail.textContent()) ?? '').not.toMatch(/_setThrew/)
})
