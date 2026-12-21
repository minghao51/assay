// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import type { ArrowTableLike } from './grid/provider'

/**
 * EW-04I — the column-repair surface wired into the REAL `App` composition
 * root (the `App.csv-review` / `App.column-ops` posture): only the picker and
 * the engine client are faked, so the dialog, the plan model, the domain
 * refusals, the history/undo machinery and the session's commit boundary are
 * all real code.
 *
 * What is pinned here is only what THIS level can own. Each claim names the
 * suite that owns the rule itself, so nothing below re-derives a sentence, a
 * predicate literal or a cursor string a unit/component test already states:
 *
 * 1. **Entry** — the surface offers the entry and states the whole-column
 *    scope; opening it reads nothing.
 * 2. **Capture refusals with no read** — a non-text column (owner:
 *    `edit/repair/refusal.test.ts`), a malformed line and a repeated left-hand
 *    value (owner: `edit/repair/plan.test.ts`) each render a refusal, disable
 *    Preview and leave both read counters at zero.
 * 3. **Preview** — the three counts, the stated cap over the whole column, the
 *    before/after pairs with anchor-free row labels, and a zero-affected plan
 *    blocking Apply, from one typed count op plus one bounded example read.
 *    The affected predicate's SQL literal is `edit/repair/preview-sql.test.ts`'s
 *    claim; that the count is a typed op and never `engine/query` is
 *    `edit/repair/reader.test.ts`'s.
 * 4. **Apply** — one history entry, one undo step, one redo, published from the
 *    previewed plan — and a slower earlier read never becomes the published
 *    plan (U3 at the surface; the generation guard is
 *    `edit/repair/useRepairPreview.test.tsx`'s, the cursor copy is
 *    `App.history-shortcut.test.tsx`'s).
 * 5. **Revision staleness at the surface** — a real history activation after
 *    the preview disables Apply with the honest sentence, and a re-preview
 *    clears it (the rule is `edit/repair/useRepairPreview.test.tsx` plus
 *    `sessions/useEditingSession.repair.test.tsx`).
 * 6. **Whole-effective scope** — a real grid re-sort cannot invalidate the
 *    plan: the example read carries the plan's one clause and nothing else
 *    (the tag carrying no viewport state is `edit/repair/capture.test.ts`'s, and
 *    the pre-apply envelope refusal is `edit/repair/budget.test.ts`'s).
 *
 * Copy is asserted as independent literals (never imported from `repair/copy`).
 */

const SCOPE =
  'This repair reads the whole column: every row in the session, including rows the grid is filtering out. Sorting, filtering and paging never change what it reaches. Nothing is applied until you choose Apply repair.'

const ENTRY = 'Repair a column…'
const STALE =
  'This preview is out of date: an edit, an undo or a different file version landed after it was read. Preview again before applying — nothing was applied.'

const SCHEMA = [
  { name: 'id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
  { name: 'income', type: 'BIGINT' },
]

interface CountCall {
  /** The typed count op's request payload: the plan, as data. */
  readonly plan: {
    readonly column: string
    readonly trim?: string
    readonly pairs: readonly (readonly [string, string])[]
  }
  release: () => void
}

interface ExampleCall {
  readonly columns: readonly string[] | undefined
  readonly endRow: number | undefined
  readonly filters: readonly { readonly column: string; readonly predicate: string }[] | undefined
  readonly includeRowIds: boolean | undefined
}

interface VirtualItem {
  index: number
  key: string
  start: number
  size: number
}

const h = vi.hoisted(() => ({
  rows: [{ index: 0, key: '0', start: 0, size: 28 }] as VirtualItem[],
  rowCount: 5,
  /** The affected count the fake count scan answers (per call, in order). */
  affectedQueue: [] as number[],
  affected: 0,
  /** When true, a count scan is held until the test releases it. */
  gateCounts: false,
  countCalls: [] as CountCall[],
  exampleCalls: [] as ExampleCall[],
  exampleRows: [] as { rowId: string; value: string }[],
  nextTableId: 1,
  events: [] as string[],
}))

function fakeBatch(): ArrowTableLike {
  const cells = SCHEMA.map((_column, index) => ({ get: () => (index === 0 ? 1 : 'x') }))
  return {
    numRows: 1,
    numCols: cells.length,
    getChildAt: (index: number) => cells[index] ?? null,
  }
}

/** The bounded example window: `assay_row_id` first, then the value. */
function exampleBatch(rows: readonly { rowId: string; value: string }[]): ArrowTableLike {
  const ids = rows.map((row) => row.rowId)
  const values = rows.map((row) => row.value)
  return {
    numRows: rows.length,
    numCols: 2,
    getChildAt: (index: number) => {
      const source = index === 0 ? ids : values
      return { get: (rowIndex: number) => source[rowIndex] ?? null }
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
      const file = new File(['id,country,income\n1,SG,52000\n'], 'customers.csv')
      return { source: { getFile: async () => file } }
    },
  }
})

vi.mock('./sessions/session-reset', () => ({
  useDatasetSession: () => {
    const session = {
      tokenRef: { current: 1 },
      beginSession: () => ({ token: 1, faults: [] }),
      registerReset: () => () => {},
    }
    return session
  },
}))

vi.mock('./lib/engine', () => {
  const engineClient = {
    open: async () => {
      const id = `t${String(h.nextTableId)}`
      h.nextTableId += 1
      return { kind: 'table', id }
    },
    // B1/ENG-2: the repair count is a typed op, so a repair never takes this
    // path; `edit/repair/reader.test.ts` pins the request type it uses instead.
    query: (): Promise<{ batch: ArrowTableLike; hasMore: boolean }> =>
      Promise.resolve({ batch: fakeBatch(), hasMore: false }),
    repairPreviewCount: (
      _handle: unknown,
      _overlay: unknown,
      plan: CountCall['plan'],
    ): Promise<number> => {
      const next = h.affectedQueue.shift()
      const value = next ?? h.affected
      const call: CountCall = { plan, release: () => {} }
      if (!h.gateCounts) {
        h.countCalls.push(call)
        return Promise.resolve(value)
      }
      // Held: the test settles this scan by index.
      return new Promise((resolve) => {
        call.release = () => {
          resolve(value)
        }
        h.countCalls.push(call)
      })
    },
    schema: async () => SCHEMA,
    rowCount: async () => h.rowCount,
    fetchRange: async () => ({ batch: fakeBatch(), hasMore: false }),
    overlaySchema: async () => SCHEMA,
    overlayRowCount: async () => h.rowCount,
    fetchOverlayRange: async (
      _handle: unknown,
      _overlay: unknown,
      window: ExampleCall,
    ): Promise<{ batch: ArrowTableLike; hasMore: boolean }> => {
      // The repair's example read is the only one carrying filters.
      if (window.filters === undefined) return { batch: fakeBatch(), hasMore: false }
      h.exampleCalls.push({
        columns: window.columns,
        endRow: window.endRow,
        filters: window.filters,
        includeRowIds: window.includeRowIds,
      })
      return { batch: exampleBatch(h.exampleRows), hasMore: false }
    },
    overlayCastCheck: async () => ({ hasNonConvertibleValues: false }),
    exportView: async () => ({ path: 'p', format: 'csv', rowCount: 0, bytes: 0 }),
    dispose: async () => undefined,
    csvPreview: async () => null,
  }
  return { engineClient }
})

vi.mock('./profile/ProfilePanel', () => ({ ProfilePanel: () => null }))

function fakeRuntime(): Record<string, unknown> {
  return {
    surface: 'web',
    hardOff: false,
    endpointConfigured: false,
    emit: (name: string) => {
      h.events.push(name)
    },
    flush: async () => undefined,
    getPreference: () => 'off',
    setPreference: () => undefined,
    isEnabledNow: () => false,
    shouldShowDisclosure: () => false,
    markDisclosureShown: () => undefined,
    dispose: () => undefined,
  }
}

beforeEach(() => {
  h.rows = [{ index: 0, key: '0', start: 0, size: 28 }]
  h.rowCount = 5
  h.affectedQueue = []
  h.affected = 0
  h.gateCounts = false
  h.countCalls = []
  h.exampleCalls = []
  h.exampleRows = []
  h.nextTableId = 1
  h.events = []
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function waitForReady(): Promise<void> {
  await waitFor(
    () => {
      expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    },
    { timeout: 5000 },
  )
}

/** Open the fixture and reveal the Editing section (which owns the entry). */
async function openAndRevealEditing(): Promise<void> {
  render(<App telemetry={fakeRuntime() as never} />)
  await waitFor(() => {
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')
  })
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await waitForReady()
  const toggle = screen.getByTestId('section-toggle-editing')
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    await act(async () => {
      fireEvent.click(toggle)
    })
  }
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
}

async function openDialog(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('repair-open'))
  })
  await screen.findByTestId('repair')
}

async function authorPlan(input: {
  column: string
  mapping: string
  trim?: 'none' | 'default'
}): Promise<void> {
  await act(async () => {
    fireEvent.change(screen.getByTestId('repair-column'), { target: { value: input.column } })
  })
  if (input.trim === 'default') {
    await act(async () => {
      fireEvent.change(screen.getByTestId('repair-trim-mode'), { target: { value: 'default' } })
    })
  }
  await act(async () => {
    fireEvent.change(screen.getByTestId('repair-mapping'), { target: { value: input.mapping } })
  })
}

async function runPreview(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('repair-preview'))
  })
  await waitFor(() => {
    const ready =
      screen.queryByTestId('repair-count-affected') !== null ||
      screen.queryByTestId('repair-preview-failed') !== null
    expect(ready).toBe(true)
  })
}

function text(testId: string): string {
  return screen.getByTestId(testId).textContent ?? ''
}

/**
 * The three capture refusals a draft can raise before any read. The sentences
 * they render are the owning suites' claims (`refusal.test.ts` for the domain's
 * typed refusal — the non-text column is a BIGINT here — and `plan.test.ts` for
 * the two authoring refusals); this level pins that the surface shows a refusal
 * and reads nothing.
 */
const CAPTURE_REFUSALS = [
  { name: 'a non-text column', column: 'income', mapping: 'a => b' },
  { name: 'a malformed mapping line', column: 'country', mapping: 'no arrow here' },
  {
    name: 'a repeated left-hand value',
    column: 'country',
    mapping: 'SG => Singapore\nSG => Singapura',
  },
] as const

describe('repair — the entry, and capture refusals landing without a read', () => {
  it('offers the entry in the editing surface and states the whole-column scope', async () => {
    await openAndRevealEditing()
    expect(screen.getByTestId('repair-open').textContent).toBe(ENTRY)
    await openDialog()
    expect(text('repair-scope')).toBe(SCOPE)
    // Nothing has been read to open the surface.
    expect(h.countCalls).toHaveLength(0)
    expect(h.exampleCalls).toHaveLength(0)
  })

  it.each(CAPTURE_REFUSALS)(
    'refuses $name and never calls the engine',
    async ({ column, mapping }) => {
      await openAndRevealEditing()
      await openDialog()
      await authorPlan({ column, mapping })

      // A refusal is rendered (the sentence is the domain's / the parser's)…
      expect(text('repair-refusal')).not.toBe('')
      const preview = screen.getByTestId('repair-preview')
      expect(preview).toHaveProperty('disabled', true)

      await act(async () => {
        fireEvent.click(preview)
      })
      // …and no count scan, no example read happened: the fold decided.
      expect(h.countCalls).toHaveLength(0)
      expect(h.exampleCalls).toHaveLength(0)
    },
  )
})

/**
 * The preview's three rows. `check` carries what only the rendered surface can
 * show for that row; the shared tail (one typed count op, one example read, the
 * affected count) is asserted once by the test body.
 */
interface PreviewRow {
  readonly name: string
  readonly affected: number
  readonly mapping: string
  readonly trim?: 'default'
  readonly exampleRows: readonly { readonly rowId: string; readonly value: string }[]
  readonly check: () => void
}

const PREVIEW_ROWS: readonly PreviewRow[] = [
  {
    name: 'shows every changed row and the whole-column counts',
    affected: 2,
    mapping: 'SG => Singapore',
    trim: 'default',
    exampleRows: [
      { rowId: 'base:fv-11-1200#0', value: 'SG' },
      { rowId: 'base:fv-11-1200#2', value: ' SG ' },
    ],
    check: () => {
      expect(text('repair-count-scanned')).toBe('5')
      expect(text('repair-count-unaffected')).toBe('3')
      expect(text('repair-count-note')).toBe(
        'Counted over the whole column in one pass. Grid filters and sorting do not narrow these numbers.',
      )
      // Both changed rows are shown, so the cap sentence says "all".
      expect(text('repair-example-cap')).toBe('All 2 changed rows are shown.')

      const rows = screen.getAllByTestId('repair-example')
      expect(rows).toHaveLength(2)
      // Row labels are the anchor-free grammar: never the opaque host anchors.
      expect(screen.getAllByTestId('repair-example-row').map((cell) => cell.textContent)).toEqual([
        'base #0',
        'base #2',
      ])
      // The text is the stored text, whitespace included, and the after side is
      // the repair's own projection of the before value.
      expect(
        screen.getAllByTestId('repair-example-before').map((cell) => cell.textContent),
      ).toEqual(['SG', ' SG '])
      expect(screen.getAllByTestId('repair-example-after').map((cell) => cell.textContent)).toEqual(
        ['Singapore', 'Singapore'],
      )
      expect(screen.getByTestId('repair-apply')).toHaveProperty('disabled', false)
    },
  },
  {
    name: 'states "the first N of K" when more rows change than are shown',
    affected: 13,
    mapping: 'SG => Singapore',
    exampleRows: Array.from({ length: 10 }, (_, index) => ({
      rowId: `base:fv-11-1200#${String(index)}`,
      value: 'SG',
    })),
    check: () => {
      expect(text('repair-count-unaffected')).toBe('0')
      expect(text('repair-example-cap')).toBe('Showing the first 10 of 13 changed rows.')
      expect(screen.getAllByTestId('repair-example')).toHaveLength(10)
      expect(screen.getByTestId('repair-apply')).toHaveProperty('disabled', false)
    },
  },
  {
    name: 'blocks Apply when nothing changes',
    affected: 0,
    mapping: 'ZZ => nothing',
    exampleRows: [],
    check: () => {
      expect(text('repair-count-unaffected')).toBe('5')
      // The zero-affected gate itself is `useRepairPreview.test.tsx`'s rule and
      // the commit-side refusal is `useEditingSession.repair.test.tsx`'s; here
      // the surface must show the block and append nothing.
      expect(screen.getByTestId('repair-apply')).toHaveProperty('disabled', true)
      expect(text('repair-apply-blocked')).not.toBe('')
      expect(text('repair-examples-none')).toBe(
        'No row changes under this plan, so there is nothing to show.',
      )
      expect(screen.getByTestId('history-empty')).toBeTruthy()
    },
  },
]

describe('repair — the preview: complete counts, a stated cap, before/after pairs', () => {
  it.each(PREVIEW_ROWS)('$name', async (row) => {
    h.affectedQueue = [row.affected]
    h.exampleRows = [...row.exampleRows]
    await openAndRevealEditing()
    await openDialog()
    await authorPlan({
      column: 'country',
      mapping: row.mapping,
      ...(row.trim === undefined ? {} : { trim: row.trim }),
    })
    await runPreview()

    // One typed count op and one bounded example read per preview (the op TYPE
    // and its window parameters are `reader.test.ts`'s claim).
    expect(h.countCalls).toHaveLength(1)
    expect(h.exampleCalls).toHaveLength(1)
    expect(text('repair-count-affected')).toBe(String(row.affected))
    row.check()
  })
})

/**
 * The two Apply rows: a plan previewed once, and a plan whose earlier read
 * settles last. `drive` authors the plan and settles the read(s); the shared
 * tail asserts the single publication, the plan-shape description and the one
 * undo/redo step.
 */
interface ApplyRow {
  readonly name: string
  readonly description: string
  drive(): Promise<void>
}

const APPLY_ROWS: readonly ApplyRow[] = [
  {
    name: 'a fresh preview',
    description: 'repair column "country" (1 mapping pairs)',
    async drive() {
      h.affectedQueue = [2]
      h.exampleRows = [{ rowId: 'base:fv-11-1200#0', value: 'SG' }]
      await authorPlan({ column: 'country', mapping: 'SG => Singapore' })
      await runPreview()
    },
  },
  {
    name: 'a superseded earlier read, which publishes the NEWER plan',
    description: 'repair column "country" (2 mapping pairs)',
    async drive() {
      // Preview 1 answers 2 affected rows, preview 2 answers 13 — the reads are
      // held so the test controls their order.
      h.gateCounts = true
      h.affectedQueue = [2, 13]
      h.exampleRows = [{ rowId: 'base:fv-11-1200#0', value: 'SG' }]

      await authorPlan({ column: 'country', mapping: 'SG => Singapore' })
      await act(async () => {
        fireEvent.click(screen.getByTestId('repair-preview'))
      })
      await authorPlan({ column: 'country', mapping: 'SG => Singapore\nUS => United States' })
      await act(async () => {
        fireEvent.click(screen.getByTestId('repair-preview'))
      })
      expect(h.countCalls).toHaveLength(2)

      // The NEWER read settles first, then the older one arrives late.
      await act(async () => {
        h.countCalls[1]?.release()
      })
      await waitFor(() => {
        expect(screen.queryByTestId('repair-count-affected')).not.toBeNull()
      })
      expect(text('repair-count-affected')).toBe('13')
      await act(async () => {
        h.countCalls[0]?.release()
      })
      // The late result neither overwrote the counts nor the previewed plan.
      expect(text('repair-count-affected')).toBe('13')
    },
  },
]

describe('repair — Apply publishes one plan as one history entry', () => {
  it.each(APPLY_ROWS)('publishes $name exactly once and undoes it in one step', async (row) => {
    await openAndRevealEditing()
    await openDialog()
    await row.drive()

    await act(async () => {
      fireEvent.click(screen.getByTestId('repair-apply'))
    })
    // The surface closes with the publication it made.
    await waitFor(() => {
      expect(screen.queryByTestId('repair')).toBeNull()
    })

    expect(screen.getAllByTestId('history-item')).toHaveLength(1)
    // Plan shape only: the column and the pair count, never a mapping entry
    // (ADR 0025 / `describeOp`).
    expect(text('history-description')).toBe(row.description)
    expect(text('pending-changes')).toContain('1 column repair')

    // One undo step takes the whole repair out of the active prefix; the entry
    // stays in the log as the redo tail (a cursor move, never an inverse).
    await act(async () => {
      fireEvent.click(screen.getByTestId('history-undo'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('history-item').getAttribute('data-applied')).toBe('false')
    })

    await act(async () => {
      fireEvent.click(screen.getByTestId('history-redo'))
    })
    await waitFor(() => {
      expect(screen.getByTestId('history-item').getAttribute('data-applied')).toBe('true')
    })
  })
})

describe('repair — a revision change marks the held preview stale at the surface', () => {
  /**
   * Gap: a TRUE session replacement (a new dataset/file version) is unpinned at
   * this level — the fixture's `registerReset` is a no-op and its mocked session
   * object changes identity on every render, so neither a reset nor an anchor
   * change can be expressed here. This test is therefore the *revision* half of
   * the U2 rule: a history activation after the preview. The session half lives
   * in `sessions/useEditingSession.repair.test.tsx`.
   */
  it('marks a held preview stale after a real edit, and a re-preview clears it', async () => {
    h.affectedQueue = [2, 2]
    h.exampleRows = [{ rowId: 'base:fv-11-1200#0', value: 'SG' }]
    await openAndRevealEditing()
    await openDialog()
    await authorPlan({ column: 'country', mapping: 'SG => Singapore' })
    await runPreview()
    expect(screen.getByTestId('repair-apply')).toHaveProperty('disabled', false)
    // Control: an untouched session shows no stale note.
    expect(screen.queryByTestId('repair-preview-stale')).toBeNull()

    // A real history change now lands (a row insert through the editing
    // toolbar). The preview's captured revision is no longer the live one, so
    // the surface must mark it and refuse to apply it — the cast-path
    // stale-at-render rule, applied to the repair.
    await act(async () => {
      fireEvent.click(screen.getByTestId('edit-insert-row'))
    })
    await waitFor(() => {
      expect(screen.getAllByTestId('history-item')).toHaveLength(1)
    })
    expect(text('repair-preview-stale')).toBe(STALE)
    expect(screen.getByTestId('repair-apply')).toHaveProperty('disabled', true)
    expect(text('repair-apply-blocked')).toBe(STALE)

    // The honest exit: preview again. A fresh capture is not stale.
    await runPreview()
    expect(screen.queryByTestId('repair-preview-stale')).toBeNull()
    expect(screen.getByTestId('repair-apply')).toHaveProperty('disabled', false)
  })
})

describe('repair — whole-effective scope: a grid re-sort never invalidates', () => {
  it('keeps the plan and its preview when the grid is re-sorted', async () => {
    h.affectedQueue = [2]
    h.exampleRows = [{ rowId: 'base:fv-11-1200#0', value: 'SG' }]
    await openAndRevealEditing()

    // Re-sort the grid BEFORE authoring: the plan must not capture the sort,
    // so the preview is still the whole-column truth.
    const sortToggle = document.querySelector<HTMLElement>(
      '[data-testid="grid-sort-toggle"][data-col-name="country"]',
    )
    expect(sortToggle).not.toBeNull()
    await act(async () => {
      sortToggle?.click()
    })

    await openDialog()
    await authorPlan({ column: 'country', mapping: 'SG => Singapore' })
    await runPreview()
    // The counts are the preview test's claim; what this level adds is that a
    // REAL re-sort click cannot make the held preview stale.
    expect(screen.queryByTestId('repair-preview-stale')).toBeNull()
    // The example read carried no grid sort/filter — it is the plan's predicate
    // and nothing else.
    expect(h.exampleCalls).toHaveLength(1)
    expect(h.exampleCalls[0]?.filters).toHaveLength(1)
    expect(screen.getByTestId('repair-apply')).toHaveProperty('disabled', false)
  })
})
