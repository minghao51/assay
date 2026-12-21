// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  EngineTableHandle,
  PipelineRunInput,
  PipelineRunOptions,
  PipelineRunResult,
} from '@assay/engine-duckdb'
import { PipelineRunError, PipelineRunRefusalError } from '@assay/engine-duckdb'
import { parseContract } from '@assay/contracts'
import { App } from './App'
import { usePipelineSession } from './pipeline/usePipelineSession'
import type { ArrowTableLike } from './grid/provider'
import type { DatasetSession } from './sessions/session-reset'

/**
 * p-5 App-level integration pins for the pipeline panel, driven through the
 * REAL composition root with only the environment boundaries faked (the
 * `App.test.tsx` posture): the picker (a File queue — every pick gesture,
 * dataset / pipeline / source, pops one entry), the engine client (open/
 * schema/rowCount/fetchRange for the dataset session + a DEFERRED
 * `runPipeline` the tests resolve or reject to simulate the runner), and
 * SqlPanel (replaced by a recording stub so the pipeline surface renders
 * without an engine). parsePipeline/validatePipeline/
 * compilePipeline run FOR REAL — the honest empty/error states are exercised
 * against the real p-1/p-2 surfaces.
 *
 * The audit shape (the 2026-12 test audit): this file pins the
 * App-level WIRING — the panel's placement, the picker/engine seams, the
 * dataset-session-scoped state machine, and the cross-panel handoffs. What a
 * unit/component test can pin alone stays with its owner
 * (`pipeline/dcr-export.test.ts`, `pipeline/pipeline-model.test.ts`,
 * `pipeline/PipelinePanel.test.tsx`, `App.shell.test.tsx`), and byte-exact
 * presentation detail stays with `tests/e2e/pipeline-panel-journey.spec.ts`.
 * Where only an e2e spec owns a fact, ONE trimmed App-level assertion remains
 * here — a fast test is never traded for a browser test.
 *
 * The cases are grouped into tables, one `it.each` per failure class, so a new
 * instance of a known class is a ROW, not a new test:
 *
 * 1. placement (the pipeline section is the last tool-pane resident) and the
 *    honest zero state; the f-1 session reset drops pipeline state on re-open;
 * 2. A1 — a pipeline document that cannot be used fails honestly and executes
 *    nothing (dismissed picker, unreadable file, located parse errors, a
 *    DAG/compile refusal);
 * 3. the inspect list (topological order, kinds, the single terminal flag);
 *    A2 — a run that cannot start is refused before any engine call (unbound
 *    source, missing contract, unparseable contract, the runner's own
 *    pre-flight refusal); A3 — source binding degrades honestly (the typed
 *    bind-failed alert, retry, then the bound state);
 * 4. the run discipline: serialized at the UI level (live per-node status, a
 *    disabled control, a no-op second click, re-enable) — AND the in-hook
 *    in-flight check pinned directly (jsdom clicks bypass the disabled
 *    control); the completed counts by shape; the typed canceled outcome
 *    (named partial + next node); the failed state naming the failing node and
 *    the partial relations; a non-typed engine failure's readable message;
 * 5. outputs → the grid-native preview (p2-6): "Preview output" opens the
 *    materialized relation through the p2-1 handle op, driving the EXISTING
 *    grid model/schema surfaces (never a SQL-result detour); A9 — the preview
 *    lifecycle (a run starts, a parked delivery lands late, a new document
 *    opens);
 * 6. gates and contracts: the gated pipeline's nodes/lineage, the gated
 *    outcome and its re-bind fix, A7 — the materialization badge per mode
 *    (source / view / export / ephemeral), A8 — the preview schema delta
 *    (present, and honestly absent when the input is unaddressable), A4 — the
 *    contract bind failure classes;
 * 7. A5 — the DCR export refuses before deriving or writing (same node, an
 *    unresolved materialization, the opened file as destination, a delivery
 *    write failure), and otherwise delivers exactly one artifact; A6 — ONE
 *    shared ADR 0025 value-free sweep (no picked file name, no dataset
 *    content anywhere on the page).
 */

/** Fake open result: the engine's opaque handle shape (engine-generated id). */
const FAKE_HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }

const FAKE_SCHEMA: readonly { name: string; type: string }[] = [
  { name: 'customer_id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
]

/**
 * Distinctive synthetic dataset payload for the value-free leak sweeps:
 * failed/canceled surfaces must carry neither picked names nor dataset
 * text, so the bound files in those tests carry this marker to catch
 * content leaks too. Never a real value.
 */
const DATASET_SENTINEL = 'zq7-dataset-payload'

function fakeBatch(): ArrowTableLike {
  const columns = [{ get: () => 1 }, { get: () => 'SG' }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

/** The cli_run-shaped 4-node pipeline (source → rename → filter → sql). */
const PIPELINE_YAML = `version: 1
pipeline: web_pin
nodes:
  by_country:
    type: sql
    inputs: [ sg_only ]
    sql: |
      SELECT country, count(*) AS customers
      FROM sg_only
      GROUP BY country
  customers:
    type: source
    source:
      kind: file
      path: ../csv/customers.csv
  renamed:
    type: transform
    inputs: [ customers ]
    operation:
      rename:
        columns:
          customer_id: customer_ref
  sg_only:
    type: transform
    inputs: [ renamed ]
    operation:
      filter:
        predicates:
          - column: country
            operator: equals
            value: SG
`

/** The gate pipeline (source → filter → validate → publish) for p2-6. */
const GATED_PIPELINE_YAML = `version: 1
pipeline: gate_pin
nodes:
  customers:
    type: source
    source:
      kind: file
      path: ../csv/customers.csv
  gate:
    type: validate
    input: sg
    contract: contracts/strict.yaml
  out:
    type: publish
    input: sg
    requires: [ gate ]
  sg:
    type: transform
    inputs: [ customers ]
    operation:
      filter:
        predicates:
          - column: country
            operator: equals
            value: SG
`

/** A minimal parseable contract for the validate-node binding pins. */
const CONTRACT_YAML = `format: v1
name: gate-contract
version: 1
columns:
  - name: customer_id
    type: BIGINT
    required: true
dataset:
  min-rows: 1
`

/**
 * ug-9/R-15: a SECOND contract used to prove the cross-link actually loads
 * the run's bound contract (the validation session visibly replaces this one).
 */
const PASSING_CONTRACT_YAML = `format: v1
name: gate-pass
version: 1
columns:
  - name: customer_id
    type: BIGINT
    required: true
  - name: country
    type: VARCHAR
    required: true
dataset:
  min-rows: 1
`

/** A malformed contract (columns is not a list) for the parse-error pin. */
const BAD_CONTRACT_YAML = `format: v1
name: broken
version: 1
columns: not-a-list
`

/** An export-mode terminal pipeline for the materialization-badge pins. */
const EXPORT_PIPELINE_YAML = `version: 1
pipeline: export_pin
nodes:
  customers:
    type: source
    source:
      kind: file
      path: ../csv/customers.csv
  dump:
    type: transform
    inputs: [ customers ]
    materialization: export
    operation:
      filter:
        predicates:
          - column: country
            operator: equals
            value: SG
`

/** An ephemeral-mode transform pipeline for the p2-6 fix-round badge pin. */
const EPHEMERAL_PIPELINE_YAML = `version: 1
pipeline: ephemeral_pin
nodes:
  customers:
    type: source
    source:
      kind: file
      path: ../csv/customers.csv
  scratch:
    type: transform
    inputs: [ customers ]
    materialization: ephemeral
    operation:
      filter:
        predicates:
          - column: country
            operator: equals
            value: SG
`

/** Malformed: an unsupported version — the total parser's located error. */
const BAD_YAML = `version: 2
pipeline: future
nodes:
  a:
    type: source
    source:
      kind: file
      path: a.parquet
`

/**
 * A genuinely unrunnable DAG: `renamed` consumes a node that does not exist,
 * so DAG validation refuses it before compilation (the p2-6 panel now LOADS
 * gate pipelines, so a reserved-class document is no longer an invalid one).
 */
const INVALID_YAML = `version: 1
pipeline: broken_pin
nodes:
  renamed:
    type: transform
    inputs: [ missing ]
    operation:
      rename:
        columns:
          customer_id: customer_ref
`

const h = vi.hoisted(() => ({
  /** The picker queue: dataset, pipeline, source — one File per pick. */
  queue: [] as File[],
  /** 'dismissed' makes the next pick resolve null (user cancelled). */
  pickerResult: 'ok' as 'ok' | 'dismissed',
  /** Deferred run outcome handles. */
  resolveRun: null as null | ((result: PipelineRunResult) => void),
  rejectRun: null as null | ((error: unknown) => void),
  /** How many times the engine's runPipeline was invoked. */
  runCalls: 0,
  /**
   * ug-9/R-15: how many times the OS picker fallback was invoked. The
   * no-picker bindings must leave this untouched.
   */
  pickerCalls: 0,
  /** The runner OPTIONS captured per run (sources/contracts under test). */
  runOptions: [] as PipelineRunOptions[],
  /** ug-9/R-15: how many times validation actually ran (no auto-run pin). */
  validateCalls: 0,
  /** When set, the mocked source handle rejects `getFile` (revoked/unreadable). */
  failGetFile: false,
  /** When set, the p2-1 handle op rejects (an unaddressable relation). */
  failPreview: false,
  /** When set, only the preview's INPUT relation rejects (no schema delta). */
  failPreviewInput: false,
  /**
   * When set to a relation name, ONLY that relation's p2-1 handle op parks
   * until `resolvePreviewRegistration` runs. Scoping the gate to the output
   * relation (the previewed node id) lets the delivery proceed past the
   * output await to the input registration and completion, so a neutralized
   * generation-token guard is actually observable.
   */
  deferPreviewRelation: null as null | string,
  /** Resolves the parked `registerPipelineRelation` (an in-flight preview delivery). */
  resolvePreviewRegistration: null as null | ((handle: EngineTableHandle) => void),
  /**
   * p3-4: the artifact YAMLs the delivery boundary captured (one per
   * export). The derivation itself runs FOR REAL — only the destination
   * acquisition + byte write are faked.
   */
  dcrWrites: [] as string[],
  /**
   * How many times the faked byte write was ATTEMPTED (including a throw).
   * `dcrWrites` records only successes, so a failed delivery row needs this
   * to prove the write was actually tried rather than never reached.
   */
  dcrWriteAttempts: 0,
  /** When true, the faked destination acquisition reports the same-source refusal. */
  dcrSameSource: false,
  /** When true, the faked byte write throws (a delivery failure). */
  dcrFailWrite: false,
}))

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{
    via: string
    source: { getFile: () => Promise<File> }
  } | null> => {
    h.pickerCalls += 1
    if (h.pickerResult === 'dismissed') return null
    const file = h.queue.shift()
    if (file === undefined) throw new Error('test picker queue exhausted')
    return {
      via: 'input-fallback',
      source: {
        getFile: async () => {
          if (h.failGetFile) throw new Error('handle revoked')
          return file
        },
      },
    }
  },
}))

vi.mock('./lib/engine', () => ({
  engineClient: {
    open: async () => FAKE_HANDLE,
    schema: async (handle: { readonly id: string }) =>
      handle.id.includes(':renamed')
        ? [
            { name: 'customer_ref', type: 'BIGINT' },
            { name: 'country', type: 'VARCHAR' },
            { name: 'income', type: 'BIGINT' },
          ]
        : FAKE_SCHEMA,
    rowCount: async () => 5,
    fetchRange: async () => ({ batch: fakeBatch(), hasMore: false }),
    overlaySchema: async () => FAKE_SCHEMA,
    overlayRowCount: async () => 5,
    fetchOverlayRange: async () => ({ batch: fakeBatch(), hasMore: false }),
    // p2-6: the p2-1 view-as-handle op the grid-native preview opens through.
    registerPipelineRelation: (relation: string): Promise<EngineTableHandle> => {
      if (h.failPreview || (h.failPreviewInput && relation !== 'by_country')) {
        return Promise.reject(new Error('relation not addressable'))
      }
      if (relation === h.deferPreviewRelation) {
        return new Promise<EngineTableHandle>((resolve) => {
          h.resolvePreviewRegistration = resolve
        })
      }
      return Promise.resolve({ kind: 'table', id: `handle:${relation}` })
    },
    dispose: async () => {},
    /**
     * The deferred runner stand-in: begins the real guard, fires `onNode`
     * for the first node (live-status boundary semantics), then parks the
     * outcome until the test resolves/rejects it. The runner now receives the
     * full IR (so p2-4 gates can execute), whose nodes carry `id`; a compiled
     * plan's nodes carry `nodeId` — accept both.
     */
    runPipeline: (
      input: PipelineRunInput,
      options: PipelineRunOptions,
    ): Promise<PipelineRunResult> => {
      h.runCalls += 1
      h.runOptions.push(options)
      options.guard?.begin()
      const nodes = input.nodes as readonly {
        readonly id?: string
        readonly nodeId?: string
        readonly type?: string
        readonly kind?: string
      }[]
      // The IR is canonical (ascending by id), so pick the first SOURCE for
      // the boundary (topological first in these fixtures).
      const first =
        nodes.find((node) => node.type === 'source' || node.kind === 'source') ?? nodes[0]
      if (first === undefined) throw new Error('test expects a pipeline with nodes')
      options.onNode?.(first.nodeId ?? first.id ?? '')
      return new Promise<PipelineRunResult>((resolve, reject) => {
        h.resolveRun = resolve
        h.rejectRun = reject
      })
    },
    /**
     * ug-9/R-15 (b): validation must stay an explicit click — the cross-link
     * loads a contract and nothing else. Any call here fails that pin.
     */
    validate: (): Promise<never> => {
      h.validateCalls += 1
      return Promise.reject(new Error('validation must not auto-run'))
    },
  },
}))

/**
 * The SQL-pane stub: `App` renders it, but the pipeline journey no longer
 * routes through it — the grid-native preview does. Kept minimal so the
 * pipeline surface renders without an engine.
 */
vi.mock('./pipeline/dcr-export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pipeline/dcr-export')>()
  return {
    ...actual,
    // The destination boundary: download (or the same-source refusal), so
    // no native picker is touched. Identity is absent in these tests, which
    // is itself the m4-5 rule (download-only by construction) — the branch
    // is pinned in dcr-export.test.ts.
    requestDcrDestination: async () =>
      h.dcrSameSource ? { via: 'refused-source' as const } : { via: 'download' as const },
    writeDcrCopy: async (
      _destination: unknown,
      content: { readonly yaml: string },
    ): Promise<'download'> => {
      h.dcrWriteAttempts += 1
      if (h.dcrFailWrite) throw new Error('disk full')
      h.dcrWrites.push(content.yaml)
      return 'download' as const
    },
  }
})

vi.mock('./sql/SqlPanel', () => ({
  SqlPanel: (props: { runRequest?: { readonly sql: string } | null }) => (
    <div data-testid="sql-request-record">
      {props.runRequest === null ? 'none' : (props.runRequest?.sql ?? 'none')}
    </div>
  ),
}))
vi.mock('./profile/ProfilePanel', () => ({ ProfilePanel: () => null }))

const COMPLETED_RUN: PipelineRunResult = {
  status: 'completed',
  nodes: [
    { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'view' },
    { nodeId: 'renamed', relation: 'renamed', rowCount: 5, materialization: 'view' },
    { nodeId: 'sg_only', relation: 'sg_only', rowCount: 2, materialization: 'view' },
    { nodeId: 'by_country', relation: 'by_country', rowCount: 1, materialization: 'view' },
  ],
}

function datasetFile(name: string, content = 'id\n1\n'): File {
  return new File([content], name)
}

function yamlFile(name: string, text: string): File {
  return new File([text], name)
}

/** Open the faked dataset through the real flow and wait for the ready UI. */
async function openDataset(name: string): Promise<void> {
  h.queue.push(datasetFile(name))
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
}

/** Open the pipeline panel through the real picker path and wait for loaded. */
async function openPipeline(yaml: string): Promise<void> {
  h.queue.push(yamlFile('pipeline-pin.yaml', yaml))
  await act(async () => {
    fireEvent.click(screen.getByTestId('pipeline-open'))
  })
  await screen.findByTestId('pipeline-summary')
}

/**
 * ug-9/R-15: load a contract into the validation session through its REAL
 * panel import seam (the hidden file input). Used to seed the loaded-contract
 * primary and to prove the cross-link replaces it.
 */
async function loadValidationContract(yaml: string): Promise<void> {
  const input = screen.getByTestId('validation-contract-input') as HTMLInputElement
  Object.defineProperty(input, 'files', {
    value: [new File([yaml], 'contract.yaml')],
    configurable: true,
  })
  await act(async () => {
    fireEvent.change(input)
  })
}

/**
 * Bind the pipeline's single source node through the REAL picker path. The
 * default picked name is the `source-dataset.parquet` fixture the privacy
 * assertions look for; pass a `DATASET_SENTINEL`-carrying file when the test
 * also sweeps for dataset content.
 */
async function bindSourcePick(file: File = datasetFile('source-dataset.parquet')): Promise<void> {
  h.queue.push(file)
  await act(async () => {
    fireEvent.click(screen.getByTestId('pipeline-bind'))
  })
}

/** Click Run (the serialized entry point) and let the first boundary settle. */
async function startRun(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('pipeline-run'))
  })
}

/** Deliver the run outcome the fake runner is holding (resolve). */
async function settleRun(result: PipelineRunResult): Promise<void> {
  await act(async () => {
    h.resolveRun?.(result)
  })
}

/** Reject the run outcome the fake runner is holding (typed or not). */
async function failRun(error: unknown): Promise<void> {
  await act(async () => {
    h.rejectRun?.(error)
  })
}

/** One rendered node row of the inspect list (`null` when it did not render). */
function nodeRow(nodeId: string): HTMLElement | null {
  return document.querySelector(
    `[data-testid="pipeline-node"][data-node-id="${nodeId}"]`,
  ) as HTMLElement | null
}

/** The materialization badge element of one rendered node row. */
function materializationBadge(nodeId: string): HTMLElement {
  const row = nodeRow(nodeId)
  if (row === null) throw new Error(`expected a rendered node row for ${nodeId}`)
  return within(row).getByTestId('pipeline-node-materialization')
}

/**
 * The picked file names these fixtures use. ADR 0025: a picked name is
 * transported to the engine for format detection and is NEVER rendered — a
 * mutant that prints one into a binding line, a run state or a failure
 * `message` must fail the sweep below.
 */
const PICKED_FILE_NAMES = [
  'primary.jsonl',
  'pipeline-pin.yaml',
  'source-dataset.parquet',
  'customers.csv',
  'gate-contract.yaml',
] as const

/**
 * The ONE ADR 0025 negative sweep (A6): the rendered container carries neither
 * a picked file name nor any dataset content. `extras` supplies the content
 * marker a test bound (e.g. `DATASET_SENTINEL`) plus anything else that must
 * not surface.
 */
function expectValueFree(container: HTMLElement, extras: readonly string[] = []): void {
  const rendered = container.textContent ?? ''
  for (const leak of [...PICKED_FILE_NAMES, ...extras]) {
    expect(rendered).not.toContain(leak)
  }
}

/**
 * The f-1 reset discipline: every test starts from a clean fake-boundary
 * slate (the picker queue, the parked runner, the faked export seams).
 */
afterEach(() => {
  cleanup()
  h.queue.length = 0
  h.pickerResult = 'ok'
  h.resolveRun = null
  h.rejectRun = null
  h.runCalls = 0
  h.pickerCalls = 0
  h.runOptions.length = 0
  h.validateCalls = 0
  h.failGetFile = false
  h.failPreview = false
  h.failPreviewInput = false
  h.deferPreviewRelation = null
  h.resolvePreviewRegistration = null
  h.dcrWrites.length = 0
  h.dcrWriteAttempts = 0
  h.dcrSameSource = false
  h.dcrFailWrite = false
})

describe('pipeline panel — placement and empty states (p-5)', () => {
  it('renders the Pipeline section last in the tool pane, with an honest zero state', async () => {
    render(<App />)
    await openDataset('primary.jsonl')

    // Panel-placement ruling (queue 2026-10-02): the pipeline panel is the last
    // tool-pane resident, after profile. The full tool-pane order, the nav
    // order and the collapse/mount invariants are owned by
    // `App.shell.test.tsx:224-234` and its managed-disclosure cases — only the
    // pipeline's position is pinned here.
    const rendered = Array.from(
      document.querySelectorAll('.workbench-tools .workbench-section'),
    ).map((section) => section.getAttribute('data-section'))
    expect(rendered[rendered.length - 1]).toBe('pipeline')

    // The zero state is the panel's honest first paint: nothing loaded, so
    // nothing is guessed (no list, no summary, no source state).
    expect(screen.getByTestId('pipeline-zero-state').textContent).toMatch(/No pipeline open/)
    expect(screen.queryByTestId('pipeline-summary')).toBeNull()
  })

  it('drops pipeline state when a new dataset session opens (f-1 reset)', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    expect(screen.getByTestId('pipeline-summary')).toBeTruthy()

    // A new dataset open begins a new session: the pipeline state is gone.
    await openDataset('second.jsonl')
    expect(screen.getByTestId('pipeline-zero-state')).toBeTruthy()
    expect(screen.queryByTestId('pipeline-summary')).toBeNull()
  })
})

describe('pipeline panel — honest document failures (p-5)', () => {
  /** One way a picked pipeline document can be unusable. */
  interface UnusableDocumentRow {
    /** The case this row came from (the audited test's subject). */
    readonly label: string
    /** Queue the pick, or make the picker resolve null. */
    readonly arrange: () => void
    /** The honest surface this row pins. */
    readonly verify: () => Promise<void>
  }

  /**
   * A1 — every unusable document, one table. The promise is identical per row:
   * the failure is rendered honestly as an alert and NOTHING is executed, so
   * the tail is shared and each row owns only its own disclosure.
   */
  const UNUSABLE_DOCUMENT_ROWS: UnusableDocumentRow[] = [
    {
      // A dismissed picker is not an error: the panel restores the pre-open
      // (zero) state and reports nothing.
      label: 'a dismissed picker restores the zero state',
      arrange: () => {
        h.pickerResult = 'dismissed'
      },
      verify: async () => {
        await screen.findByTestId('pipeline-zero-state')
        expect(screen.queryByTestId('pipeline-read-error')).toBeNull()
      },
    },
    {
      // A file whose text cannot be read: the honest fixed alert, no parse.
      label: 'a file whose text cannot be read',
      arrange: () => {
        const unreadable = {
          name: 'unreadable.yaml',
          text: async () => {
            throw new Error('stream closed')
          },
        } as unknown as File
        h.queue.push(unreadable)
      },
      verify: async () => {
        const alert = await screen.findByTestId('pipeline-read-error')
        expect(alert.getAttribute('role')).toBe('alert')
        expect(alert.textContent).toMatch(/could not be read/)
      },
    },
    {
      // An unsupported version: the total parser's LOCATED error list.
      label: 'a located parse error',
      arrange: () => {
        h.queue.push(yamlFile('pipeline-pin.yaml', BAD_YAML))
      },
      verify: async () => {
        const alert = await screen.findByTestId('pipeline-parse-errors')
        expect(alert.getAttribute('role')).toBe('alert')
        // Located: the p-1 canonical path:line:column form is present.
        expect(screen.getByTestId('pipeline-parse-error').textContent).toMatch(/\d+:\d+/)
      },
    },
    {
      // A genuinely unrunnable DAG (a node consuming a node that does not
      // exist): DAG validation refuses it before compilation.
      label: 'a DAG refusal naming the missing reference',
      arrange: () => {
        h.queue.push(yamlFile('pipeline-pin.yaml', INVALID_YAML))
      },
      verify: async () => {
        const alert = await screen.findByTestId('pipeline-invalid')
        expect(alert.getAttribute('role')).toBe('alert')
        // A located, value-free refusal: the missing reference is named.
        expect(screen.getAllByTestId('pipeline-invalid-error').length).toBeGreaterThan(0)
        expect(alert.textContent).toContain('missing')
      },
    },
  ]

  it.each(UNUSABLE_DOCUMENT_ROWS)(
    'a pipeline document that cannot be used fails honestly: $label',
    async (row) => {
      render(<App />)
      await openDataset('primary.jsonl')
      row.arrange()
      await act(async () => {
        fireEvent.click(screen.getByTestId('pipeline-open'))
      })
      await row.verify()
      // The shared tail: nothing was loaded and nothing was executed.
      expect(screen.queryByTestId('pipeline-summary')).toBeNull()
      expect(h.runCalls).toBe(0)
    },
  )
})

describe('pipeline panel — inspect, sources (C2), run discipline, outputs (p-5)', () => {
  it('lists the DAG in topological (execution) order with kinds and one terminal node', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)

    // Summary: authored name + node count + terminal-node count + pending
    // sources. The counts are asserted by SHAPE — the exact literals are
    // pinned in `tests/e2e/pipeline-panel-journey.spec.ts:84-89`.
    const summary = screen.getByTestId('pipeline-summary')
    expect(summary.textContent).toContain('web_pin')
    expect(summary.textContent).toMatch(/\d+ nodes in execution order/)
    expect(summary.textContent).toMatch(/1 terminal node\b/)
    expect(summary.textContent).toMatch(/\d+ sources? awaiting a dataset/)

    // The ordered list: topological (execution) order with kinds/relations.
    const nodes = screen.getAllByTestId('pipeline-node')
    expect(nodes.map((node) => node.getAttribute('data-node-id'))).toEqual([
      'customers',
      'renamed',
      'sg_only',
      'by_country',
    ])
    expect(nodes.map((node) => node.getAttribute('data-node-kind'))).toEqual([
      'source',
      'transform',
      'transform',
      'sql',
    ])
    expect(nodes.every((node) => node.getAttribute('data-node-status') === 'pending')).toBe(true)
    // The output flag lands on the terminal relation only.
    const outputs = screen.getAllByTestId('pipeline-node-output')
    expect(outputs).toHaveLength(1)
    expect(outputs[0].closest('[data-node-id]')?.getAttribute('data-node-id')).toBe('by_country')

    // C2 pending: the source names its honest state and never guesses.
    expect(screen.getByTestId('pipeline-source-pending').textContent).toMatch(
      /No dataset bound yet/,
    )
  })

  /** One run that must never reach the engine. */
  interface RunRefusalRow {
    /** The case this row came from (the audited test's subject). */
    readonly label: string
    /** Drive the panel up to (not including) the Run click. */
    readonly arrange: () => Promise<void>
    /** What the refusal alert must disclose (the node / contract / class). */
    readonly names: readonly string[]
    /** Engine calls this row expects: 0 = refused before any engine call. */
    readonly runCalls: number
    /** Delivers a runner-side refusal after the run started (the last row). */
    readonly deliver?: () => Promise<void>
  }

  /**
   * A2 — every run that cannot start, one table. All of them disclose the
   * named node/contract in ONE alert line and execute nothing; the last row is
   * the one class where the engine WAS called — the runner itself refused at
   * its boundary (a pre-flight refusal, not a node failure).
   */
  const RUN_REFUSAL_ROWS: RunRefusalRow[] = [
    {
      // C2 collect-all-disclose-refuse: the unbound source is named and no
      // engine call happens.
      label: 'an unbound source',
      arrange: async () => {
        await openPipeline(PIPELINE_YAML)
      },
      names: ['Missing datasets', 'customers'],
      runCalls: 0,
    },
    {
      // The panel LOADS gate pipelines (the runner binds them); the validate
      // node's missing contract is collected and disclosed like a source.
      label: 'a validate node with no contract',
      arrange: async () => {
        await openPipeline(GATED_PIPELINE_YAML)
        await bindSourcePick()
      },
      names: ['Missing contracts', 'gate'],
      runCalls: 0,
    },
    {
      // The contract was picked but could not be parsed: the node stays
      // unbound, so the run is refused rather than starting on a partial
      // binding.
      label: 'an unparseable contract bound to the node',
      arrange: async () => {
        await openPipeline(GATED_PIPELINE_YAML)
        await bindSourcePick()
        h.queue.push(yamlFile('broken-contract.yaml', BAD_CONTRACT_YAML))
        await act(async () => {
          fireEvent.click(screen.getByTestId('pipeline-bind-contract'))
        })
        expect(screen.getByTestId('pipeline-contract-parse-error')).toBeTruthy()
      },
      names: ['Missing contracts', 'gate'],
      runCalls: 0,
    },
    {
      // The runner's own gates (an unbound diff key set, here a missing
      // source): rendered with the fixed value-free class text and the refused
      // node ids. This refusal arrives AFTER the engine call.
      label: "the runner's own pre-flight refusal",
      arrange: async () => {
        await openPipeline(PIPELINE_YAML)
        await bindSourcePick()
      },
      deliver: async () => {
        await failRun(new PipelineRunRefusalError('missing-source', 'customers'))
      },
      names: ['customers', 'no dataset binding'],
      runCalls: 1,
    },
  ]

  it.each(RUN_REFUSAL_ROWS)('a run that cannot start is refused: $label', async (row) => {
    render(<App />)
    await openDataset('primary.jsonl')
    await row.arrange()
    await startRun()
    if (row.deliver !== undefined) await row.deliver()

    const refused = screen.getByTestId('pipeline-run-refused')
    expect(refused.getAttribute('role')).toBe('alert')
    for (const name of row.names) expect(refused.textContent).toContain(name)
    // "Nothing was executed" is the class promise, on every refusal path.
    expect(refused.textContent).toContain('Nothing was executed')
    expect(h.runCalls).toBe(row.runCalls)
  })

  /** One source-binding outcome from the picker path. */
  interface SourceBindRow {
    readonly label: string
    /** When set, the picked handle rejects `getFile` (revoked/unreadable). */
    readonly failGetFile: boolean
    readonly verify: () => Promise<void>
  }

  /**
   * A3 — source binding degrades honestly. The pick can succeed while the file
   * handle rejects (revoked/unreadable): that is the open path's honest
   * degradation pattern mirrored per source node (reviewer round 1) — a typed,
   * located, value-free alert, never an unhandled rejection and never a
   * partial binding — and the pick gesture stays available for a retry.
   */
  const SOURCE_BIND_ROWS: SourceBindRow[] = [
    {
      label: 'a rejecting file handle degrades to the bind-failed alert (retry available)',
      failGetFile: true,
      verify: async () => {
        const alert = screen.getByTestId('pipeline-source-bind-error')
        expect(alert.getAttribute('role')).toBe('alert')
        expect(alert.getAttribute('data-node-id')).toBe('customers')
        expect(alert.textContent).toMatch(/could not be read/)
        // Value-free: neither the picked name nor the dataset content reaches
        // the alert (the page-wide sweep lives in the A6 test).
        expect(alert.textContent).not.toContain('source-dataset.parquet')
        expect(alert.textContent).not.toContain(DATASET_SENTINEL)
        // Still honestly unbound; nothing was executed.
        expect(screen.queryByTestId('pipeline-source-bound')).toBeNull()
        expect(h.runCalls).toBe(0)

        // The pick gesture stays available: a retry with a readable handle
        // binds.
        h.failGetFile = false
        await bindSourcePick(datasetFile('source-dataset.parquet', DATASET_SENTINEL))
        expect(screen.getByTestId('pipeline-source-bound')).toBeTruthy()
        expect(screen.queryByTestId('pipeline-source-bind-error')).toBeNull()
      },
    },
    {
      label: 'a readable handle binds the source (pending → bound)',
      failGetFile: false,
      verify: async () => {
        expect(screen.getByTestId('pipeline-source-bound')).toBeTruthy()
        expect(screen.queryByTestId('pipeline-source-bind-error')).toBeNull()
        expect(screen.queryByTestId('pipeline-source-pending')).toBeNull()
      },
    },
  ]

  it.each(SOURCE_BIND_ROWS)('source binding degrades honestly: $label', async (row) => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    h.failGetFile = row.failGetFile
    await bindSourcePick(datasetFile('source-dataset.parquet', DATASET_SENTINEL))
    await row.verify()
  })

  it('serializes a run: live per-node status, a disabled control, a no-op second click', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    await bindSourcePick()
    expect(screen.getByTestId('pipeline-source-bound')).toBeTruthy()

    // Run: the first boundary fired synchronously by the fake → live status.
    await startRun()
    expect(h.runCalls).toBe(1)
    expect(screen.getByTestId('pipeline-run-status').getAttribute('data-state')).toBe('running')

    // Serialization at the UI level: the control is disabled while running.
    const runButton = screen.getByTestId('pipeline-run') as HTMLButtonElement
    expect(runButton.disabled).toBe(true)

    // Live statuses: the first node is running, the rest still pending.
    const statusOf = (id: string): string | null =>
      nodeRow(id)?.getAttribute('data-node-status') ?? null
    expect(statusOf('customers')).toBe('running')
    expect(statusOf('by_country')).toBe('pending')

    // The disabled control is the primary guard: a second click gesture on it
    // does NOT start a second run (React does not dispatch clicks to disabled
    // controls — jsdom included). The in-hook belt-and-braces check cannot be
    // driven through the DOM, so it is pinned directly at the hook level in
    // the describe below.
    await act(async () => {
      fireEvent.click(runButton)
    })
    expect(h.runCalls).toBe(1)
    expect(screen.getByTestId('pipeline-run-status').getAttribute('data-state')).toBe('running')
    expect(
      screen.getAllByTestId('pipeline-node').map((node) => node.getAttribute('data-node-status')),
    ).toEqual(['running', 'pending', 'pending', 'pending'])

    // Settle: the Run control re-enables for an idempotent re-run.
    await settleRun(COMPLETED_RUN)
    expect((screen.getByTestId('pipeline-run') as HTMLButtonElement).disabled).toBe(false)
  })

  it('completes with row counts and opens the output grid-native', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    await bindSourcePick()
    await startRun()
    await settleRun(COMPLETED_RUN)

    expect(screen.getByTestId('pipeline-run-status').textContent).toMatch(/Completed/)
    // Every node done — asserted by SHAPE: the byte-identical per-node row
    // counts are pinned in `tests/e2e/pipeline-panel-journey.spec.ts:102-110`.
    const statusTexts = screen
      .getAllByTestId('pipeline-node')
      .map((node) => within(node).getByTestId('pipeline-node-status').textContent ?? '')
    expect(statusTexts).toHaveLength(4)
    for (const text of statusTexts) expect(text).toMatch(/^Done · \d+ rows?$/)
    // The session-lifetime disclosure is on the completed surface.
    expect(screen.getByTestId('pipeline-completed-note').textContent).toMatch(
      /closing the tab discards/,
    )

    // Output → the grid-native preview (p2-6): the p2-1 handle op registers
    // the relation and the EXISTING grid model renders it — no SQL-result
    // detour. One trimmed completion assertion: the preview's meta/columns/
    // SQL/grid detail is pinned in
    // `tests/e2e/pipeline-panel-journey.spec.ts:112-128`.
    const terminal = nodeRow('by_country')
    if (terminal === null) throw new Error('expected the terminal node row')
    await act(async () => {
      fireEvent.click(within(terminal).getByTestId('pipeline-preview-open'))
    })
    expect((await screen.findByTestId('pipeline-preview-meta')).textContent).toContain('by_country')
    expect(
      screen.getByTestId('pipeline-preview-grid').querySelector('[data-testid="grid"]'),
    ).not.toBeNull()

    // Close returns to the list without changing anything.
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-preview-close'))
    })
    expect(screen.queryByTestId('pipeline-preview')).toBeNull()
  })

  it('surfaces the typed canceled outcome with the named partial and next node', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    h.queue.push(datasetFile('source-dataset.parquet', DATASET_SENTINEL))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })

    // Cancel: UI-level abandonment request — disclosed as boundary-scoped
    // while the runner is still between boundaries.
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-cancel'))
    })
    expect(screen.getByTestId('pipeline-run-status').textContent).toMatch(/Cancelling/)
    expect((screen.getByTestId('pipeline-cancel') as HTMLButtonElement).disabled).toBe(true)

    // The runner's typed outcome lands at the boundary: named partial +
    // next node, honestly rendered.
    await act(async () => {
      h.resolveRun?.({
        status: 'canceled',
        nodes: [
          { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'view' },
        ],
        nextNodeId: 'renamed',
      })
    })
    expect(screen.getByTestId('pipeline-run-status').textContent).toMatch(/Cancelled/)
    const note = screen.getByTestId('pipeline-run-cancelled')
    expect(note.textContent).toContain('renamed')
    expect(note.textContent).toContain('customers')
    expect(note.textContent).toMatch(/node boundaries/)
    // Negative pin (reviewer round 1): the canceled surface is value-free
    // too — neither the picked source file name nor any dataset text.
    expect(note.textContent).not.toContain('source-dataset.parquet')
    expect(note.textContent).not.toContain(DATASET_SENTINEL)
    expect(document.body.textContent).not.toContain('source-dataset.parquet')
    expect(document.body.textContent).not.toContain(DATASET_SENTINEL)
  })

  /** One way a started run can fail. */
  interface RunFailureRow {
    /** The case this row came from (the audited test's subject). */
    readonly label: string
    /** Reject the parked runner with this error. */
    readonly deliver: () => Promise<void>
    /** The alert surface this row pins. */
    readonly verify: () => void
  }

  /**
   * The failure surface, both classes. A typed `PipelineRunError` names the
   * node that failed and the relations that did materialize; a non-typed
   * engine failure predates node execution and renders its (sanitized)
   * message with no failing node. Both negatives (no picked name, no dataset
   * content) are the ONE shared A6 sweep below.
   */
  const RUN_FAILURE_ROWS: RunFailureRow[] = [
    {
      label: 'a typed node failure names the failing node and the partial relations',
      deliver: async () => {
        await failRun(
          new PipelineRunError('sg_only', [
            { nodeId: 'customers', relation: 'customers' },
            { nodeId: 'renamed', relation: 'renamed' },
          ]),
        )
      },
      verify: () => {
        const failed = screen.getByTestId('pipeline-run-failed')
        expect(failed.getAttribute('role')).toBe('alert')
        expect(failed.textContent).toContain('sg_only')
        expect(failed.textContent).toContain('customers')
        expect(failed.textContent).toContain('renamed')
        // No terminal relation materialized, so the terminal node has no
        // preview; the two partial relations DO (they materialized).
        expect(
          document.querySelector(
            '[data-testid="pipeline-preview-open"][data-node-id="by_country"]',
          ),
        ).toBeNull()
      },
    },
    {
      label: 'a non-typed engine failure renders the readable message with no failing node',
      deliver: async () => {
        await failRun(new Error('the engine worker died\u001b[31m'))
      },
      verify: () => {
        const failed = screen.getByTestId('pipeline-run-failed')
        expect(failed.textContent).toContain('before any node executed')
        expect(failed.textContent).toContain('the engine worker died')
        // The message rides `sanitizePipelineText` like every other dynamic
        // pipeline string (reviewer round 1): the raw control character never
        // reaches the DOM. The exact `\uXXXX` escape spelling is owned by
        // `pipeline/pipeline-model.test.ts:400-407`.
        expect(failed.textContent).not.toContain('\u001b')
      },
    },
  ]

  it.each(RUN_FAILURE_ROWS)('renders a failed run honestly: $label', async (row) => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    await bindSourcePick(datasetFile('source-dataset.parquet', DATASET_SENTINEL))
    await startRun()
    await row.deliver()
    row.verify()
  })

  it('renders an executed gate verdict on the failure path (p2c-4)', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(GATED_PIPELINE_YAML)
    h.queue.push(datasetFile('source-dataset.parquet', DATASET_SENTINEL))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind'))
    })
    h.queue.push(yamlFile('gate-contract.yaml', CONTRACT_YAML))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind-contract'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    expect(h.runCalls).toBe(1)

    // p2c-1: a later node (`out`) fails after the validate gate executed, so
    // the gate's value-free verdict rides `error.partial[].gate`. p2c-4
    // passes that verdict through (mirroring `toOutcome`) so the panel
    // renders it, not just the CLI.
    await act(async () => {
      h.rejectRun?.(
        new PipelineRunError('out', [
          { nodeId: 'customers', relation: 'customers' },
          { nodeId: 'sg', relation: 'sg' },
          {
            nodeId: 'gate',
            relation: 'sg',
            gate: { class: 'validate', input: 'sg', valid: false, violatedRules: 2 },
          },
        ]),
      )
    })

    expect(screen.getByTestId('pipeline-run-status').getAttribute('data-state')).toBe('failed')
    const gateRow = document.querySelector(
      '[data-testid="pipeline-node"][data-node-id="gate"]',
    ) as HTMLElement
    expect(within(gateRow).getByTestId('pipeline-node-gate').textContent).toContain(
      'Validate: failed — 2 rules violated',
    )
    expect(gateRow.getAttribute('data-node-status')).toBe('done')
    // A partial entry WITHOUT a verdict renders exactly as before: done, no
    // gate text.
    const sourceRow = document.querySelector(
      '[data-testid="pipeline-node"][data-node-id="customers"]',
    ) as HTMLElement
    expect(sourceRow.getAttribute('data-node-status')).toBe('done')
    expect(within(sourceRow).queryByTestId('pipeline-node-gate')).toBeNull()
    // The failing node is never in `partial` — no verdict is fabricated.
    const outRow = document.querySelector(
      '[data-testid="pipeline-node"][data-node-id="out"]',
    ) as HTMLElement
    expect(outRow.getAttribute('data-node-status')).toBe('failed')
    expect(within(outRow).queryByTestId('pipeline-node-gate')).toBeNull()
    // Value-free (ADR 0025): the verdict carries counts only — never the
    // picked source name nor any dataset text.
    const failed = screen.getByTestId('pipeline-run-failed')
    expect(failed.textContent).not.toContain('source-dataset.parquet')
    expect(failed.textContent).not.toContain(DATASET_SENTINEL)
    expect(document.body.textContent).not.toContain('source-dataset.parquet')
    expect(document.body.textContent).not.toContain(DATASET_SENTINEL)
  })

  it('drops a late run outcome when a new dataset session supersedes it', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    h.queue.push(datasetFile('source-dataset.parquet'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    expect(h.runCalls).toBe(1)

    // A new dataset open begins a new session (the f-1 reset): the pipeline
    // state is dropped and the in-flight run's token is superseded.
    await openDataset('second.jsonl')
    await act(async () => {
      h.resolveRun?.(COMPLETED_RUN)
    })
    // The late outcome is dropped — it never resurrects a completed surface.
    expect(screen.getByTestId('pipeline-zero-state')).toBeTruthy()
    expect(screen.queryByTestId('pipeline-run-status')).toBeNull()
  })

  it('clears the run live region when a new pipeline supersedes the old one', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    h.queue.push(datasetFile('source-dataset.parquet'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    await act(async () => {
      h.resolveRun?.(COMPLETED_RUN)
    })
    expect(screen.getByTestId('pipeline-live-region').textContent).toMatch(/completed/)

    // A new pipeline document resets the run state; the stale announcement
    // must not survive it.
    await openPipeline(PIPELINE_YAML)
    expect(screen.getByTestId('pipeline-live-region').textContent).toBe('')
    expect(screen.getByTestId('pipeline-run-status').textContent).toMatch(/Not run yet/)
  })

  it('never renders a picked file name or dataset content (ADR 0025 sweep)', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    await bindSourcePick(datasetFile('source-dataset.parquet', DATASET_SENTINEL))
    await startRun()
    await settleRun(COMPLETED_RUN)

    // The ONE shared ADR 0025 sweep (A6). The settled COMPLETED surface is the
    // widest one — the binding line, every node row, the run state, the
    // disclosure note — so a mutant rendering the picked name or the dataset's
    // content anywhere on the page fails here.
    expectValueFree(document.body, [DATASET_SENTINEL])

    // The failure surface is the other place a value could leak: a failure
    // `message` that embedded the picked name or dataset content would be
    // rendered in full, so the same sweep runs once more on the failure path.
    await startRun()
    await failRun(new PipelineRunError('sg_only', [{ nodeId: 'customers', relation: 'customers' }]))
    expect(screen.getByTestId('pipeline-run-failed')).toBeTruthy()
    expectValueFree(document.body, [DATASET_SENTINEL])
  })
})

describe('pipeline panel — gates, contracts, lineage, badges, preview (p2-6)', () => {
  it('loads a gated pipeline with its gate nodes, summary counts and lineage', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(GATED_PIPELINE_YAML)

    // Gate nodes load (the data subgraph compiles; the runner binds gates).
    // Summary SHAPES: one unbound validate node, and the WF-02 pluralized
    // "terminal nodes" form for a pipeline with more than one terminal node.
    // Only the form is pinned — the counts follow the panel's `isOutput` /
    // binding derivations.
    const summary = screen.getByTestId('pipeline-summary').textContent ?? ''
    expect(summary).toMatch(/\d+ validate nodes? awaiting a contract/)
    expect(summary).toMatch(/terminal nodes/)

    // The gate classes ride the validated order with a `gate` badge (the view
    // derivation itself is owned by `pipeline/pipeline-model.test.ts:183-198`;
    // the source/view/export/ephemeral badge rows are the A7 table below).
    const kinds = screen
      .getAllByTestId('pipeline-node')
      .map((node) => node.getAttribute('data-node-kind'))
    expect(kinds).toEqual(['source', 'transform', 'validate', 'publish'])
    expect(materializationBadge('gate').getAttribute('data-materialization')).toBe('gate')
    expect(materializationBadge('out').getAttribute('data-materialization')).toBe('gate')

    // Lineage (arch §16): dataset consumers are transitive; publish requires.
    // The derivation is `pipeline/pipeline-model.test.ts:372-397`; the ordered
    // list rendering is `tests/e2e/pipeline-panel-journey.spec.ts:88-90`.
    const datasetLineage = screen.getByTestId('pipeline-lineage-datasets').textContent ?? ''
    expect(datasetLineage).toContain('customers')
    expect(datasetLineage).toContain('sg')
    expect(datasetLineage).toContain('gate')
    expect(datasetLineage).toContain('out')
    expect(screen.getByTestId('pipeline-lineage-nodes').textContent ?? '').toContain('requires')
  })

  it('binds a contract, surfaces the gated outcome, and unblocks after re-binding a passing contract', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(GATED_PIPELINE_YAML)
    h.queue.push(datasetFile('source-dataset.parquet'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind'))
    })

    // C2: the contract comes from an explicit pick, parsed for real.
    h.queue.push(yamlFile('gate-contract.yaml', CONTRACT_YAML))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind-contract'))
    })
    expect(screen.getByTestId('pipeline-contract-bound')).toBeTruthy()
    expect(screen.getByTestId('pipeline-contract-bound').getAttribute('data-bind-revision')).toBe(
      '1',
    )
    expect(document.body.textContent).not.toContain('gate-contract.yaml')

    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    expect(h.runCalls).toBe(1)

    // The p2-4 gated outcome: the run stopped at the blocked publish, the
    // failed validate verdict is named value-free, and the run state is NOT
    // mistaken for a cancellation.
    await act(async () => {
      h.resolveRun?.({
        status: 'gated',
        gatedAt: 'out',
        gate: 'publish-blocked',
        nextNodeId: null,
        nodes: [
          { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'source' },
          { nodeId: 'sg', relation: 'sg', rowCount: 2, materialization: 'view' },
          {
            nodeId: 'gate',
            relation: 'sg',
            rowCount: 2,
            materialization: 'gate',
            gate: { class: 'validate', input: 'sg', valid: false, violatedRules: 1 },
          },
          {
            nodeId: 'out',
            relation: 'sg',
            rowCount: 2,
            materialization: 'gate',
            gate: { class: 'publish', input: 'sg', blockedGates: ['gate'] },
          },
        ],
      })
    })
    expect(screen.getByTestId('pipeline-run-status').getAttribute('data-state')).toBe('gated')
    const gated = screen.getByTestId('pipeline-run-gated')
    expect(gated.getAttribute('role')).toBe('alert')
    expect(gated.textContent).toContain('out')
    expect(gated.textContent).toContain('publish gate is blocked')
    expect(screen.getByTestId('pipeline-run-gated-detail').textContent).toContain('gate')
    const gateRow = document.querySelector(
      '[data-testid="pipeline-node"][data-node-id="gate"]',
    ) as HTMLElement
    expect(within(gateRow).getByTestId('pipeline-node-gate').textContent).toContain(
      'Validate: failed — 1 rule violated',
    )
    const outRow = document.querySelector(
      '[data-testid="pipeline-node"][data-node-id="out"]',
    ) as HTMLElement
    expect(within(outRow).getByTestId('pipeline-node-gate').textContent).toContain(
      'Publish: blocked by gate',
    )
    expect(outRow.getAttribute('data-node-status')).toBe('gated')

    // Fix: re-bind a passing contract, re-run → completed, gate passes.
    h.queue.push(yamlFile('gate-contract-pass.yaml', CONTRACT_YAML))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind-contract'))
    })
    // The replacement is observable value-free: the bind revision advances
    // (the file identity itself is never rendered — ADR 0025).
    expect(screen.getByTestId('pipeline-contract-bound').getAttribute('data-bind-revision')).toBe(
      '2',
    )
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    await act(async () => {
      h.resolveRun?.({
        status: 'completed',
        nodes: [
          { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'source' },
          { nodeId: 'sg', relation: 'sg', rowCount: 2, materialization: 'view' },
          {
            nodeId: 'gate',
            relation: 'sg',
            rowCount: 2,
            materialization: 'gate',
            gate: { class: 'validate', input: 'sg', valid: true, violatedRules: 0 },
          },
          {
            nodeId: 'out',
            relation: 'sg',
            rowCount: 2,
            materialization: 'gate',
            gate: { class: 'publish', input: 'sg', blockedGates: [] },
          },
        ],
      })
    })
    expect(screen.getByTestId('pipeline-run-status').getAttribute('data-state')).toBe('completed')
    expect(within(gateRow).getByTestId('pipeline-node-gate').textContent).toBe('Validate: passed')
    expect(within(outRow).getByTestId('pipeline-node-gate').textContent).toBe(
      'Publish: gate passed',
    )
  })

  /** One materialization mode, before and/or after a run. */
  interface MaterializationRow {
    readonly label: string
    readonly pipeline: string
    /** Drives the pipeline to the state the row asserts its badges in. */
    readonly verify: () => Promise<void>
  }

  /**
   * A7 — the materialization badge per mode. Before a run the badge is the
   * plan's effective ADR 0033 mode; after it the p2-4 outcome is authoritative.
   * Both halves are pinned where a mode can flip, so a badge never silently
   * changes story.
   */
  const MATERIALIZATION_ROWS: MaterializationRow[] = [
    {
      label: 'a source node reads a dataset (never a view)',
      pipeline: GATED_PIPELINE_YAML,
      verify: async () => {
        expect(materializationBadge('customers').getAttribute('data-materialization')).toBe(
          'source',
        )
      },
    },
    {
      label: 'a view node materializes a session relation',
      pipeline: GATED_PIPELINE_YAML,
      verify: async () => {
        expect(materializationBadge('sg').getAttribute('data-materialization')).toBe('view')
      },
    },
    {
      // An export writes an OPFS artifact, not a session relation: the badge is
      // `export`, the artifact path is disclosed value-free, and NO preview is
      // offered for it.
      label: 'an export node discloses its artifact and offers no preview',
      pipeline: EXPORT_PIPELINE_YAML,
      verify: async () => {
        await bindSourcePick()
        await startRun()
        await settleRun({
          status: 'completed',
          nodes: [
            {
              nodeId: 'customers',
              relation: 'customers',
              rowCount: 5,
              materialization: 'source',
            },
            {
              nodeId: 'dump',
              relation: 'dump',
              rowCount: 2,
              materialization: 'export',
              exportPath: 'assay-exports/assay-pipeline-export-dump.parquet',
            },
          ],
        })
        const dumpRow = nodeRow('dump')
        if (dumpRow === null) throw new Error('expected the export node row')
        expect(materializationBadge('dump').getAttribute('data-materialization')).toBe('export')
        expect(within(dumpRow).getByTestId('pipeline-node-export').textContent).toContain(
          'assay-pipeline-export-dump.parquet',
        )
        expect(within(dumpRow).queryByTestId('pipeline-preview-open')).toBeNull()
      },
    },
    {
      // Pre-run the badge is the plan's effective ADR 0033 mode — the `view`
      // statement kind an ephemeral node compiles to is NOT its badge — and
      // the p2-4 outcome keeps it `ephemeral` after the run (never flips).
      label: 'an ephemeral node stays ephemeral before AND after the run',
      pipeline: EPHEMERAL_PIPELINE_YAML,
      verify: async () => {
        expect(materializationBadge('scratch').getAttribute('data-materialization')).toBe(
          'ephemeral',
        )
        expect(materializationBadge('scratch').textContent).toBe('ephemeral')

        await bindSourcePick()
        await startRun()
        await settleRun({
          status: 'completed',
          nodes: [
            {
              nodeId: 'customers',
              relation: 'customers',
              rowCount: 5,
              materialization: 'source',
            },
            { nodeId: 'scratch', relation: 'scratch', rowCount: 2, materialization: 'ephemeral' },
          ],
        })
        expect(materializationBadge('scratch').getAttribute('data-materialization')).toBe(
          'ephemeral',
        )
        expect(materializationBadge('scratch').textContent).toBe('ephemeral')
      },
    },
  ]

  it.each(MATERIALIZATION_ROWS)('renders the materialization badge: $label', async (row) => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(row.pipeline)
    await row.verify()
  })

  /** One preview schema-delta outcome. */
  interface PreviewDeltaRow {
    readonly label: string
    /** The previewed node. */
    readonly nodeId: string
    /** When set, only the preview's INPUT relation rejects (unaddressable). */
    readonly failPreviewInput: boolean
    readonly verify: () => Promise<void>
  }

  /**
   * A8 — the preview schema delta against the node's single input. Present
   * when both relations are addressable; honestly ABSENT (not "empty", not
   * guessed) when the input relation cannot be resolved.
   */
  const PREVIEW_DELTA_ROWS: PreviewDeltaRow[] = [
    {
      // The mock's renamed relation schema differs from its input (customers):
      // customer_ref added, customer_id removed.
      label: 'both relations addressable → the added/removed pair',
      nodeId: 'renamed',
      failPreviewInput: false,
      verify: async () => {
        const added = screen.getAllByTestId('pipeline-preview-added').map((li) => li.textContent)
        const removed = screen
          .getAllByTestId('pipeline-preview-removed')
          .map((li) => li.textContent)
        expect(added.join(' ')).toContain('customer_ref')
        expect(removed.join(' ')).toContain('customer_id')
      },
    },
    {
      // The OUTPUT relation registers; its input does not. The preview still
      // renders the output, with the delta honestly absent — neither a delta
      // nor the "no changes" line.
      label: 'input unaddressable → neither delta nor delta-empty',
      nodeId: 'by_country',
      failPreviewInput: true,
      verify: async () => {
        expect(screen.getByTestId('pipeline-preview-columns')).toBeTruthy()
        expect(screen.queryByTestId('pipeline-preview-delta')).toBeNull()
        expect(screen.queryByTestId('pipeline-preview-delta-empty')).toBeNull()
      },
    },
  ]

  it.each(PREVIEW_DELTA_ROWS)('renders the preview schema delta: $label', async (row) => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    await bindSourcePick()
    await startRun()
    await settleRun(COMPLETED_RUN)

    h.failPreviewInput = row.failPreviewInput
    const node = nodeRow(row.nodeId)
    if (node === null) throw new Error(`expected a rendered node row for ${row.nodeId}`)
    await act(async () => {
      fireEvent.click(within(node).getByTestId('pipeline-preview-open'))
    })
    await screen.findByTestId('pipeline-preview-meta')
    await row.verify()
  })

  /** One validate-node contract bind failure class. */
  interface ContractBindFailureRow {
    readonly label: string
    /** Queue the picked "contract" (a file whose text rejects, or bad YAML). */
    readonly arrange: () => void
    /** The alert this class renders. */
    readonly alertTestId: string
    /** The fixed, value-free class text it must carry. */
    readonly message: RegExp
  }

  /**
   * A4 — the two contract bind failure classes. Both leave the node unbound, so
   * the bind gesture remains available (and a run stays refused — A2's third
   * row covers that half).
   */
  const CONTRACT_BIND_FAILURE_ROWS: ContractBindFailureRow[] = [
    {
      label: 'a contract that cannot be parsed',
      arrange: () => {
        h.queue.push(yamlFile('broken-contract.yaml', BAD_CONTRACT_YAML))
      },
      alertTestId: 'pipeline-contract-parse-error',
      message: /could not be parsed/,
    },
    {
      label: 'a contract that cannot be read',
      arrange: () => {
        const unreadable = {
          name: 'unreadable.contract.yaml',
          size: 10,
          text: async () => {
            throw new Error('stream closed')
          },
        } as unknown as File
        h.queue.push(unreadable)
      },
      alertTestId: 'pipeline-contract-read-error',
      message: /could not be read/,
    },
  ]

  it.each(CONTRACT_BIND_FAILURE_ROWS)('degrades a contract bind: $label', async (row) => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(GATED_PIPELINE_YAML)
    await bindSourcePick()
    row.arrange()
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind-contract'))
    })

    const alert = screen.getByTestId(row.alertTestId)
    expect(alert.getAttribute('role')).toBe('alert')
    expect(alert.textContent).toMatch(row.message)
    // Still unbound, so the pick gesture remains available.
    expect(screen.queryByTestId('pipeline-contract-bound')).toBeNull()
    expect(screen.getByTestId('pipeline-bind-contract')).toBeTruthy()
  })

  it('degrades an unaddressable preview honestly (value-free alert, nothing changed)', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)
    h.queue.push(datasetFile('source-dataset.parquet', DATASET_SENTINEL))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    await act(async () => {
      h.resolveRun?.(COMPLETED_RUN)
    })

    h.failPreview = true
    const byCountryRow = document.querySelector(
      '[data-testid="pipeline-node"][data-node-id="by_country"]',
    ) as HTMLElement
    await act(async () => {
      fireEvent.click(within(byCountryRow).getByTestId('pipeline-preview-open'))
    })
    const error = await screen.findByTestId('pipeline-preview-error')
    expect(error.getAttribute('role')).toBe('alert')
    expect(error.textContent).toMatch(/could not be opened for preview/)
    // Value-free: no relation, engine text, picked name, or dataset content.
    expect(error.textContent).not.toContain('by_country')
    expect(error.textContent).not.toContain('source-dataset.parquet')
    expect(error.textContent).not.toContain(DATASET_SENTINEL)
  })
})

/** A minimal DatasetSession for hook-level pins (no App, no DOM). */
function stubSession(): DatasetSession {
  return {
    tokenRef: { current: 0 },
    beginSession: () => ({ token: 0, faults: [] }),
    registerReset: () => () => {},
  }
}

describe('pipeline session hook — in-flight run serialization (p-5, reviewer round 1)', () => {
  it('makes a second run() while in flight a no-op: one engine call, no state clobber', async () => {
    const { result } = renderHook(() =>
      usePipelineSession({
        session: stubSession(),
        sourceIdentityRef: { current: null },
        openSourceRef: { current: null },
        loadedContract: null,
      }),
    )

    // Load the pipeline through the mocked picker (parse → validate →
    // compile run FOR REAL) and bind its single source.
    h.queue.push(yamlFile('pipeline-pin.yaml', PIPELINE_YAML))
    await act(async () => {
      result.current.openPipelineFile()
    })
    expect(result.current.fileState.kind).toBe('loaded')
    h.queue.push(datasetFile('source-dataset.parquet', DATASET_SENTINEL))
    await act(async () => {
      result.current.bindSourceDataset('customers')
    })
    expect(result.current.bindings['customers']?.kind).toBe('bound')

    // First run: in flight (the fake parks the runner promise).
    await act(async () => {
      result.current.run()
    })
    expect(h.runCalls).toBe(1)
    expect(result.current.runState.kind).toBe('running')

    // Request cancellation mid-flight, THEN drive a second run(): the
    // in-hook guard must refuse it. This is the exact hole the disabled
    // control cannot close (React swallows the DOM gesture) — the hook
    // double-check is the last line of defense.
    await act(async () => {
      result.current.cancelRun()
    })
    await act(async () => {
      result.current.run()
    })

    // One engine call — a guard-less second run would invoke the engine
    // again (runCalls 2).
    expect(h.runCalls).toBe(1)
    // The in-flight state was NOT clobbered: a guard-less second run would
    // reset cancelRequested to false and the statuses to all-pending.
    const running = result.current.runState
    if (running.kind !== 'running') throw new Error('expected the run to stay in flight')
    expect(running.cancelRequested).toBe(true)
    expect(running.statuses).toEqual({
      customers: 'running',
      renamed: 'pending',
      sg_only: 'pending',
      by_country: 'pending',
    })

    // The original run still settles honestly (typed canceled outcome).
    await act(async () => {
      h.resolveRun?.({
        status: 'canceled',
        nodes: [
          { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'view' },
        ],
        nextNodeId: 'renamed',
      })
    })
    expect(result.current.runState.kind).toBe('canceled')
  })
})

describe('pipeline session hook — stale-preview lifecycle (p2-6, fix round)', () => {
  /** Load the fixture pipeline and bind its single source through the picker. */
  async function loadAndBind(result: {
    current: ReturnType<typeof usePipelineSession>
  }): Promise<void> {
    h.queue.push(yamlFile('pipeline-pin.yaml', PIPELINE_YAML))
    await act(async () => {
      result.current.openPipelineFile()
    })
    h.queue.push(datasetFile('source-dataset.parquet'))
    await act(async () => {
      result.current.bindSourceDataset('customers')
    })
  }

  /** One way a preview is superseded. */
  interface PreviewLifecycleRow {
    readonly label: string
    readonly verify: (result: { current: ReturnType<typeof usePipelineSession> }) => Promise<void>
  }

  /**
   * A9 — the preview lifecycle, one table. A run and a new pipeline document
   * both supersede an open preview; the parked-delivery row is the point: the
   * generation token (not the awaited op) is what keeps a late delivery from
   * reopening a preview the session already abandoned.
   */
  const PREVIEW_LIFECYCLE_ROWS: PreviewLifecycleRow[] = [
    {
      // (a) An open (ready) preview is closed the moment a run starts.
      label: 'an open preview closes the moment a run starts',
      verify: async (result) => {
        await act(async () => {
          result.current.openPreview('by_country')
        })
        expect(result.current.preview.kind).toBe('ready')
        await act(async () => {
          result.current.run()
        })
        expect(result.current.preview.kind).toBe('closed')
      },
    },
    {
      // (b) A deferred preview delivery that resolves AFTER the run started is
      // dropped by the generation token — it must not reopen the preview. The
      // gate parks ONLY the output relation, so with the guard neutralized the
      // delivery runs to completion (input registered, model loaded) and would
      // reopen the preview; the token guard is what keeps it closed.
      label: 'a delivery that lands after a run started is dropped',
      verify: async (result) => {
        h.deferPreviewRelation = 'by_country'
        await act(async () => {
          result.current.openPreview('by_country')
        })
        expect(result.current.preview.kind).toBe('loading')
        await act(async () => {
          result.current.run()
        })
        expect(result.current.preview.kind).toBe('closed')
        await act(async () => {
          h.resolvePreviewRegistration?.({ kind: 'table', id: 'handle:by_country' })
        })
        expect(result.current.preview.kind).toBe('closed')
      },
    },
    {
      // A new pipeline document supersedes the old one; its preview must not
      // survive into the new document.
      label: "a new pipeline document closes the previous pipeline's preview",
      verify: async (result) => {
        await act(async () => {
          result.current.openPreview('by_country')
        })
        expect(result.current.preview.kind).toBe('ready')
        h.queue.push(yamlFile('pipeline-pin-2.yaml', PIPELINE_YAML))
        await act(async () => {
          result.current.openPipelineFile()
        })
        expect(result.current.fileState.kind).toBe('loaded')
        expect(result.current.preview.kind).toBe('closed')
      },
    },
  ]

  it.each(PREVIEW_LIFECYCLE_ROWS)(
    'closes a preview when the session supersedes it: $label',
    async (row) => {
      const { result } = renderHook(() =>
        usePipelineSession({
          session: stubSession(),
          sourceIdentityRef: { current: null },
          openSourceRef: { current: null },
          loadedContract: null,
        }),
      )
      await loadAndBind(result)
      await row.verify(result)
    },
  )
})

describe('pipeline panel — the DCR artifact export (p3-4)', () => {
  /** Drive one completed run of the golden-twin pipeline and return the panel. */
  async function completedRun(): Promise<void> {
    render(<App />)
    await openDataset('primary.jsonl')
    await act(async () => {
      fireEvent.click(screen.getByTestId('section-toggle-pipeline'))
    })
    await openPipeline(PIPELINE_YAML)
    h.queue.push(datasetFile('customers.csv'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind'))
    })
    await screen.findByTestId('pipeline-source-bound')
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    await act(async () => {
      h.resolveRun?.(COMPLETED_RUN)
    })
    await screen.findByTestId('pipeline-dcr-export')
  }

  function setSide(prefix: 'base' | 'candidate', node: string, datasetId: string): void {
    fireEvent.change(screen.getByTestId(`pipeline-dcr-${prefix}-node`), {
      target: { value: node },
    })
    fireEvent.change(screen.getByTestId(`pipeline-dcr-${prefix}-dataset`), {
      target: { value: datasetId },
    })
  }

  it('offers the completed run’s node outcomes as DCR sides, in execution order', async () => {
    await completedRun()
    const options = Array.from(
      screen.getByTestId('pipeline-dcr-base-node').querySelectorAll('option'),
    )
      .map((option) => option.getAttribute('value'))
      .filter((value) => value !== '')
    // The offered sides ARE this run's executed node outcomes, in execution
    // order. (The "never source/gate nodes" rule is derived and owned by
    // `pipeline/dcr-export.test.ts:356-378`; it is not falsifiable through this
    // fixture, whose source node is modelled as a `view` outcome.)
    expect(options).toEqual(['customers', 'renamed', 'sg_only', 'by_country'])
    // The export control is disabled until BOTH sides are stated (C2).
    expect((screen.getByTestId('pipeline-dcr-export-run') as HTMLButtonElement).disabled).toBe(true)
  })

  it('the export is absent before a run and on a canceled run', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await act(async () => {
      fireEvent.click(screen.getByTestId('section-toggle-pipeline'))
    })
    await openPipeline(PIPELINE_YAML)
    expect(screen.queryByTestId('pipeline-dcr-export')).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    await act(async () => {
      h.resolveRun?.({ status: 'canceled', nextNodeId: null, nodes: [] })
    })
    expect(screen.queryByTestId('pipeline-dcr-export')).toBeNull()
  })

  it('derives for real and delivers: a new file, value-free, unchanged source', async () => {
    await completedRun()
    setSide('base', 'renamed', 'customers_base')
    setSide('candidate', 'by_country', 'customers_by_country')
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-dcr-export-run'))
    })
    const result = await screen.findByTestId('pipeline-dcr-export-result')
    // ONE delivery assertion: a NEW file was written and the opened file is
    // untouched (ADR 0012 — never a rewrite; the anchor-download strategy).
    expect(result.textContent).toMatch(/as a new file\. The opened file is unchanged\.$/)

    // The REAL derivation produced a canonical artifact through the shared
    // builder (no web-side re-serialization), delivered exactly once. The
    // artifact's shape and fingerprint are pinned by
    // `pipeline/dcr-export.test.ts:147` (golden bytes) and
    // `packages/pipeline/src/dcr-serialize.test.ts`.
    expect(h.dcrWrites).toHaveLength(1)
    const yaml = h.dcrWrites[0] ?? ''
    expect(yaml).toContain('customers_base')
    expect(yaml).toContain('customers_by_country')
    // Value-free (ADR 0025): neither the artifact bytes nor the result line
    // carry the picked source name OR any dataset cell value. The artifact's
    // own derivation is unit-pinned (`pipeline/dcr-export.test.ts:190-198`),
    // but only this covers the bytes the App actually DELIVERED.
    const delivered = `${yaml}\n${result.textContent}`
    expect(delivered).not.toContain('customers.csv')
    expect(delivered).not.toContain('SG')
    expect(delivered).not.toContain('Singapore')
  })

  /** One DCR export refusal/delivery failure. */
  interface DcrRefusalRow {
    readonly label: string
    /** Environment mutation before the run (the faked boundaries). */
    readonly arrange: () => void
    readonly base: readonly [node: string, datasetId: string]
    readonly candidate: readonly [node: string, datasetId: string]
    /** The rendered state element. */
    readonly stateTestId: string
    /** The typed `data-reason`, when the state carries one. */
    readonly reason: string | null
    /** The fixed lines the state must carry. */
    readonly texts: readonly string[]
    /**
     * Whether a `dcrWrites` count is meaningful for this row: the write-failure
     * row's fake throws BEFORE it records anything, so a count there would be
     * vacuous.
     */
    readonly countsWrites: boolean
  }

  /**
   * A5 — the DCR export refuses BEFORE deriving or writing. The derivation and
   * delivery are faked at their boundaries only (`requestDcrDestination` /
   * `writeDcrCopy`); the refusal taxonomy itself is unit-owned by
   * `pipeline/dcr-export.test.ts:261-354`.
   */
  const DCR_REFUSAL_ROWS: DcrRefusalRow[] = [
    {
      label: 'both sides name the same node',
      arrange: () => {},
      base: ['renamed', 'customers_base'],
      candidate: ['renamed', 'customers_other'],
      stateTestId: 'pipeline-dcr-export-refused',
      reason: 'same-node',
      texts: ['must be different nodes', 'Nothing was written'],
      countsWrites: true,
    },
    {
      // An unresolvable relation surfaces the typed refusal, nothing written.
      //
      // Gap: this row does NOT reach the D19-OQ-5 export-time liveness check
      // (`verifyMaterializationLive`). `failPreview` makes
      // `candidateVersionRefFromRun` refuse first (`candidate-schema-unavailable`,
      // mapped to the same `dangling-materialization` reason), so the panel's
      // PRE-derivation refusal is what is exercised here. The OQ-5 check itself
      // is pinned only by `pipeline/dcr-export.test.ts:200-259`.
      label: 'a materialization reference that no longer resolves',
      arrange: () => {
        h.failPreview = true
      },
      base: ['renamed', 'customers_base'],
      candidate: ['by_country', 'customers_by_country'],
      stateTestId: 'pipeline-dcr-export-refused',
      reason: 'dangling-materialization',
      texts: ['no longer', 'Nothing was written'],
      countsWrites: true,
    },
    {
      // The destination the picker returned IS the opened source: refused
      // before any byte write (the m4-5 same-entry rule).
      label: 'the destination is the opened file',
      arrange: () => {
        h.dcrSameSource = true
      },
      base: ['renamed', 'customers_base'],
      candidate: ['by_country', 'customers_by_country'],
      stateTestId: 'pipeline-dcr-export-same-source',
      reason: null,
      texts: ['Nothing was written'],
      countsWrites: true,
    },
    {
      // A delivery failure: the honest failure line naming the cause, and the
      // opened file still unchanged.
      label: 'the delivery write fails',
      arrange: () => {
        h.dcrFailWrite = true
      },
      base: ['renamed', 'customers_base'],
      candidate: ['by_country', 'customers_by_country'],
      stateTestId: 'pipeline-dcr-export-failed',
      reason: null,
      texts: ['disk full', 'No file was written'],
      countsWrites: false,
    },
  ]

  it.each(DCR_REFUSAL_ROWS)(
    'the DCR export refuses before deriving or writing: $label',
    async (row) => {
      row.arrange()
      await completedRun()
      setSide('base', ...row.base)
      setSide('candidate', ...row.candidate)
      await act(async () => {
        fireEvent.click(screen.getByTestId('pipeline-dcr-export-run'))
      })

      const state = await screen.findByTestId(row.stateTestId)
      if (row.reason !== null) expect(state.getAttribute('data-reason')).toBe(row.reason)
      for (const text of row.texts) expect(state.textContent).toContain(text)
      if (row.countsWrites) {
        expect(h.dcrWrites).toHaveLength(0)
      } else {
        // This row's write is ATTEMPTED and rejects: the attempt count is the
        // evidence that no artifact was delivered. `dcrWrites` alone cannot
        // tell "refused before writing" from "wrote and threw", because the
        // fake only records a success.
        expect(h.dcrWrites).toHaveLength(0)
        expect(h.dcrWriteAttempts).toBeGreaterThan(0)
      }
    },
  )

  it('a newer run resets a previous export result line', async () => {
    await completedRun()
    setSide('base', 'renamed', 'customers_base')
    setSide('candidate', 'by_country', 'customers_by_country')
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-dcr-export-run'))
    })
    await screen.findByTestId('pipeline-dcr-export-result')
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    // While the new run is in flight the section hides with the run state.
    expect(screen.queryByTestId('pipeline-dcr-export')).toBeNull()
    await act(async () => {
      h.resolveRun?.(COMPLETED_RUN)
    })
    await screen.findByTestId('pipeline-dcr-export')
    expect(screen.queryByTestId('pipeline-dcr-export-result')).toBeNull()
  })
})

describe('pipeline panel — R-15 journey continuation (ug-9)', () => {
  /**
   * A validate-failed run: the gate is the stop, nothing downstream executed.
   * `publish-blocked` fixtures exist above; this is the (b) posture.
   */
  const VALIDATION_FAILED_RUN: PipelineRunResult = {
    status: 'gated',
    gatedAt: 'gate',
    gate: 'validation-failed',
    nextNodeId: 'out',
    nodes: [
      { nodeId: 'customers', relation: 'customers', rowCount: 5, materialization: 'source' },
      { nodeId: 'sg', relation: 'sg', rowCount: 2, materialization: 'view' },
      {
        nodeId: 'gate',
        relation: 'sg',
        rowCount: 0,
        materialization: 'gate',
        gate: { class: 'validate', input: 'sg', valid: false, violatedRules: 1 },
      },
    ],
  }

  it('binds a source from the open dataset with NO picker', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await openPipeline(PIPELINE_YAML)

    // The primary is offered only while a dataset is open (the panel renders
    // it from `openDatasetAvailable`; the label grammar is owned by
    // `pipeline/PipelinePanel.test.tsx:203-228` and the e2e R-15 (a) journey).
    const primary = screen.getByTestId('pipeline-bind-open-dataset')
    expect(primary.textContent).toBe('Use the open dataset')

    // Bind through the primary: the picker fake is NEVER called.
    const pickerCallsBefore = h.pickerCalls
    await act(async () => {
      fireEvent.click(primary)
    })
    await screen.findByTestId('pipeline-source-bound')
    expect(h.pickerCalls).toBe(pickerCallsBefore)
  })

  it('binds the exact loaded contract with NO picker and runs the validate node with it', async () => {
    render(<App />)
    await openDataset('primary.jsonl')
    await loadValidationContract(CONTRACT_YAML)
    await screen.findByTestId('validation-contract-name')
    expect(screen.getByTestId('validation-contract-name').textContent).toBe('gate-contract')

    await openPipeline(GATED_PIPELINE_YAML)
    const pickerCallsBefore = h.pickerCalls

    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind-open-dataset'))
    })
    await screen.findByTestId('pipeline-source-bound')
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-bind-loaded-contract'))
    })
    await screen.findByTestId('pipeline-contract-bound')

    // Both primaries completed the journey with zero picker calls.
    expect(h.pickerCalls).toBe(pickerCallsBefore)

    // The runner receives the SAME parsed contract object Validation holds —
    // no re-read, no re-parse, no picker.
    await act(async () => {
      fireEvent.click(screen.getByTestId('pipeline-run'))
    })
    expect(h.runCalls).toBe(1)
    const contracts = h.runOptions[0]?.contracts ?? []
    expect(contracts).toHaveLength(1)
    expect(contracts[0]?.nodeId).toBe('gate')
    const expected = parseContract(CONTRACT_YAML)
    if (!expected.ok) throw new Error('test contract fixture must parse')
    expect(contracts[0]?.contract).toEqual(expected.contract)
  })

  /** One gate-failure cross-link case. */
  interface CrossLinkRow {
    readonly label: string
    /** Drive to the settled gated run (and the re-bind, when the row has one). */
    readonly drive: () => Promise<void>
  }

  /**
   * A10 — the gate-failure cross-link. It loads the contract the RUN started
   * with (the run snapshot) into Validation with no picker and no auto-run,
   * expands + focuses the section, and renders no verdict.
   */
  const CROSS_LINK_ROWS: CrossLinkRow[] = [
    {
      // Validation is switched to a DIFFERENT contract BEFORE the run, so the
      // cross-link's load is observable (the run keeps the contract it bound).
      label: 'not re-bound: the run contract replaces the loaded one',
      drive: async () => {
        await loadValidationContract(PASSING_CONTRACT_YAML)
        expect(screen.getByTestId('validation-contract-name').textContent).toBe('gate-pass')
        await startRun()
        await settleRun(VALIDATION_FAILED_RUN)
      },
    },
    {
      // ug-9/R-15 (b) regression pin (review round): the user RE-BINDS the
      // validate node to a different contract after the failed run. The gated
      // detail still belongs to the settled run, so the cross-link must load the
      // contract that run STARTED with (the run snapshot) — never the new
      // binding, which would misattribute the failure.
      label: 're-bound after the run: the RUN snapshot contract wins',
      drive: async () => {
        await startRun()
        await settleRun(VALIDATION_FAILED_RUN)
        expect(screen.getByTestId('pipeline-run-status').getAttribute('data-state')).toBe('gated')
        // Re-bind the validate node to a DIFFERENT contract: the node's live
        // binding is now the passing contract (revision advances)...
        await loadValidationContract(PASSING_CONTRACT_YAML)
        await act(async () => {
          fireEvent.click(screen.getByTestId('pipeline-bind-loaded-contract'))
        })
        expect(
          screen.getByTestId('pipeline-contract-bound').getAttribute('data-bind-revision'),
        ).toBe('2')
      },
    },
  ]

  it.each(CROSS_LINK_ROWS)(
    'the gate-failure cross-link loads the run contract: $label',
    async (row) => {
      render(<App />)
      await openDataset('primary.jsonl')
      // The pipeline node is bound to the contract Validation holds FIRST...
      await loadValidationContract(CONTRACT_YAML)
      await screen.findByTestId('validation-contract-name')
      expect(screen.getByTestId('validation-contract-name').textContent).toBe('gate-contract')
      // The validation section starts collapsed in the shell.
      expect(screen.getByTestId('section-toggle-validation').getAttribute('aria-expanded')).toBe(
        'false',
      )

      await openPipeline(GATED_PIPELINE_YAML)
      await act(async () => {
        fireEvent.click(screen.getByTestId('pipeline-bind-open-dataset'))
      })
      await screen.findByTestId('pipeline-source-bound')
      await act(async () => {
        fireEvent.click(screen.getByTestId('pipeline-bind-loaded-contract'))
      })
      await screen.findByTestId('pipeline-contract-bound')
      expect(screen.getByTestId('pipeline-contract-bound').getAttribute('data-bind-revision')).toBe(
        '1',
      )

      await row.drive()
      // Before the cross-link, Validation holds a contract that is NOT the one
      // the run failed: the load below is what changes it.
      expect(screen.getByTestId('validation-contract-name').textContent).toBe('gate-pass')

      const pickerCallsBefore = h.pickerCalls
      expect(h.validateCalls).toBe(0)
      await act(async () => {
        fireEvent.click(screen.getByTestId('pipeline-inspect-contract'))
      })

      // Reveal + expand the Validation section (the existing nav seam), load
      // the RUN's bound contract, and focus the section — no picker, no
      // validation.
      expect(screen.getByTestId('section-toggle-validation').getAttribute('aria-expanded')).toBe(
        'true',
      )
      expect(screen.getByTestId('validation-contract-name').textContent).toBe('gate-contract')
      expect(screen.getByTestId('validation-contract-name').textContent).not.toBe('gate-pass')
      expect(h.pickerCalls).toBe(pickerCallsBefore)
      expect(h.validateCalls).toBe(0)
      expect(screen.queryByTestId('validation-verdict')).toBeNull()
      expect(document.activeElement).toBe(screen.getByTestId('validation-panel'))
    },
  )
})
