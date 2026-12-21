// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FilterApplyError, GridViewportModel } from '@assay/grid'
import { App } from './App'
import { FILTER_RELOAD_FAILED_MESSAGE, FILTER_RESTORE_FAILED_MESSAGE } from './grid/filter-failure'
import type { ArrowTableLike } from './grid/provider'

/**
 * ug-16 click-to-act wiring pins through the REAL App composition root with
 * only the picker/engine boundaries faked (the `App.profile-honesty` posture).
 * The real `ProfilePanel` is loaded through `preloadBottomPanels`, so these
 * tests prove the whole bridge: profile click → resolve base name against the
 * active ops + effective schema → compile with the grid builder → the EXACT
 * predicate handed to `GridViewportModel.setFilters`, or a readable refusal
 * with no filter and no engine call.
 *
 * Copy ownership: the refusal sentences and the builder's rejections are
 * byte-pinned by `profile/filter-action.test.ts` / `grid/filter-builder.test.ts`,
 * so this file asserts the *wiring* (which refusal class, no filter, no engine
 * call) and only the fragments that distinguish those classes.
 *
 * Folded (test-audit): the applied-predicate rows (FG1), the refusal rows
 * (FG2), the refusal-clearing rows (FG4) and the phase-recovery rows are
 * `it.each` tables. The `stagedCount` prop wiring keeps a presence-based
 * assertion (see FOLD FG2), since its sentence is owned by the panel's own
 * view-copy tests.
 */

const FAKE_SCHEMA: readonly { name: string; type: string }[] = [
  { name: 'id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
  { name: 'income', type: 'BIGINT' },
]

const FAKE_PROFILE = {
  rowCount: 1,
  columns: [
    {
      name: 'country',
      type: 'VARCHAR',
      kind: 'categorical' as const,
      nullCount: 0,
      distinctCount: 2,
      categorical: {
        topK: [
          { value: 'SG', count: 1 },
          { value: 'US', count: 1 },
        ],
      },
    },
    {
      name: 'income',
      type: 'BIGINT',
      kind: 'numeric' as const,
      nullCount: 1,
      distinctCount: 0,
      numeric: {
        min: null,
        max: null,
        mean: null,
        stddev: null,
        quantiles: { p50: null, p90: null, p95: null, p99: null },
      },
    },
  ],
}

const h = vi.hoisted(() => ({
  profile: vi.fn(),
  /** Filters carried by each `overlayRowCount` request (the engine's view). */
  filterRequests: [] as (readonly { column: string; predicate: string }[] | undefined)[],
  /** Rows the filtered view reports (zero-row honest empty state). */
  filteredRows: 1,
  /** One-shot: the next filtered count rejects (engine rejection + rollback). */
  failFilteredCountOnce: false,
  /*
   * Round 2: a controllable in-flight apply. While armed, the NEXT filtered
   * count awaits this gate, so the test decides exactly when an apply settles
   * (no timers, no retry loops).
   */
  deferredFilterFailure: null as Promise<never> | null,
  /** Per-open handle sequence: makes a re-open a genuinely new dataset. */
  openCount: 0,
}))

function fakeBaseBatch(): ArrowTableLike {
  const columns = [{ get: () => 1 }, { get: () => 'SG' }, { get: () => 52000 }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

function fakeOverlayBatch(columnCount: number, numRows: number): ArrowTableLike {
  const columns = [
    { get: () => 'base:fv-1:0' },
    ...Array.from({ length: columnCount }, () => ({ get: () => null })),
  ]
  return {
    numRows,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } }> => ({
    source: { getFile: async () => new File(['id\n1\n'], 'ug16.jsonl') },
  }),
}))

vi.mock('./lib/engine', () => {
  interface OverlayOp {
    readonly kind: string
    readonly from?: string
    readonly to?: string
    readonly column?: string
    readonly targetType?: string
  }
  interface Overlay {
    readonly base: unknown
    readonly ops?: readonly OverlayOp[]
  }
  /** Enough of the schema fold for the rename/cast assertions. */
  function effectiveSchema(overlay: Overlay): { name: string; type: string }[] {
    let columns = FAKE_SCHEMA.map((column) => ({ ...column }))
    for (const op of overlay.ops ?? []) {
      if (op.kind === 'column-rename' && op.from !== undefined && op.to !== undefined) {
        columns = columns.map((column) =>
          column.name === op.from ? { name: op.to as string, type: column.type } : column,
        )
      } else if (
        op.kind === 'column-cast' &&
        op.column !== undefined &&
        op.targetType !== undefined
      ) {
        columns = columns.map((column) =>
          column.name === op.column ? { name: column.name, type: op.targetType as string } : column,
        )
      }
    }
    return columns
  }
  interface CountOptions {
    readonly filters?: readonly { column: string; predicate: string }[]
  }
  return {
    engineClient: {
      // Each open is a distinct dataset session (a distinct table id): the
      // round-2 identity pins need a re-open to be observably a new model.
      open: async () => ({ kind: 'table' as const, id: `t${++h.openCount}` }),
      schema: async () => FAKE_SCHEMA,
      rowCount: async () => 1,
      fetchRange: async () => ({ batch: fakeBaseBatch(), hasMore: false }),
      overlaySchema: async (_handle: unknown, overlay: Overlay) => effectiveSchema(overlay),
      overlayRowCount: async (_handle: unknown, _overlay: Overlay, options?: CountOptions) => {
        h.filterRequests.push(options?.filters)
        if (options?.filters !== undefined) {
          if (h.deferredFilterFailure !== null) {
            const gate = h.deferredFilterFailure
            h.deferredFilterFailure = null
            await gate
          }
          if (h.failFilteredCountOnce) {
            h.failFilteredCountOnce = false
            throw new Error('engine unavailable')
          }
        }
        return options?.filters === undefined ? 1 : h.filteredRows
      },
      overlayCastCheck: async () => ({ hasNonConvertibleValues: false }),
      fetchOverlayRange: async (_handle: unknown, overlay: Overlay, request?: CountOptions) => ({
        batch: fakeOverlayBatch(
          effectiveSchema(overlay).length,
          request?.filters === undefined ? 1 : h.filteredRows,
        ),
        hasMore: false,
      }),
      profile: h.profile,
    },
  }
})

afterEach(cleanup)
beforeEach(() => {
  h.profile.mockReset()
  h.profile.mockResolvedValue(FAKE_PROFILE)
  h.filterRequests.length = 0
  h.filteredRows = 1
  h.failFilteredCountOnce = false
  h.deferredFilterFailure = null
  h.openCount = 0
})

async function openFixture(): Promise<void> {
  render(<App />)
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
  expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
}

/**
 * WF-06 (amendment A1, setup only): a replacement adopted from a clean session
 * no longer unmounts the ready subtree, so the Profile panel's own disclosure
 * state SURVIVES the adoption (session preservation). The helper therefore
 * expands only when the panel is collapsed — a blanket click would now collapse
 * an already-expanded panel. Assertions are unchanged.
 */
function expandProfile(): void {
  const toggle = screen.getByTestId('profile-toggle')
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
}

async function computeProfile(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('profile-run'))
  })
  await screen.findByTestId('profile-rowcount')
}

async function renameColumn(from: string, to: string): Promise<void> {
  const panel = within(screen.getByTestId('schema-panel'))
  await act(async () => {
    fireEvent.click(panel.getByRole('button', { name: `Rename column ${from}` }))
  })
  const input = panel.getByTestId('column-rename-input')
  await act(async () => {
    fireEvent.change(input, { target: { value: to } })
    fireEvent.keyDown(input, { key: 'Enter' })
  })
}

async function castColumn(column: string, target: string): Promise<void> {
  const panel = within(screen.getByTestId('schema-panel'))
  await act(async () => {
    fireEvent.click(panel.getByRole('button', { name: `Cast column ${column}` }))
  })
  await act(async () => {
    fireEvent.change(panel.getByTestId('column-cast-select'), { target: { value: target } })
  })
  await act(async () => {
    fireEvent.click(panel.getByTestId('column-cast-commit'))
  })
}

/**
 * Round 2: arm a controllable in-flight apply. The next FILTERED row count
 * parks on this gate, so the test — not a timer — decides when the apply
 * settles. `reject()` settles it as an engine rejection (the rejection reaches
 * `model.setFilters`, exactly like a real failed refresh).
 */
function armDeferredFilterFailure(): { readonly reject: () => void } {
  let rejectDeferred: ((error: Error) => void) | null = null
  h.deferredFilterFailure = new Promise<never>((_resolve, reject) => {
    rejectDeferred = reject
  })
  return {
    reject: () => {
      if (rejectDeferred !== null) rejectDeferred(new Error('engine unavailable'))
    },
  }
}

/**
 * Drain the bridge + model promise chains after a deferred settle. A fixed
 * number of microtask ticks is deterministic (every await in the chain is a
 * resolved-promise hop; no timers, no retries).
 */
async function flushAsync(ticks = 32): Promise<void> {
  await act(async () => {
    for (let index = 0; index < ticks; index += 1) await Promise.resolve()
  })
}

/** Re-open (a genuinely new dataset session: handle `t2`, new model). */
async function reopenFixture(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await waitFor(() => {
    expect(h.openCount).toBe(2)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
  })
}

function nullCountButton(column: string): HTMLElement {
  return within(
    screen
      .getByTestId('profile-panel')
      .querySelector<HTMLElement>(
        `[data-testid="profile-column"][data-col-name="${column}"]`,
      ) as HTMLElement,
  ).getByRole('button', { name: `Filter ${column} where null` })
}

function filteredRequests(): (readonly { column: string; predicate: string }[])[] {
  return h.filterRequests.filter(
    (list): list is readonly { column: string; predicate: string }[] => list !== undefined,
  )
}

function topKButton(column: string, value: string): HTMLElement {
  return within(
    screen
      .getByTestId('profile-panel')
      .querySelector<HTMLElement>(
        `[data-testid="profile-column"][data-col-name="${column}"]`,
      ) as HTMLElement,
  ).getByRole('button', { name: `Filter ${column} to ${value}` })
}

/** Click a top-k value / null-count control, letting the apply settle. */
async function clickFilter(control: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(control)
  })
}

/** Open the fixture's profile panel and compute the profile. */
async function readyProfile(): Promise<void> {
  await openFixture()
  expandProfile()
  await computeProfile()
}

/**
 * FG1 — a resolved click compiles with the existing builder and hands the
 * EXACT predicate to `setFilters`; the engine/provider is then asked to count
 * under the same list. One row per intent kind.
 */
describe('ug-16 — profile click applies the builder-compiled predicate', () => {
  interface ApplyRow {
    readonly name: string
    readonly control: () => HTMLElement
    readonly filters: readonly { column: string; predicate: string }[]
  }

  const rows: readonly ApplyRow[] = [
    {
      name: "a top-k value click (= 'SG' on the resolved column)",
      control: () => topKButton('country', 'SG'),
      filters: [{ column: 'country', predicate: "= 'SG'" }],
    },
    {
      name: 'a null-count click (IS NULL)',
      control: () => nullCountButton('income'),
      filters: [{ column: 'income', predicate: 'IS NULL' }],
    },
  ]

  it.each(rows)('applies $name', async (row) => {
    const setFilters = vi.spyOn(GridViewportModel.prototype, 'setFilters')
    try {
      await readyProfile()

      await clickFilter(row.control())

      expect(setFilters).toHaveBeenCalledTimes(1)
      expect(setFilters.mock.calls[0]?.[0]).toEqual(row.filters)
      // The same predicate is what the engine/provider is asked to count under.
      expect(h.filterRequests.at(-1)).toEqual(row.filters)
      expect(screen.queryByTestId('profile-filter-refusal')).toBeNull()
      expect(screen.queryByTestId('profile-filter-error')).toBeNull()
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('keeps the existing empty state when the resolved filter matches zero rows', async () => {
    h.filteredRows = 0
    await readyProfile()
    expect(h.profile).toHaveBeenCalledTimes(1)

    await clickFilter(topKButton('country', 'SG'))

    // The honest existing empty state only: zero total, no rows, no new copy,
    // no fallback, and no re-profile.
    expect(screen.getByTestId('grid-total-rows').textContent).toBe('0')
    expect(screen.queryAllByTestId('grid-row')).toHaveLength(0)
    expect(screen.queryByTestId('profile-filter-refusal')).toBeNull()
    expect(screen.queryByTestId('profile-filter-error')).toBeNull()
    expect(screen.getByTestId('profile-section').getAttribute('data-state')).toBe('done')
    expect(h.profile).toHaveBeenCalledTimes(1)
  })
})

/**
 * FG2 — base-derived statistics refuse rather than remap. A refused click
 * changes no filter state and makes no engine call; the only difference between
 * the rows is WHICH refusal class it is (a rename to the current name, a chained
 * rename's CURRENT name, or the builder's own type rejection).
 *
 * The unresolved/dropped-column refusal has no row here on purpose: the App
 * harness cannot produce it. There is no column-drop affordance in the edit
 * vocabulary (renames and casts re-key the column, they never remove it), so a
 * profile column always resolves to itself or to a rename target. That class is
 * pinned where it can be built — `profile/filter-action.test.ts`.
 */
describe('ug-16 — base-derived stats refuse rather than remap', () => {
  interface RefusalRow {
    readonly name: string
    /** Stage the edits that make the click refuse. */
    readonly stage: () => Promise<void>
    /** The fragment that identifies the refusal class. */
    readonly message: readonly string[]
  }

  const rows: readonly RefusalRow[] = [
    {
      name: 'a renamed column, naming the current name',
      stage: async () => {
        await renameColumn('country', 'nation')
      },
      message: ['"nation"'],
    },
    {
      name: 'a chained rename, naming the CURRENT name',
      stage: async () => {
        await renameColumn('country', 'nation')
        await renameColumn('nation', 'land')
      },
      message: ['"land"'],
    },
    {
      name: 'a cast type mismatch, with the builder message',
      stage: async () => {
        // The base profile's top-k value is a string; the edited view casts the
        // column to BIGINT. The builder must reject — never coerce, never remap.
        await castColumn('country', 'BIGINT')
      },
      message: ['not a number'],
    },
  ]

  it.each(rows)('refuses $name and applies no filter', async (row) => {
    const setFilters = vi.spyOn(GridViewportModel.prototype, 'setFilters')
    try {
      await readyProfile()
      await row.stage()

      await clickFilter(topKButton('country', 'SG'))

      // The safety property comes first: a mutant that applies the base-name
      // filter fails here, not on the message.
      expect(setFilters).not.toHaveBeenCalled()
      expect(filteredRequests()).toHaveLength(0)
      expect(screen.queryAllByTestId('filter-chip')).toHaveLength(0)

      const refusal = screen.getByTestId('profile-filter-refusal')
      expect(refusal.getAttribute('role')).toBe('status')
      for (const fragment of row.message) {
        expect(refusal.textContent).toContain(fragment)
      }

      // REVERSE HAZARD (kept deliberately): this is the only App-level
      // assertion of the `stagedCount` prop. The sentence bytes are owned by
      // `profile/view-copy.test.ts` + `ProfilePanel.honesty.test.tsx`, so the
      // check is presence-based — both surfaces render only when App passes a
      // NON-ZERO `activeOps(history).length`, which is the wiring under test.
      expect(screen.getByTestId('profile-staged-note')).toBeTruthy()
      expect(screen.getByTestId('profile-run-other')).toBeTruthy()
    } finally {
      vi.restoreAllMocks()
    }
  })

  /**
   * FG4 — feedback lifetime, one row per clearing move. Each row stages a
   * VISIBLE refusal first, so a cleared refusal can never be confused with one
   * that was never raised. (The full sentences are not re-pinned here; FG2 and
   * `profile/filter-action.test.ts` own the classes.)
   */
  interface ClearRow {
    readonly name: string
    /** End with a visible refusal. */
    readonly arrange: () => Promise<void>
    /** The clearing move. */
    readonly move: () => Promise<void>
    /** True when the clearing move is a fresh click that resolves and applies. */
    readonly applies: boolean
  }

  const twoRenames = async (): Promise<void> => {
    await renameColumn('country', 'nation')
    await renameColumn('nation', 'land')
  }
  const clickCountry = async (): Promise<void> => {
    await clickFilter(topKButton('country', 'SG'))
  }
  const undo = async (): Promise<void> => {
    await act(async () => {
      fireEvent.click(screen.getByTestId('history-undo'))
    })
  }
  const redo = async (): Promise<void> => {
    await act(async () => {
      fireEvent.click(screen.getByTestId('history-redo'))
    })
  }

  const clearRows: readonly ClearRow[] = [
    {
      name: 'a redo move',
      arrange: async () => {
        await twoRenames()
        await undo()
        await clickCountry()
      },
      move: redo,
      applies: false,
    },
    {
      name: 'an undo move',
      arrange: async () => {
        await twoRenames()
        await undo()
        await clickCountry()
        await redo()
        await clickCountry()
      },
      move: undo,
      applies: false,
    },
    {
      name: 'the next click once the rename is undone',
      arrange: async () => {
        await renameColumn('country', 'nation')
        await clickCountry()
      },
      move: async () => {
        await undo()
        await clickCountry()
      },
      applies: true,
    },
  ]

  it.each(clearRows)('clears the refusal on $name', async (row) => {
    const setFilters = vi.spyOn(GridViewportModel.prototype, 'setFilters')
    try {
      await readyProfile()
      await row.arrange()

      expect(screen.getByTestId('profile-filter-refusal')).toBeTruthy()
      expect(setFilters).not.toHaveBeenCalled()

      await row.move()

      expect(screen.queryByTestId('profile-filter-refusal')).toBeNull()
      if (row.applies) {
        // The refusal never sticks: once the column resolves again, the click
        // applies the builder-compiled predicate like any other.
        expect(setFilters).toHaveBeenCalledTimes(1)
        expect(setFilters.mock.calls[0]?.[0]).toEqual([{ column: 'country', predicate: "= 'SG'" }])
      } else {
        expect(setFilters).not.toHaveBeenCalled()
      }
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('keeps the accepted filters and reports the reload failure when the view cannot reload (C02b)', async () => {
    const setFilters = vi.spyOn(GridViewportModel.prototype, 'setFilters')
    // The provider accepts the list; the FOLLOWING filtered count fails — C01
    // case (b), accepted-reload-failed.
    h.failFilteredCountOnce = true
    await readyProfile()

    await clickFilter(topKButton('country', 'SG'))

    // Exactly one attempt: the model owns the transaction and its single
    // restoration attempt (C01 §7), so the bridge issues no compensating
    // `setFilters(previous)`.
    expect(setFilters).toHaveBeenCalledTimes(1)
    expect(setFilters.mock.calls[0]?.[0]).toEqual([{ column: 'country', predicate: "= 'SG'" }])
    const model = setFilters.mock.instances[0] as GridViewportModel
    // The list was applied and published; only the view failed to reload, so
    // the copy may not claim a rollback and the chips stay.
    expect(model.filters).toEqual([{ column: 'country', predicate: "= 'SG'" }])
    expect(model.filtersUnknown).toBe(false)
    expect(model.reloadError).not.toBeNull()
    expect(screen.getByTestId('profile-filter-error').textContent).toBe(
      FILTER_RELOAD_FAILED_MESSAGE,
    )
    expect(screen.getByTestId('profile-filter-error').getAttribute('role')).toBe('alert')
    expect(screen.getByTestId('profile-filter-error').textContent).not.toContain('previous filters')
    // The reload diagnostic is never rendered.
    expect(document.body.textContent).not.toContain('engine unavailable')
    expect(screen.getAllByTestId('filter-chip')).toHaveLength(1)
    // The stale epoch is honest: the total was not re-read.
    expect(screen.getByTestId('grid-total-rows').textContent).toBe('1')
    vi.restoreAllMocks()
  })
})

/**
 * Round 2 — async-lifecycle pins (independent review findings 1 and 2).
 *
 * Finding 1: overlapping profile-filter attempts. Each attempt used to
 * snapshot the model's filters and roll back unconditionally, and
 * `GridViewportModel.setFilters` is last-request-wins — so an earlier
 * attempt's failure rollback could supersede a later, successful list.
 *
 * Finding 2: a late rejection from a previous dataset could restore stale
 * filters and resurrect the refusal/error feedback on the state that replaced
 * it.
 *
 * Both are driven with a controllable promise (`armDeferredFilterFailure`) so
 * the interleaving is exact, never timer- or retry-dependent.
 */
describe('ug-16 round 2 — one apply at a time (single-flight)', () => {
  it('ignores a second click while an apply is in flight, then releases the gate', async () => {
    const setFilters = vi.spyOn(GridViewportModel.prototype, 'setFilters')
    const failure = armDeferredFilterFailure()
    await readyProfile()

    await clickFilter(topKButton('country', 'SG'))
    // Attempt 1 is parked inside its filtered count.
    expect(setFilters).toHaveBeenCalledTimes(1)
    expect(setFilters.mock.calls[0]?.[0]).toEqual([{ column: 'country', predicate: "= 'SG'" }])

    // A click on another value cannot start a second attempt, so no newer list
    // exists for attempt 1's failure rollback to supersede. (That the controls
    // present as disabled while pending is the panel's own pin —
    // `profile/ProfilePanel.filter.test.tsx`.)
    await clickFilter(topKButton('country', 'US'))
    expect(setFilters).toHaveBeenCalledTimes(1)
    expect(filteredRequests()).toHaveLength(1)
    expect(filteredRequests().some((list) => list[0]?.predicate === "= 'US'")).toBe(false)

    // Attempt 1's own rejection is current. C02b: there is nothing to restore
    // — the provider accepted the list and the model published it; only the
    // view failed to reload — so one call stays one call and the copy is the
    // reload sentence, never a rollback claim.
    await act(async () => {
      failure.reject()
    })
    await flushAsync()
    expect(setFilters).toHaveBeenCalledTimes(1)
    const model = setFilters.mock.instances[0] as GridViewportModel
    expect(model.filters).toEqual([{ column: 'country', predicate: "= 'SG'" }])
    expect(screen.getByTestId('profile-filter-error').textContent).toBe(
      FILTER_RELOAD_FAILED_MESSAGE,
    )

    // The gate released with the attempt: the next click applies normally and
    // replaces the accepted list (no residue from the failed attempt).
    await clickFilter(topKButton('country', 'US'))
    expect(setFilters).toHaveBeenCalledTimes(2)
    expect(setFilters.mock.calls[1]?.[0]).toEqual([{ column: 'country', predicate: "= 'US'" }])
    expect(model.filters).toEqual([{ column: 'country', predicate: "= 'US'" }])
    expect(screen.queryByTestId('profile-filter-error')).toBeNull()
    vi.restoreAllMocks()
  })
})

describe('ug-16 round 2 — a superseded attempt is a silent no-op', () => {
  it('drops a late rejection from the previous dataset: no rollback, no feedback on the new one', async () => {
    const setFilters = vi.spyOn(GridViewportModel.prototype, 'setFilters')
    const failure = armDeferredFilterFailure()
    await readyProfile()

    await clickFilter(topKButton('country', 'SG'))
    expect(setFilters).toHaveBeenCalledTimes(1)

    // A new dataset session starts while the apply is still parked.
    await reopenFixture()
    expandProfile()
    // The panel is now describing the replacement session (a new handle id).
    expect(screen.getByTestId('profile-table-id').textContent).toBe('t2')

    await act(async () => {
      failure.reject()
    })
    await flushAsync()

    // The stale attempt touched nothing: no rollback `setFilters` on the dead
    // model, no alert, no refusal, no chip — the new session's grid is intact.
    expect(setFilters).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('profile-filter-error')).toBeNull()
    expect(screen.queryByTestId('profile-filter-refusal')).toBeNull()
    expect(screen.queryAllByTestId('filter-chip')).toHaveLength(0)
    expect(screen.getByTestId('grid-total-rows').textContent).toBe('1')
    expect(screen.getByTestId('profile-section').getAttribute('data-state')).toBe('idle')
    vi.restoreAllMocks()
  })

  // FG3: the "late rejection after an undo" case is a strict prefix of this
  // one (same deferred apply, same cursor move, same silence) and the two used
  // to duplicate each other. This is the single owner: it also proves that a
  // LATER successful list is never overwritten by the old attempt's failure.
  it('never lets an old attempt’s rollback overwrite a later successful list after undo', async () => {
    const setFilters = vi.spyOn(GridViewportModel.prototype, 'setFilters')
    const failure = armDeferredFilterFailure()
    await readyProfile()
    await renameColumn('country', 'nation')

    // Attempt 1 parks on the income null apply.
    await clickFilter(nullCountButton('income'))
    expect(setFilters).toHaveBeenCalledTimes(1)

    // Undo clears the cursor (and releases the single-flight gate), then the
    // user applies a different filter that the old attempt queued behind.
    await act(async () => {
      fireEvent.click(screen.getByTestId('history-undo'))
    })
    await clickFilter(topKButton('country', 'SG'))
    expect(setFilters).toHaveBeenCalledTimes(2)
    expect(setFilters.mock.calls[1]?.[0]).toEqual([
      { column: 'income', predicate: 'IS NULL' },
      { column: 'country', predicate: "= 'SG'" },
    ])

    // The old attempt now rejects. It must not append a `setFilters(previous
    // of attempt 1)` that supersedes attempt 2's accepted list.
    await act(async () => {
      failure.reject()
    })
    await flushAsync()

    const model = setFilters.mock.instances[0] as GridViewportModel
    expect(model.filters).toEqual([
      { column: 'income', predicate: 'IS NULL' },
      { column: 'country', predicate: "= 'SG'" },
    ])
    expect(setFilters).toHaveBeenCalledTimes(2)
    expect(screen.queryByTestId('profile-filter-error')).toBeNull()
    vi.restoreAllMocks()
  })
})

/**
 * C02 parity / A3 (spec §3/§4): the profile panel's alert carries the phase's
 * own recovery control, and App dispatches it with the SAME semantics as the
 * filter bar — `retry` → the live model's `refresh()`, `clear` → the live
 * model's `setFilters([])` — under `applyProfileFilter`'s identity guards. A
 * retry whose reload fails again keeps the honest reload sentence.
 *
 * One row per phase/outcome: the three recoveries share one setup (an apply
 * whose filtered count rejects) and differ only in the phase and the control.
 */
describe('C02 parity — the profile alert offers the phase recovery', () => {
  interface RecoveryRow {
    readonly name: string
    readonly control: 'profile-filter-error-retry' | 'profile-filter-error-clear'
    /** Build the unknown-restore phase (`setFilters` rejects with that class). */
    readonly restoreFailed: boolean
    /** Make the recovery's own reload reject again. */
    readonly reloadRejects: boolean
    /** The copy the alert must carry for this phase. */
    readonly message: string
    readonly label: string
    /** The filter bar's own class — one shared affordance, no new CSS. */
    readonly expectClass?: string
  }

  const rows: readonly RecoveryRow[] = [
    {
      name: 'a retry reloads the live model and clears the alert',
      control: 'profile-filter-error-retry',
      restoreFailed: false,
      reloadRejects: false,
      message: FILTER_RELOAD_FAILED_MESSAGE,
      label: 'Retry',
      expectClass: 'filter-error-retry',
    },
    {
      name: 'a retry whose reload rejects again keeps the reload copy',
      control: 'profile-filter-error-retry',
      restoreFailed: false,
      reloadRejects: true,
      message: FILTER_RELOAD_FAILED_MESSAGE,
      label: 'Retry',
      expectClass: 'filter-error-retry',
    },
    {
      name: 'a clear re-applies the empty list from the unknown-restore state',
      control: 'profile-filter-error-clear',
      restoreFailed: true,
      reloadRejects: false,
      message: FILTER_RESTORE_FAILED_MESSAGE,
      label: 'Clear filters',
    },
  ]

  it.each(rows)('offers the phase recovery: $name', async (row) => {
    const setFilters = vi.spyOn(GridViewportModel.prototype, 'setFilters')
    const refresh = row.reloadRejects
      ? vi
          .spyOn(GridViewportModel.prototype, 'refresh')
          .mockRejectedValueOnce(new Error('engine unavailable'))
      : vi.spyOn(GridViewportModel.prototype, 'refresh')
    try {
      if (row.restoreFailed) {
        // The model's own transaction classifies the phase (C01); the App copy
        // is derived from it, so the test injects the restore-failed outcome.
        setFilters.mockRejectedValueOnce(
          new FilterApplyError('restore-failed', new Error('_setThrew')),
        )
      }
      // The provider accepts the list; the following count fails (case (b)).
      h.failFilteredCountOnce = true
      await readyProfile()

      await clickFilter(topKButton('country', 'SG'))
      expect(screen.getByTestId('profile-filter-error').textContent).toBe(row.message)

      // The phase offers exactly one recovery control, and it is the phase's.
      const other =
        row.control === 'profile-filter-error-retry'
          ? 'profile-filter-error-clear'
          : 'profile-filter-error-retry'
      expect(screen.queryByTestId(other)).toBeNull()
      const control = screen.getByTestId(row.control) as HTMLButtonElement
      expect(control.getAttribute('type')).toBe('button')
      expect(control.textContent).toBe(row.label)
      if (row.expectClass !== undefined) expect(control.className).toBe(row.expectClass)

      const model = setFilters.mock.instances[0] as GridViewportModel
      // The open/edit flows may already have reloaded the view; the recovery's
      // own reload is the delta from here.
      const reloadsBefore = refresh.mock.calls.length
      const appliesBefore = setFilters.mock.calls.length
      await act(async () => {
        fireEvent.click(control)
      })
      await flushAsync()

      if (row.control === 'profile-filter-error-retry') {
        // Exactly one reload, on the model that owns the accepted list, and no
        // re-apply: the retry never rolls the filters back.
        expect(refresh.mock.calls.length).toBe(reloadsBefore + 1)
        expect(refresh.mock.instances.at(-1)).toBe(model)
        expect(setFilters.mock.calls.length).toBe(appliesBefore)
        expect(model.filters).toEqual([{ column: 'country', predicate: "= 'SG'" }])
        if (row.reloadRejects) {
          // Still "applied, view not reloaded" — never re-classified as a
          // refusal or a rollback, and never the raw engine diagnostic.
          expect(screen.getByTestId('profile-filter-error').textContent).toBe(row.message)
          expect(screen.getByTestId('profile-filter-error').textContent).not.toContain(
            'previous filters',
          )
          expect(document.body.textContent).not.toContain('engine unavailable')
          // The retry control is still offered, and the single setFilters
          // attempt stands.
          expect(screen.getByTestId('profile-filter-error-retry')).toBeTruthy()
          expect(setFilters).toHaveBeenCalledTimes(1)
        } else {
          expect(screen.queryByTestId('profile-filter-error')).toBeNull()
          expect(screen.queryByTestId('profile-filter-error-retry')).toBeNull()
        }
      } else {
        // Exactly one further call after the failed attempt: the one documented
        // way out of the unknown state (never a rollback of an earlier list).
        expect(setFilters.mock.calls.length).toBe(appliesBefore + 1)
        // (The model's own change epoch reuses `refresh()`, so the clear is
        // observed through `setFilters([])` — never through a retry of the list.)
        expect(setFilters.mock.calls.at(-1)?.[0]).toEqual([])
        expect(model.filters).toEqual([])
        expect(screen.queryByTestId('profile-filter-error')).toBeNull()
        expect(screen.queryAllByTestId('filter-chip')).toHaveLength(0)
      }
    } finally {
      vi.restoreAllMocks()
    }
  })
})
