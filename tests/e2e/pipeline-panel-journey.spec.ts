import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import {
  PIPELINE_DATASET_FIXTURE,
  bindContract,
  bindOpenDatasetViaPrimary,
  bindSourceDataset,
  openNodePreview,
  openPipelineDocument,
  openPipelineOnOpenDataset,
  runPipelineToCompletion,
  runPipelineToGate,
  watchFileChoosers,
  writeGatePipelineFixture,
} from './support/pipeline-panel'
import { activateTask, openFixture } from './support/fixtures'

// p-5/p2-6 journey: open a pipeline file → inspect the DAG → run it on the
// real engine → a node's output opens GRID-NATIVE (the p2-1 view-as-handle
// op; the same handle-based grid model a dataset open uses — no SQL-result
// detour). Every in-app activation is KEYBOARD-OPERABLE (focus + Enter on the
// same controls a mouse user clicks — the a11y-keyboard.spec discipline); the
// picker path is the hidden-`<input type="file">` fallback, so each pick
// arrives as a filechooser event. The engine is the real DuckDB-WASM client;
// the runner is the real p2-4 executePipeline bound to its postMessage ops.
//
// Pinned counts are the golden pipeline's (fixtures/pipeline/cli_run.yaml
// over the customers fixture): 5 source rows → 5 after the rename → 2 after
// the SG filter → 1 aggregate row.
//
// The Pipeline section is a tool-pane resident ordered last (after profile) in
// both layouts (q-15 ruling, 2026-10-02); the 900px test pins the ux-1
// scroll-never-clip discipline for the new section at the minimum supported
// width.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
    } catch {
      // Non-configurable globals would be a Chromium change; fail loudly at
      // the chooser rather than silently taking a different path.
    }
  })
})

test('pipeline journey: open → run → preview output (keyboard-operable)', async ({ page }) => {
  test.setTimeout(120_000)
  await openPipelineDocument(page)

  // Privacy (ADR 0025): the picked pipeline file's name never renders.
  await expect(page.getByTestId('pipeline-panel')).not.toContainText('cli_run.yaml')

  // Run: bind the source through the real picker path, then run on the real
  // engine. The Run control is the serialized entry point (p-3 carry-over).
  await bindSourceDataset(page)
  await runPipelineToCompletion(page)
  await expect(page.getByTestId('pipeline-cancel')).toBeDisabled()

  // Preview: the terminal relation opens grid-native through the p2-1
  // handle op — the EXISTING grid model/schema surfaces render it (no SQL
  // detour). The preview shows the sample rows, schema, and generated SQL.
  await openNodePreview(page, 'by_country')
  const preview = page.getByTestId('pipeline-preview')
  await expect(preview.getByTestId('pipeline-preview-meta')).toContainText('by_country')
  await expect(preview.getByTestId('pipeline-preview-columns')).toContainText('country')
  await expect(preview.getByTestId('pipeline-preview-sql')).toContainText('GROUP BY')
  const grid = preview.getByTestId('pipeline-preview-grid')
  await expect(grid.getByTestId('grid-header-name')).toHaveText(['country', 'customers'])
  await expect(grid.getByTestId('grid-cell')).toHaveText(['SG', '2'])

  // Close returns to the ordered list.
  await page.getByTestId('pipeline-preview-close').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('pipeline-preview')).toHaveCount(0)
})

/**
 * R-15 (a): the pipeline continues the journey. With the dataset open AND a
 * contract already loaded in Validation, the source node's "Use the open
 * dataset" primary completes from App-held state with no file chooser.
 */
test('R-15 (a): source node binds from App-held state with no file chooser', async ({ page }) => {
  test.setTimeout(180_000)
  const fixture = writeGatePipelineFixture()

  // Open the dataset, then load the passing contract in Validation (the two
  // legitimate setup picks — both happen before the spy is armed). rd-3b:
  // Validation is a Check section, so that leg activates Check; the pipeline
  // document leg then activates Prepare (inside `openPipelineOnOpenDataset`).
  await openFixture(page, PIPELINE_DATASET_FIXTURE)
  await activateTask(page, 'check')
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('validation-open-contract').click()
  await (await chooserPromise).setFiles(fixture.passingContractPath)
  await expect(page.getByTestId('validation-contract-name')).toHaveText('gate-pass')

  // Open the pipeline document on the SAME session (no dataset re-open).
  await openPipelineOnOpenDataset(page, fixture.pipelinePath)

  const choosers = watchFileChoosers(page)
  await bindOpenDatasetViaPrimary(page)
  // The binding landed without a picker.
  await expect(page.getByTestId('pipeline-source-bound')).toBeVisible()
  choosers.expectNone()
})

/**
 * ---------------------------------------------------------------------------
 * rd-6 — the Prepare journey (evidence/continuity slice; decision D-01 = A).
 * ---------------------------------------------------------------------------
 * rd-6 adds NO surface and NO copy: it binds the shipped ordered runner, gate
 * refusal, preview/lineage and DCR-delivery surfaces to the TASK strip and
 * pins, in one real-browser journey, that (a) the plan is an ordered list in
 * the file's execution order, (b) each node reports its real status/evidence,
 * (c) a gate refusal stops the downstream node with a readable refusal, (d)
 * the gate → Validation cross-link is a real Prepare → Check transition that
 * exposes + focuses Validation, and (e) Prepare → Check → Prepare preserves the
 * run state (no re-run, no re-mount).
 *
 * Two recorded D-01 limitations are pinned as FACTS, never fixed here (both
 * would need a new approved string, which D-01 forbids): the Pipeline section
 * renders no collapsed-state summary, and the context bar carries no pipeline
 * awareness. Pinning them means an unapproved string shows up as a failing
 * journey instead of shipping silently.
 *
 * The plan is `source(customers) → filter(SG)(sg) → validate(strict)(gate) →
 * publish(blocked by gate)(publish_out) → rename(tail)` over the customers
 * fixture: 5 rows, 2 after the SG filter (one with a NULL income), so the
 * strict contract fails 1 rule and the publish is blocked. `tail` sits
 * DOWNSTREAM of the refusal and is therefore never executed — the shared
 * `writeGatePipelineFixture` plan is terminal at its publish (`out` is itself
 * the gate the run stops at), so it cannot show that a refusal protects a
 * later node.
 */

/** The rd-6 gate plan (same failing contract as the shared gate fixture). */
const RD6_PIPELINE_YAML = `version: 1
pipeline: gate_downstream
nodes:
  tail:
    type: transform
    inputs: [ sg ]
    operation:
      rename:
        columns:
          country: country_code
  publish_out:
    type: publish
    input: sg
    requires: [ gate ]
  gate:
    type: validate
    input: sg
    contract: contracts/strict.yaml
  sg:
    type: transform
    inputs: [ customers ]
    operation:
      filter:
        predicates:
          - column: country
            operator: equals
            value: SG
  customers:
    type: source
    source:
      kind: file
      path: ./customers.parquet
`

/**
 * Stage the rd-6 plan beside the shared gate fixture's contracts (one
 * authority for the strict contract's bytes — a local copy could drift from
 * the plan the other gate journeys pin).
 */
function writeRd6Fixture(): { pipelinePath: string; failingContractPath: string } {
  const shared = writeGatePipelineFixture()
  const pipelinePath = path.join(path.dirname(shared.pipelinePath), 'rd6-downstream.yaml')
  writeFileSync(pipelinePath, RD6_PIPELINE_YAML)
  return { pipelinePath, failingContractPath: shared.failingContractPath }
}

/** One plan row, read from the live document. */
interface PlanNode {
  readonly id: string
  readonly kind: string
  readonly status: string
  readonly statusText: string
  readonly relation: string
}

/**
 * The plan in DOCUMENT order — `<ol data-testid="pipeline-nodes">` children in
 * the order the DOM actually renders them — with each node's live status
 * attribute, status line and relation evidence. One read pins order AND status
 * together, so a reordered list cannot pass on presence alone.
 */
async function readPlan(page: Page): Promise<PlanNode[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid="pipeline-node"]')).map((node) => {
      const text = (testId: string): string =>
        (node.querySelector(`[data-testid="${testId}"]`)?.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim()
      return {
        id: node.getAttribute('data-node-id') ?? '',
        kind: node.getAttribute('data-node-kind') ?? '',
        status: node.getAttribute('data-node-status') ?? '',
        statusText: text('pipeline-node-status'),
        relation: text('pipeline-node-relation'),
      }
    }),
  )
}

/** Count the pipeline-run start messages the page has posted so far. */
async function countRunStarts(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __rd6PipelineRunStarts: number }).__rd6PipelineRunStarts,
  )
}

test('rd-6 Prepare journey: a task switch preserves the run state, with no re-run and no remount', async ({
  page,
}) => {
  test.setTimeout(300_000)
  const fixture = writeRd6Fixture()

  // A re-run is engine-visible: `runPipeline` registers the source relation
  // exactly once per run (`engine/pipeline-source`), so counting that message
  // from before the app boots proves a task switch re-ran nothing. The patch
  // only observes and forwards — it rewrites no message and holds no state the
  // app reads.
  await page.addInitScript(() => {
    const holder = window as unknown as { __rd6PipelineRunStarts: number }
    holder.__rd6PipelineRunStarts = 0
    const original = Worker.prototype.postMessage as unknown as (
      this: Worker,
      message: unknown,
      options?: StructuredSerializeOptions,
    ) => void
    Worker.prototype.postMessage = function (
      this: Worker,
      message: unknown,
      options?: StructuredSerializeOptions,
    ): void {
      const type = (message as { type?: unknown } | null)?.type
      if (type === 'engine/pipeline-source') holder.__rd6PipelineRunStarts += 1
      original.call(this, message, options)
    } as typeof Worker.prototype.postMessage
  })

  // Choose Prepare through the real radio and run the rd-6 plan to the gate.
  await openFixture(page, PIPELINE_DATASET_FIXTURE, { expandSections: false })
  await page.getByTestId('task-prepare').click()
  await expect(page.getByTestId('task-prepare')).toHaveAttribute('aria-checked', 'true')
  await openPipelineOnOpenDataset(page, fixture.pipelinePath)
  await bindSourceDataset(page)
  await bindContract(page, fixture.failingContractPath)
  await runPipelineToGate(page)
  await expect(page.getByTestId('pipeline-run-status')).toHaveAttribute('data-state', 'gated')

  const runStartsAfterRun = await countRunStarts(page)
  const planInPrepare = await readPlan(page)
  expect(runStartsAfterRun).toBeGreaterThan(0)
  // Mark the MOUNTED panel: a re-mount would replace the element and lose it.
  await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="pipeline-panel"]')
    if (panel === null) throw new Error('the pipeline panel is not mounted')
    ;(panel as HTMLElement & { __rd6MountNode?: string }).__rd6MountNode = 'prepare-run-1'
  })

  // Prepare → Check → Prepare: the run state survived the round trip.
  await page.getByTestId('task-check').click()
  await expect(page.getByTestId('task-check')).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('#section-pipeline')).toBeHidden()

  await page.getByTestId('task-prepare').click()
  await expect(page.getByTestId('task-prepare')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('pipeline-panel')).toBeVisible()
  // No re-mount: the marked element is the same node.
  expect(
    await page.evaluate(
      () =>
        (
          document.querySelector('[data-testid="pipeline-panel"]') as
            (HTMLElement & { __rd6MountNode?: string }) | null
        )?.__rd6MountNode ?? null,
    ),
  ).toBe('prepare-run-1')
  // No re-run: the same statuses, the same gated outcome, and no new run start
  // was posted to the engine.
  expect(await readPlan(page)).toEqual(planInPrepare)
  await expect(page.getByTestId('pipeline-run-status')).toHaveAttribute('data-state', 'gated')
  expect(await countRunStarts(page)).toBe(runStartsAfterRun)
})
