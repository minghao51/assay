import { expect, test } from './support/fixture'
import { openSection } from './support/fixtures'
import { pipelineNode } from './support/pipeline-panel'

/**
 * ADR 0056 — built-in demo scenarios against the built REAL app in Chromium.
 *
 * Every scenario input here is a CSV or YAML fixture read by the statically
 * linked CSV reader / pure pipeline parser — no Parquet/JSONL reader extension
 * is requested, so the spec is deterministic and does not depend on the CDN.
 *
 * The journeys pin the honesty rule: a scenario only opens/prepares; the
 * matching panel's follow-up button loads or stages the bundled asset only
 * when explicitly clicked; Validate / Run row diff / Run pipeline each still
 * need their own click.
 */

const SCENARIO_TITLES = [
  'Explore nested data',
  'Check data against a contract',
  'Compare two versions',
  'Review CSV read options',
  'Try a sample pipeline',
]

test('idle screen lists the five built-in demo scenarios as synthetic demos', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
    timeout: 20_000,
  })

  await expect(page.getByTestId('demo-scenarios-label')).toHaveText(
    'Demo scenarios — bundled synthetic data',
  )
  const list = page.getByRole('list', { name: 'Demo scenarios' })
  await expect(list.getByRole('listitem')).toHaveCount(5)
  await expect(list.getByRole('button')).toHaveText(SCENARIO_TITLES)
  // Existing idle controls remain in place beside the new entry.
  await expect(page.getByTestId('open-button')).toHaveText('Open a data file…')
  await expect(page.getByTestId('example-data-button')).toHaveText('Try with example data')
})

test('validate-repair: open → Check task → load demo contract → Validate → exactly one failing rule', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.goto('/')
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
    timeout: 20_000,
  })

  await page.getByTestId('demo-scenario-validate-repair').click()
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('4')
  await expect(page.getByTestId('grid-column-count')).toHaveText('4')

  // No contract is loaded and nothing has run just from opening the scenario.
  await openSection(page, 'validation', 'check')
  await expect(page.getByTestId('validation-contract-none')).toBeVisible()
  await expect(page.getByTestId('validation-contract-info')).toHaveCount(0)
  await expect(page.getByTestId('validation-run')).toBeDisabled()
  await expect(page.getByTestId('validation-verdict')).toHaveCount(0)

  // The explicit follow-up click loads the bundled contract (still no run).
  const demoContract = page.getByTestId('validation-load-demo-contract')
  await expect(demoContract).toBeVisible()
  await expect(demoContract).toHaveText('Load demo contract')
  await demoContract.click()
  await expect(page.getByTestId('validation-contract-name')).toHaveText('r19-j2-amount-nonnegative')
  await expect(page.getByTestId('validation-contract-info')).toContainText('1 rules')
  await expect(page.getByTestId('validation-load-demo-contract')).toHaveCount(0)
  await expect(page.getByTestId('validation-verdict')).toHaveCount(0)

  // Validate needs its own click; exactly one rule fails (amount >= 0 on row 2).
  await expect(page.getByTestId('validation-run')).toBeEnabled()
  await page.getByTestId('validation-run').click()
  await expect(page.getByTestId('validation-verdict')).toHaveText(
    '1 of 1 rules fail (4 rows checked).',
    { timeout: 20_000 },
  )
  const failingRules = page.locator('[data-testid="validation-rule"][data-failing="true"]')
  await expect(failingRules).toHaveCount(1)
  const rule = page.locator('[data-testid="validation-rule"][data-rule-id="columns[0].min"]')
  await expect(rule).toHaveCount(1)
  await expect(rule).toHaveAttribute('data-failing', 'true')
  await expect(rule.getByTestId('validation-rule-count')).toHaveText('1 of 4 rows (25%)')
  const sample = rule.getByTestId('validation-sample')
  await expect(sample).toHaveCount(1)
  await expect(sample.getByTestId('validation-sample-key')).toHaveText('base #1')
  await expect(sample.getByTestId('validation-sample-value')).toContainText('-5')
})

test('compare-versions: staging the demo B side is an explicit click and no diff runs', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.goto('/')
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
    timeout: 20_000,
  })

  await page.getByTestId('demo-scenario-compare-versions').click()
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')
  await expect(page.getByTestId('grid-column-count')).toHaveText('4')

  await openSection(page, 'compare', 'check')
  await expect(page.getByTestId('diff-comparison-none')).toBeVisible()
  await expect(page.getByTestId('diff-comparison-info')).toHaveCount(0)
  await expect(page.getByTestId('diff-result')).toHaveCount(0)

  const demoComparison = page.getByTestId('diff-load-demo-comparison')
  await expect(demoComparison).toBeVisible()
  await expect(demoComparison).toHaveText('Stage demo comparison')
  await demoComparison.click()
  await expect(page.getByTestId('diff-comparison-info')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('diff-comparison-rows')).toHaveText('5 rows')
  await expect(page.getByTestId('diff-comparison-columns')).toHaveText('4')
  await expect(page.getByTestId('diff-comparison-none')).toHaveCount(0)
  await expect(page.getByTestId('diff-load-demo-comparison')).toHaveCount(0)
  // Staging is not running: the row diff still waits for its own click.
  await expect(page.getByTestId('diff-result')).toHaveCount(0)
})

test('csv-review: the scenario opens the existing non-adopting review without a picker', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
    timeout: 20_000,
  })

  await page.getByTestId('demo-scenario-csv-review').click()
  await expect(page.getByTestId('csv-review')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('csv-review-sample-table')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('csv-review-scope')).toHaveText(
    'This review opens nothing. The file stays a candidate until you choose Open this file.',
  )
  await expect(page.getByTestId('csv-review-sniff-delimiter')).toHaveText(';')
  await expect(page.getByTestId('csv-review-sample-row')).toHaveCount(2)
  // Still idle and not adopted until the explicit Open this file click.
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle')
  await expect(page.getByTestId('csv-review-adopt')).toBeVisible()

  await page.getByTestId('csv-review-stop').click()
  await expect(page.getByTestId('csv-review')).toHaveCount(0)
  await expect(page.getByTestId('csv-review-stopped')).toHaveText(
    'You stopped reviewing. Nothing was opened.',
  )
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle')
})

test('pipeline-demo: load → refused unbound run → explicit bind to open dataset → run completes', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.goto('/')
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
    timeout: 20_000,
  })

  await page.getByTestId('demo-scenario-pipeline-demo').click()
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready', {
    timeout: 20_000,
  })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')
  await expect(page.getByTestId('grid-column-count')).toHaveText('4')

  await openSection(page, 'pipeline', 'prepare')
  await expect(page.getByTestId('pipeline-zero-state')).toBeVisible()
  const demoPipeline = page.getByTestId('pipeline-load-demo')
  await expect(demoPipeline).toBeVisible()
  await expect(demoPipeline).toHaveText('Load demo pipeline')
  await demoPipeline.click()
  await expect(page.getByTestId('pipeline-name')).toHaveText('cli_run', { timeout: 20_000 })
  await expect(page.getByTestId('pipeline-summary')).toContainText('4 nodes')
  await expect(page.getByTestId('pipeline-load-demo')).toHaveCount(0)
  await expect(page.getByTestId('pipeline-source-pending')).toBeVisible()
  await expect(page.getByTestId('pipeline-source-bound')).toHaveCount(0)
  await expect(page.getByTestId('pipeline-run-status')).toHaveText('Not run yet.')
  // A run still needs its own click, and refuses while no source is bound.
  await page.getByTestId('pipeline-run').click()
  await expect(page.getByTestId('pipeline-run-refused')).toBeVisible()

  // Bind the customers source node explicitly to the open customers.csv
  // through the per-node primary control (no OS picker).
  const customersNode = pipelineNode(page, 'customers')
  const bindOpenDataset = customersNode.getByTestId('pipeline-bind-open-dataset')
  await expect(bindOpenDataset).toHaveText('Use the open dataset')
  await bindOpenDataset.click()
  await expect(customersNode.getByTestId('pipeline-source-bound')).toBeVisible()
  await expect(customersNode.getByTestId('pipeline-source-pending')).toHaveCount(0)
  await expect(page.getByTestId('pipeline-summary')).not.toContainText('awaiting')

  // The run control has its own explicit click and completes on the real
  // engine: 5 source rows → 5 renamed → 2 SG → 1 aggregated country row.
  await page.getByTestId('pipeline-run').click()
  await expect(page.getByTestId('pipeline-run-status')).toHaveAttribute('data-state', 'completed', {
    timeout: 60_000,
  })
  await expect(page.getByTestId('pipeline-run-status')).toHaveText(
    'Completed — 4 of 4 nodes materialized.',
  )
  for (const [nodeId, statusText] of [
    ['customers', 'Done · 5 rows'],
    ['renamed', 'Done · 5 rows'],
    ['sg_only', 'Done · 2 rows'],
    ['by_country', 'Done · 1 row'],
  ] as const) {
    await expect(pipelineNode(page, nodeId).getByTestId('pipeline-node-status')).toHaveText(
      statusText,
    )
  }

  // The completed terminal SQL node opens a grid-native preview.
  await pipelineNode(page, 'by_country').getByTestId('pipeline-preview-open').click()
  const preview = page.getByTestId('pipeline-preview')
  await expect(preview.getByTestId('pipeline-preview-meta')).toContainText('by_country', {
    timeout: 20_000,
  })
  await expect(preview.getByTestId('pipeline-preview-sql')).toContainText('GROUP BY')
  const previewGrid = preview.getByTestId('pipeline-preview-grid')
  await expect(previewGrid.getByTestId('grid-header-name')).toHaveText(['country', 'customers'])
  await expect(previewGrid.getByTestId('grid-cell')).toHaveText(['SG', '2'])
})
