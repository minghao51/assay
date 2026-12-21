import { expect, test } from './support/fixture'
import type { RunAllReport } from './support/conformance'

// Task T3 (handoff §6): the data-source behavior suite lives in @assay/testing
// (docs/engineering/03-repository-structure.md §4) and is parameterized over a
// DataSourceBehaviorSubject. This spec runs every scenario against the REAL
// BrowserFileSource in Chromium through the data-sources harness
// (packages/data-sources/harness): genuine OPFS-staged FileSystemFileHandles
// (ADR 0017 disposable-cache framing) and the real browser capability globals.
//
// The scenario logic itself is not duplicated here — the suite owns it and is
// additionally proven under Node vitest: against a compliant/non-compliant
// fake (packages/testing/src/data-source-behavior.test.ts) and against the
// real BrowserFileSource with in-memory handles
// (packages/data-sources/src/behavior-subject.test.ts).
//
// Harness served from packages/data-sources by the third webServer in
// playwright.config.ts; port env-overridable for parallel worktree batches
// (default 4180 — this task runs on the DEFAULT ports, no overrides).
const HARNESS_URL = `http://localhost:${process.env['ASSAY_E2E_PORT_DS'] ?? 4180}/`

const SCENARIOS = [
  'identity-idempotency',
  'one-shot-file',
  'metadata-contract',
  'cancel-semantics',
  'capability-matrix',
  'fallback-order',
  'acquisition-retry',
] as const

test('data-source behavior run-all: the whole suite passes in one page against BrowserFileSource', async ({
  page,
}) => {
  await page.goto(HARNESS_URL)
  await page.getByRole('button', { name: 'Behavior: run all scenarios' }).click()
  const element = page.getByTestId('behavior-run-all')
  await expect(element).not.toHaveText('not run', { timeout: 30_000 })
  const report = JSON.parse((await element.textContent())!) as RunAllReport

  expect(report.subject).toBe('browser-file-source')
  expect(report.results.map((result) => result.name)).toEqual([...SCENARIOS])
  for (const result of report.results) {
    expect(result.passed, `scenario ${result.name}: ${result.detail}`).toBe(true)
  }
  expect(report.allPassed).toBe(true)
})
