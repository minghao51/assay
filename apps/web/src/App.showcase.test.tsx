// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineCsvPreviewResult, EngineTableHandle } from '@assay/engine-duckdb'
import { App } from './App'
import type { ArrowTableLike } from './grid/provider'
import { SCENARIO_IDS } from './showcase/scenarios'

/**
 * ADR 0056 — built-in demo scenarios at the REAL App composition root, with
 * only the picker/engine boundaries faked (the `App.open-status`/`App.csv-review`
 * posture). What is pinned:
 *
 * 1. the idle screen lists all five scenarios as labelled synthetic demos and
 *    keeps the existing open/example controls untouched;
 * 2. each scenario opens its bundled dataset through the ordinary guarded open
 *    path (picker bypassed, no engine call beyond the open), reaching ready
 *    with the expected rows/columns;
 * 3. no scenario auto-loads a contract, auto-stages a comparison or
 *    auto-loads a pipeline — only the matching panel's demo button does, and
 *    only while that scenario's context is active and the panel is in its
 *    zero state; Validate/Run still need their own click;
 * 4. the CSV-review scenario opens the existing non-adopting review dialog
 *    with the synthetic semicolon fixture (no picker, no auto-adopt);
 * 5. opening a non-scenario dataset (replacement) clears the demo buttons.
 */

function fakeBatch(): ArrowTableLike {
  const columns = [{ get: () => 1 }, { get: () => 'x' }, { get: () => 2 }, { get: () => 'y' }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

type SampleBatch = NonNullable<EngineCsvPreviewResult['sample']>['batch']

const SCHEMA_BY_FILE: Readonly<
  Record<
    string,
    { readonly schema: readonly { name: string; type: string }[]; readonly rows: number }
  >
> = {
  'nested.jsonl': {
    schema: [
      { name: 'id', type: 'BIGINT' },
      { name: 'kind', type: 'VARCHAR' },
      { name: 'label', type: 'VARCHAR' },
    ],
    rows: 12,
  },
  'r19-j2-dataset.csv': {
    schema: [
      { name: 'order_id', type: 'BIGINT' },
      { name: 'customer_id', type: 'BIGINT' },
      { name: 'amount', type: 'DECIMAL(10,2)' },
      { name: 'status', type: 'VARCHAR' },
    ],
    rows: 4,
  },
  'customers.csv': {
    schema: [
      { name: 'customer_id', type: 'BIGINT' },
      { name: 'country', type: 'VARCHAR' },
      { name: 'income', type: 'BIGINT' },
      { name: 'signup_date', type: 'DATE' },
    ],
    rows: 5,
  },
  'replacement.csv': {
    schema: [
      { name: 'id', type: 'BIGINT' },
      { name: 'note', type: 'VARCHAR' },
    ],
    rows: 1,
  },
}

const DEFAULT_TABLE = {
  schema: [
    { name: 'id', type: 'BIGINT' },
    { name: 'value', type: 'VARCHAR' },
  ],
  rows: 1,
} as const

const h = vi.hoisted(() => ({
  rows: [{ index: 0, key: '0', start: 0, size: 28 }],
  nextTableId: 1,
  tables: {} as Record<string, { schema: readonly { name: string; type: string }[]; rows: number }>,
  openCalls: [] as Array<{
    name: string
    getFile: () => Promise<File>
    argumentCount: number
  }>,
  pickerCalls: 0,
  pickName: 'replacement.csv',
  pickDeferred: false,
  pendingPickers: [] as Array<{
    resolve: (value: { source: { getFile: () => Promise<File> } }) => void
    reject: (reason?: unknown) => void
  }>,
  openDeferred: false,
  pendingOpens: [] as Array<{
    resolve: (value: { kind: 'table'; id: string }) => void
    reject: (reason?: unknown) => void
  }>,
  validateCalls: 0,
  stageComparisonCalls: 0,
  profileCalls: 0,
  profileComparisonCalls: 0,
  diffCalls: 0,
  runPipelineCalls: 0,
  previewCalls: 0,
}))

const PROFILE_COLUMNS = [
  {
    name: 'customer_id',
    type: 'BIGINT',
    kind: 'numeric' as const,
    nullCount: 0,
    distinctCount: 5,
    numeric: {
      min: 1,
      max: 6,
      mean: 3.5,
      stddev: 1.5,
      quantiles: { p50: 3, p90: 5, p95: 6, p99: 6 },
    },
  },
  {
    name: 'country',
    type: 'VARCHAR',
    kind: 'categorical' as const,
    nullCount: 0,
    distinctCount: 3,
    categorical: { topK: [{ value: 'SG', count: 2 }] },
  },
  {
    name: 'income',
    type: 'BIGINT',
    kind: 'numeric' as const,
    nullCount: 1,
    distinctCount: 4,
    numeric: {
      min: 39000,
      max: 75000,
      mean: 55000,
      stddev: 12000,
      quantiles: { p50: 52000, p90: 75000, p95: 75000, p99: 75000 },
    },
  },
  {
    name: 'signup_date',
    type: 'DATE',
    kind: 'categorical' as const,
    nullCount: 0,
    distinctCount: 5,
    categorical: { topK: [{ value: '2025-01-04', count: 1 }] },
  },
]

function previewResult(): EngineCsvPreviewResult {
  const columns = [
    [1, 2],
    ['anna', 'braedon'],
    [10, 22],
  ]
  const batch: ArrowTableLike = {
    numRows: 2,
    numCols: columns.length,
    getChildAt: (index: number) => {
      const values = columns[index]
      if (values === undefined) return null
      return { get: (rowIndex: number) => values[rowIndex] }
    },
  }
  return {
    previewId: 'p1',
    sniff: {
      delimiter: ';',
      quote: '"',
      escape: '',
      newLineDelimiter: '\n',
      comment: '',
      skipRows: 0,
      hasHeader: true,
      columns: [
        { name: 'id', type: 'BIGINT' },
        { name: 'name', type: 'VARCHAR' },
        { name: 'score', type: 'DOUBLE' },
      ],
      dateFormat: null,
      timestampFormat: null,
      prompt: "read_csv('preview_p1', delim = ';')",
    },
    effectiveOptions: {},
    sample: {
      batch: batch as unknown as SampleBatch,
      hasMore: false,
      rowCap: 50,
    },
  }
}

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({
    getVirtualItems: () => h.rows,
    getTotalSize: () => h.rows.length * 28,
    scrollToIndex: vi.fn(),
  }),
}))

vi.mock('@assay/data-sources/browser', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@assay/data-sources/browser')>()
  return {
    ...actual,
    pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } }> => {
      h.pickerCalls += 1
      const name = h.pickName
      if (h.pickDeferred) {
        return await new Promise((resolve, reject) => {
          h.pendingPickers.push({
            resolve: () =>
              resolve({
                source: { getFile: async () => new File(['id,note\n1,one\n'], name) },
              }),
            reject,
          })
        })
      }
      const file = new File(['id,note\n1,one\n'], name)
      return { source: { getFile: async () => file } }
    },
  }
})

vi.mock('./lib/engine', () => ({
  engineClient: {
    open: async (source: { name: string; getFile: () => Promise<File> }, options?: unknown) => {
      h.openCalls.push({
        name: source.name,
        getFile: source.getFile,
        argumentCount: options === undefined ? 1 : 2,
      })
      const id = `t${String(h.nextTableId)}`
      h.nextTableId += 1
      const handle: EngineTableHandle = { kind: 'table', id }
      h.tables[id] = SCHEMA_BY_FILE[source.name] ?? DEFAULT_TABLE
      if (h.openDeferred) {
        return await new Promise<EngineTableHandle>((resolve, reject) => {
          h.pendingOpens.push({ resolve: () => resolve(handle), reject })
        })
      }
      return handle
    },
    schema: async (handle: EngineTableHandle) =>
      h.tables[handle.id]?.schema ?? DEFAULT_TABLE.schema,
    rowCount: async (handle: EngineTableHandle) => h.tables[handle.id]?.rows ?? DEFAULT_TABLE.rows,
    fetchRange: async () => ({ batch: fakeBatch(), hasMore: false }),
    validate: async (
      _handle: EngineTableHandle,
      plan: { rules: readonly { ruleId: string; outcome: string }[] },
    ) => {
      h.validateCalls += 1
      return {
        valid: true,
        rowCount: 4,
        rules: plan.rules.map((rule) => ({
          ruleId: rule.ruleId,
          outcome: rule.outcome,
          failCount: 0,
          failPercent: 0,
          sampleFailures: [],
        })),
      }
    },
    stageComparison: async (source: { name: string; getFile: () => Promise<File> }) => {
      h.stageComparisonCalls += 1
      await source.getFile()
      return {
        kind: 'comparison' as const,
        id: 'c1',
        schema: SCHEMA_BY_FILE['customers.csv']?.schema ?? DEFAULT_TABLE.schema,
      }
    },
    profile: async () => {
      h.profileCalls += 1
      return { rowCount: 5, columns: PROFILE_COLUMNS }
    },
    profileComparison: async () => {
      h.profileComparisonCalls += 1
      return { rowCount: 5, columns: PROFILE_COLUMNS }
    },
    diff: async () => {
      h.diffCalls += 1
      throw new Error('diff must need its own click')
    },
    runPipeline: async () => {
      h.runPipelineCalls += 1
      throw new Error('pipeline run must need its own click')
    },
    csvPreview: async (): Promise<EngineCsvPreviewResult> => {
      h.previewCalls += 1
      return previewResult()
    },
  },
}))

beforeEach(() => {
  h.rows = [{ index: 0, key: '0', start: 0, size: 28 }]
  h.nextTableId = 1
  h.tables = {}
  h.openCalls = []
  h.pickerCalls = 0
  h.pickName = 'replacement.csv'
  h.pickDeferred = false
  h.pendingPickers = []
  h.openDeferred = false
  h.pendingOpens = []
  h.validateCalls = 0
  h.stageComparisonCalls = 0
  h.profileCalls = 0
  h.profileComparisonCalls = 0
  h.diffCalls = 0
  h.runPipelineCalls = 0
  h.previewCalls = 0
})

afterEach(() => {
  cleanup()
})

async function waitForIdle(): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')
  })
}

async function waitForReady(): Promise<void> {
  await waitFor(
    () => {
      expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    },
    { timeout: 5000 },
  )
  await screen.findByTestId('schema-section')
}

describe('idle demo scenarios entry', () => {
  it('lists all five scenarios as native buttons with honest synthetic copy', async () => {
    render(<App />)
    await waitForIdle()

    expect(screen.getByTestId('demo-scenarios-label').textContent).toBe(
      'Demo scenarios — bundled synthetic data',
    )
    const list = screen.getByRole('list', { name: 'Demo scenarios' })
    expect(list.querySelectorAll('button')).toHaveLength(SCENARIO_IDS.length)

    const titles = [
      'Explore nested data',
      'Check data against a contract',
      'Compare two versions',
      'Review CSV read options',
      'Try a sample pipeline',
    ]
    for (const [index, id] of SCENARIO_IDS.entries()) {
      const button = screen.getByTestId(`demo-scenario-${id}`)
      expect(button.tagName).toBe('BUTTON')
      expect(button.textContent).toBe(titles[index])
      expect(screen.getByTestId(`demo-scenario-${id}-description`).textContent).toContain(
        'synthetic',
      )
    }
    // Existing open-flow controls and the example entry are unchanged.
    expect(screen.getByTestId('open-button').textContent).toBe('Open a data file…')
    expect(screen.getByTestId('example-data-button').textContent).toBe('Try with example data')
    expect(screen.getByTestId('example-data-helper').textContent).toBe(
      'Explore nested fields with a small synthetic example.',
    )
    expect(screen.queryByTestId('validation-load-demo-contract')).toBeNull()
    expect(screen.queryByTestId('diff-load-demo-comparison')).toBeNull()
    expect(screen.queryByTestId('pipeline-load-demo')).toBeNull()
  })
})

describe('scenario open reaches ready with the bundled dataset (no picker)', () => {
  const CASES = [
    { id: 'explore-nested', file: 'nested.jsonl', rows: '12', columns: '3' },
    { id: 'validate-repair', file: 'r19-j2-dataset.csv', rows: '4', columns: '4' },
    { id: 'compare-versions', file: 'customers.csv', rows: '5', columns: '4' },
    { id: 'pipeline-demo', file: 'customers.csv', rows: '5', columns: '4' },
  ] as const

  for (const entry of CASES) {
    it(`${entry.id} opens ${entry.file} in memory`, async () => {
      render(<App />)
      await waitForIdle()
      await act(async () => {
        fireEvent.click(screen.getByTestId(`demo-scenario-${entry.id}`))
      })
      await waitForReady()

      expect(h.pickerCalls).toBe(0)
      expect(h.openCalls).toHaveLength(1)
      expect(h.openCalls[0]?.name).toBe(entry.file)
      const opened = await h.openCalls[0]?.getFile()
      expect(opened?.name).toBe(entry.file)
      expect((opened?.size ?? 0) > 0).toBe(true)
      expect(screen.getByTestId('grid-total-rows').textContent).toBe(entry.rows)
      expect(screen.getByTestId('grid-column-count').textContent).toBe(entry.columns)
    })
  }
})

describe('panel zero-state follow-ups — active only for the matching scenario', () => {
  it('validate-repair: no contract loads or runs until the two explicit clicks', async () => {
    render(<App />)
    await waitForIdle()
    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-validate-repair'))
    })
    await waitForReady()

    // No auto-load and no auto-run on scenario open.
    expect(screen.getByTestId('validation-contract-none')).toBeTruthy()
    expect(screen.queryByTestId('validation-contract-info')).toBeNull()
    expect(h.validateCalls).toBe(0)
    // Only the matching panel offers its follow-up.
    expect(screen.getByTestId('validation-load-demo-contract')).toBeTruthy()
    expect(screen.queryByTestId('diff-load-demo-comparison')).toBeNull()
    expect(screen.queryByTestId('pipeline-load-demo')).toBeNull()

    // The explicit demo click loads the bundled contract, still not validating.
    await act(async () => {
      fireEvent.click(screen.getByTestId('validation-load-demo-contract'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('validation-contract-name').textContent).toBe(
        'r19-j2-amount-nonnegative',
      )
    })
    expect(screen.getByTestId('validation-contract-info').textContent).toContain('1 rules')
    expect(h.validateCalls).toBe(0)
    // The button disappears once the panel leaves its contract-none zero state.
    expect(screen.queryByTestId('validation-load-demo-contract')).toBeNull()

    // Validate still needs its own click.
    const validate = screen.getByTestId('validation-run') as HTMLButtonElement
    expect(validate.disabled).toBe(false)
    await act(async () => {
      fireEvent.click(validate)
    })
    await waitFor(() => {
      expect(h.validateCalls).toBe(1)
    })
  })

  it('compare-versions: nothing stages until the explicit click, and no diff runs', async () => {
    render(<App />)
    await waitForIdle()
    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-compare-versions'))
    })
    await waitForReady()

    expect(screen.getByTestId('diff-comparison-none')).toBeTruthy()
    expect(h.stageComparisonCalls).toBe(0)
    expect(h.diffCalls).toBe(0)
    expect(screen.getByTestId('diff-load-demo-comparison')).toBeTruthy()
    expect(screen.queryByTestId('validation-load-demo-contract')).toBeNull()
    expect(screen.queryByTestId('pipeline-load-demo')).toBeNull()

    await act(async () => {
      fireEvent.click(screen.getByTestId('diff-load-demo-comparison'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('diff-comparison-info')).toBeTruthy()
    })
    expect(h.stageComparisonCalls).toBe(1)
    expect(h.diffCalls).toBe(0)
    expect(screen.getByTestId('diff-comparison-rows').textContent).toBe('5 rows')
    expect(screen.getByTestId('diff-comparison-columns').textContent).toBe('4')
    expect(screen.queryByTestId('diff-load-demo-comparison')).toBeNull()
    expect(screen.queryByTestId('diff-result')).toBeNull()
  })

  it('pipeline-demo: nothing loads, binds or runs until the explicit clicks', async () => {
    render(<App />)
    await waitForIdle()
    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-pipeline-demo'))
    })
    await waitForReady()

    expect(screen.getByTestId('pipeline-zero-state')).toBeTruthy()
    expect(h.runPipelineCalls).toBe(0)
    expect(screen.getByTestId('pipeline-load-demo')).toBeTruthy()
    expect(screen.queryByTestId('validation-load-demo-contract')).toBeNull()
    expect(screen.queryByTestId('diff-load-demo-comparison')).toBeNull()

    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-load-demo'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('pipeline-name').textContent).toBe('cli_run')
    })
    expect(screen.getByTestId('pipeline-summary').textContent).toContain('4 nodes')
    expect(screen.queryByTestId('pipeline-load-demo')).toBeNull()
    // Loading did not bind the open dataset or run the pipeline.
    expect(screen.getByTestId('pipeline-source-pending')).toBeTruthy()
    expect(screen.queryByTestId('pipeline-source-bound')).toBeNull()
    expect(h.runPipelineCalls).toBe(0)
    expect(screen.getByTestId('pipeline-run-status').textContent).toBe('Not run yet.')

    // Run still needs its own click — and refuses honestly while unbound.
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('pipeline-run-refused')).toBeTruthy()
    })
    expect(h.runPipelineCalls).toBe(0)
  })
})

describe('csv-review scenario opens the existing non-adopting review', () => {
  it('bypasses only the picker and still requires the explicit Open this file click', async () => {
    render(<App />)
    await waitForIdle()

    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-csv-review'))
    })
    await screen.findByTestId('csv-review')
    await screen.findByTestId('csv-review-sample-table')

    expect(h.pickerCalls).toBe(0)
    expect(h.previewCalls).toBe(1)
    expect(h.openCalls).toHaveLength(0)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')
    expect(screen.getByTestId('csv-review-scope').textContent).toBe(
      'This review opens nothing. The file stays a candidate until you choose Open this file.',
    )

    // Stop opens nothing; a second scenario launch can then adopt explicitly.
    await act(async () => {
      fireEvent.click(screen.getByTestId('csv-review-stop'))
    })
    await waitFor(() => {
      expect(screen.queryByTestId('csv-review')).toBeNull()
    })
    expect(h.openCalls).toHaveLength(0)

    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-csv-review'))
    })
    await screen.findByTestId('csv-review')
    await screen.findByTestId('csv-review-sample-table')
    await act(async () => {
      fireEvent.click(screen.getByTestId('csv-review-adopt'))
    })
    await waitForReady()
    expect(h.openCalls).toHaveLength(1)
    expect(h.openCalls[0]?.name).toBe('semicolon.csv')
    expect(h.pickerCalls).toBe(0)
    expect(screen.queryByTestId('csv-review')).toBeNull()
  })
})

describe('lifecycle — a non-scenario replacement clears demo follow-ups', () => {
  it('drops the validation demo button when a different dataset is opened', async () => {
    render(<App />)
    await waitForIdle()
    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-validate-repair'))
    })
    await waitForReady()
    expect(screen.getByTestId('validation-load-demo-contract')).toBeTruthy()

    // Ready-state replacement through the ordinary Open control.
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await waitFor(() => {
      expect(h.openCalls).toHaveLength(2)
      expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
      expect(screen.getByTestId('grid-total-rows').textContent).toBe('1')
    })
    expect(h.pickerCalls).toBe(1)
    expect(h.openCalls[1]?.name).toBe('replacement.csv')
    expect(screen.getByTestId('grid-column-count').textContent).toBe('2')
    // The reset cleared the scenario context: no stale demo follow-up remains.
    expect(screen.getByTestId('validation-contract-none')).toBeTruthy()
    expect(screen.queryByTestId('validation-load-demo-contract')).toBeNull()
    expect(screen.queryByTestId('diff-load-demo-comparison')).toBeNull()
    expect(screen.queryByTestId('pipeline-load-demo')).toBeNull()
  })
})

describe('lifecycle — a superseded open cannot clear or resurrect a scenario context', () => {
  it('a stale open rejection does not clear a newer scenario demo follow-up', async () => {
    render(<App />)
    await waitForIdle()

    // Start a normal idle open whose picker settles late.
    h.pickDeferred = true
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('opening')
    })
    expect(h.pendingPickers).toHaveLength(1)
    h.pickDeferred = false

    // Cancel it, then activate a newer scenario on a fresh session.
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-cancel'))
    })
    await waitForIdle()
    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-validate-repair'))
    })
    await waitForReady()
    expect(screen.getByTestId('validation-load-demo-contract')).toBeTruthy()
    expect(screen.getByTestId('grid-total-rows').textContent).toBe('4')

    // The superseded picker rejects after the newer scenario is live: it must
    // neither surface an error frame nor clear the new scenario context.
    await act(async () => {
      h.pendingPickers[0]?.reject(new Error('superseded picker rejected'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(screen.queryByTestId('open-error')).toBeNull()
    expect(screen.getByTestId('grid-total-rows').textContent).toBe('4')
    expect(screen.getByTestId('grid-column-count').textContent).toBe('4')
    expect(screen.getByTestId('validation-contract-none')).toBeTruthy()
    expect(screen.getByTestId('validation-load-demo-contract')).toBeTruthy()
    expect(screen.queryByTestId('diff-load-demo-comparison')).toBeNull()
    expect(screen.queryByTestId('pipeline-load-demo')).toBeNull()
  })

  it('a superseded scenario open resolving late cannot resurrect its demo follow-up', async () => {
    render(<App />)
    await waitForIdle()

    // Start the pipeline-demo scenario open but hold its engine open.
    h.openDeferred = true
    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-pipeline-demo'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('opening')
    })
    expect(h.pendingOpens).toHaveLength(1)
    h.openDeferred = false

    // Cancel and activate a different scenario before the first open resolves.
    await act(async () => {
      fireEvent.click(screen.getByTestId('open-cancel'))
    })
    await waitForIdle()
    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-validate-repair'))
    })
    await waitForReady()
    expect(screen.getByTestId('validation-load-demo-contract')).toBeTruthy()
    expect(screen.queryByTestId('pipeline-load-demo')).toBeNull()

    // Resolve the superseded open: it must neither publish its dataset nor
    // resurrect the stale pipeline-demo context over the newer scenario.
    await act(async () => {
      h.pendingOpens[0]?.resolve({ kind: 'table', id: 't1' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(screen.getByTestId('grid-total-rows').textContent).toBe('4')
    expect(screen.getByTestId('grid-column-count').textContent).toBe('4')
    expect(screen.getByTestId('validation-load-demo-contract')).toBeTruthy()
    expect(screen.queryByTestId('pipeline-load-demo')).toBeNull()
    expect(screen.getByTestId('pipeline-zero-state')).toBeTruthy()
  })
})

describe('lifecycle — a failed scenario open leaves no demo follow-up', () => {
  it('reaches the honest error frame with no demo follow-up visible', async () => {
    render(<App />)
    await waitForIdle()

    h.openDeferred = true
    await act(async () => {
      fireEvent.click(screen.getByTestId('demo-scenario-validate-repair'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('opening')
    })

    await act(async () => {
      h.pendingOpens[0]?.reject(new Error('synthetic scenario open failure'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    await waitFor(() => {
      expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('error')
    })
    expect(screen.getByTestId('open-error')).toBeTruthy()
    expect(screen.queryByTestId('validation-load-demo-contract')).toBeNull()
    expect(screen.queryByTestId('diff-load-demo-comparison')).toBeNull()
    expect(screen.queryByTestId('pipeline-load-demo')).toBeNull()
  })
})
