// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineTableHandle } from '@assay/engine-duckdb'
import { App } from './App'
import type { ArrowTableLike } from './grid/provider'

/**
 * m4-4 component pin: the column rename/cast affordances and the honest
 * failure surfaces around them, driven through the REAL `App` composition
 * root with only the environment boundaries faked (picker + engine client).
 *
 * Pinned behaviors:
 * 1. applied column ops → the effective grid header, the schema panel and the
 *    pending summary all follow the op (and panel Undo restores the old name);
 * 2. refusals (rename collision, non-convertible cast, engine check rejection)
 *    are surfaced readably with no history entry and no header change;
 * 3. the export dialog and the pending summary read the same active
 *    history-prefix count through undo, redo and truncation;
 * 4. double failure (the commit refresh AND the restore refresh reject) → the
 *    alert names both failures and a Retry affordance appears; Retry after
 *    recovery clears it (carry-over b);
 * 5. a durable edit rejection reveals the Editing section from any task, once
 *    per error, without moving focus (rd-3c).
 *
 * Folded (test-audit): the refusal rows (A1), the applied-op rows (A2), the
 * staged-count rows (A4) and the reveal rows (A3) are `it.each` tables — one
 * owner per rule. Deleted: the invalid-cast-spelling pin (`edit/column-ops.test.ts`
 * owns the validator), the byte-equal `history-description` strings
 * (`packages/domain/src/edit-ops.test.ts` owns `describeOp`), and the double-
 * failure sentence (`edit/session.test.ts`, `sessions/session-errors.test.tsx`).
 */

/** Mutable engine-health flag shared with the hoisted mock factory. */
const h = vi.hoisted(() => ({
  healthy: true,
  /** Pre-commit cast check outcome: pass, refuse, or reject (engine error). */
  castCheck: 'ok' as 'ok' | 'refuse' | 'throw',
  /**
   * When set, `overlayCastCheck` awaits this before resolving — lets a test
   * land a same-table history change in the window between the pre-cast
   * snapshot and the check result (the m4-4 race guard's target).
   */
  castCheckGate: null as Promise<void> | null,
  /**
   * When true, refuse iff the checked overlay already has ops. Models a value
   * that cannot convert under the *changed* state, so a stale check against
   * the empty overlay would wrongly pass.
   */
  castCheckRefuseWhenNonEmpty: false,
  /** Ops count of each overlay the check was asked to validate. */
  castCheckOpCounts: [] as number[],
  /**
   * One-shot overlay-materialization failure (q-8): when set, the next
   * overlay read rejects with this message and the flag clears, so the
   * commit refresh fails but the rollback refresh succeeds.
   */
  overlayFailureOnce: null as string | null,
}))

const FAKE_HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }

const FAKE_SCHEMA: readonly { name: string; type: string }[] = [
  { name: 'id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
  { name: 'income', type: 'BIGINT' },
]

/** The effective headers of the unedited fixture: name + type, in order. */
const BASE_HEADERS: readonly (readonly [string, string])[] = [
  ['id', 'BIGINT'],
  ['country', 'VARCHAR'],
  ['income', 'BIGINT'],
]

function fakeBaseBatch(): ArrowTableLike {
  const columns = [{ get: () => 1 }, { get: () => 'SG' }, { get: () => 52000 }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

/** Row-id column + one data row; the component test only asserts headers. */
function fakeOverlayBatch(columnCount: number): ArrowTableLike {
  const columns = [
    { get: () => 'base:fv-1:0' },
    ...Array.from({ length: columnCount }, () => ({ get: () => null })),
  ]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } }> => ({
    source: { getFile: async () => new File(['id\n1\n'], 'm4-4.jsonl') },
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
  /** Enough of the schema fold for the test's rename/cast assertions. */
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
  const unhealthy = (): never => {
    throw new Error('engine unavailable')
  }
  /** One-shot q-8 overlay failure; clears so the restore refresh succeeds. */
  const overlayRefusal = (): void => {
    if (h.overlayFailureOnce !== null) {
      const message = h.overlayFailureOnce
      h.overlayFailureOnce = null
      throw new Error(message)
    }
  }
  return {
    engineClient: {
      open: async () => FAKE_HANDLE,
      schema: async () => (h.healthy ? FAKE_SCHEMA : unhealthy()),
      rowCount: async () => (h.healthy ? 1 : unhealthy()),
      fetchRange: async () => ({
        batch: h.healthy ? fakeBaseBatch() : unhealthy(),
        hasMore: false,
      }),
      overlaySchema: async (_handle: unknown, overlay: Overlay) => {
        overlayRefusal()
        return h.healthy ? effectiveSchema(overlay) : unhealthy()
      },
      overlayRowCount: async () => {
        overlayRefusal()
        return h.healthy ? 1 : unhealthy()
      },
      overlayCastCheck: async (_handle: unknown, overlay: Overlay) => {
        const opCount = overlay.ops?.length ?? 0
        h.castCheckOpCounts.push(opCount)
        if (h.castCheckGate !== null) await h.castCheckGate
        if (h.castCheck === 'throw') throw new Error('engine unavailable')
        if (h.castCheckRefuseWhenNonEmpty && opCount > 0) {
          return { hasNonConvertibleValues: true }
        }
        return { hasNonConvertibleValues: h.castCheck === 'refuse' }
      },
      fetchOverlayRange: async (_handle: unknown, overlay: Overlay) => {
        overlayRefusal()
        return {
          batch: h.healthy ? fakeOverlayBatch(effectiveSchema(overlay).length) : unhealthy(),
          hasMore: false,
        }
      },
    },
  }
})

vi.mock('./sql/SqlPanel', () => ({ SqlPanel: () => null }))
vi.mock('./profile/ProfilePanel', () => ({ ProfilePanel: () => null }))

afterEach(() => {
  cleanup()
  h.healthy = true
  h.castCheck = 'ok'
  h.castCheckGate = null
  h.castCheckRefuseWhenNonEmpty = false
  h.castCheckOpCounts = []
  h.overlayFailureOnce = null
})

async function openFixture(): Promise<void> {
  render(<App />)
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
  expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
}

/** Rename `from` → `to` through the real schema-panel affordance. */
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

/** Cast `column` → `target` through the real schema-panel affordance. */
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

/** The effective grid headers as `[name, type]` pairs, in order. */
function gridHeaders(): (readonly [string | null, string | null])[] {
  return screen
    .getAllByTestId('grid-header-cell')
    .map((element) => [
      element.getAttribute('data-col-name'),
      element.getAttribute('data-col-type'),
    ])
}

/** The schema panel's own column names, in order (the freshness pin). */
function panelColumns(): (string | null)[] {
  return screen.getAllByTestId('schema-column').map((el) => el.getAttribute('data-col-name'))
}

/**
 * A1 — column-op refusals. Every refusal class has the same contract: the
 * readable message is on screen, no history entry exists, the pending summary
 * is empty and the effective schema is untouched. The copy itself is owned by
 * the domain/builder modules; the distinguishing fragment stays here so a
 * refusal that silently became a different class still fails.
 */
describe('column-op refusals (m4-4)', () => {
  interface RefusalRow {
    readonly name: string
    /** Arm the fake engine, then drive the attempt through the real panel. */
    readonly drive: () => Promise<void>
    /** Fragments the readable message must carry. */
    readonly message: readonly string[]
    /**
     * Where the refusal renders. Most classes are App errors (`edit-error`); a
     * refusal the panel's own validator raises before an op is ever composed
     * stays in the panel (`column-op-error`). Both are user-facing surfaces, so
     * both belong in this table — the validator's *rule* is unit-pinned in
     * `edit/column-ops.test.ts`, but its rendering is only observable here.
     */
    readonly errorTestId?: string
  }

  const rows: readonly RefusalRow[] = [
    {
      name: 'a rename collision',
      drive: async () => {
        await renameColumn('country', 'income')
      },
      message: ['already exists'],
    },
    {
      name: 'a cast the engine check proves non-convertible',
      drive: async () => {
        h.castCheck = 'refuse'
        await castColumn('income', 'INTEGER')
      },
      message: ['No cast was applied', '"income"'],
    },
    {
      name: 'a rejected engine check',
      drive: async () => {
        h.castCheck = 'throw'
        await castColumn('income', 'INTEGER')
      },
      message: ['The engine rejected this edit'],
    },
    {
      name: 'an invalid cast spelling, refused before an op is composed',
      drive: async () => {
        await castColumn('income', '__custom__')
        const panel = within(screen.getByTestId('schema-panel'))
        await act(async () => {
          fireEvent.change(panel.getByTestId('column-cast-custom'), {
            target: { value: 'MAP(INTEGER)' },
          })
        })
        await act(async () => {
          fireEvent.click(panel.getByTestId('column-cast-commit'))
        })
      },
      message: ['not a valid column type'],
      errorTestId: 'column-op-error',
    },
  ]

  it.each(rows)('refuses $name and changes nothing', async (row) => {
    await openFixture()

    await row.drive()

    const alert = screen.getByTestId(row.errorTestId ?? 'edit-error')
    for (const fragment of row.message) {
      expect(alert.textContent).toContain(fragment)
    }
    // Nothing was committed: no history entry, no pending change, and the
    // effective schema (name AND type) is exactly the opened one.
    expect(screen.queryByTestId('history-description')).toBeNull()
    expect(screen.getByTestId('pending-changes').textContent).toBe('No pending changes.')
    expect(gridHeaders()).toEqual(BASE_HEADERS)
  })
})

/**
 * A2 — applied column ops. Each row drives one op shape through the panel and
 * asserts the three surfaces that must agree: the effective grid header, the
 * pending summary's count/shape and the history's entry count. The
 * `history-description` strings are not pinned here (`describeOp` owns those
 * bytes in the domain package).
 */
describe('applied column ops (m4-4)', () => {
  interface AppliedRow {
    readonly name: string
    readonly apply: () => Promise<void>
    /** Effective grid headers after the op(s): `[name, type]`. */
    readonly headers: readonly (readonly [string, string])[]
    /** Fragments of the pending summary. */
    readonly pending: readonly string[]
    /** Applied history entries after the op(s). */
    readonly history: number
    /** The schema panel's own columns, when the fold re-keys them. */
    readonly panel?: readonly string[]
    /** The type badge of `panel.rekeyed`'s column (the panel re-keys types too). */
    readonly badge?: string
    /** A pre-rename affordance that must be gone (the stale-panel bug pin). */
    readonly staleAffordance?: string
    /** Panel Undo restores these headers (the panel owns undo). */
    readonly undo?: readonly (readonly [string, string])[]
  }

  const rows: readonly AppliedRow[] = [
    {
      name: 'a rename, and the panel undoes it',
      apply: async () => {
        await renameColumn('country', 'nation')
      },
      headers: [
        ['id', 'BIGINT'],
        ['nation', 'VARCHAR'],
        ['income', 'BIGINT'],
      ],
      pending: ['1 pending change', '1 column rename'],
      history: 1,
      undo: BASE_HEADERS,
    },
    {
      name: 'a cast',
      apply: async () => {
        await castColumn('income', 'DECIMAL(10,2)')
      },
      headers: [
        ['id', 'BIGINT'],
        ['country', 'VARCHAR'],
        ['income', 'DECIMAL(10,2)'],
      ],
      pending: ['1 pending change', '1 column cast'],
      history: 1,
    },
    {
      // The stale-panel bug kept `income` after the rename and then cast a
      // column name the edited view no longer had, surfacing as an engine
      // unknown-column error. The cast here is issued from the RENAMED column's
      // own affordance, so it must target `salary`.
      name: 'a rename followed by a cast of the renamed column',
      apply: async () => {
        await renameColumn('income', 'salary')
        const salary = screen
          .getAllByTestId('schema-column')
          .find((element) => element.getAttribute('data-col-name') === 'salary')
        expect(salary).toBeDefined()
        await act(async () => {
          fireEvent.click(within(salary!).getByRole('button', { name: 'Cast column salary' }))
        })
        await act(async () => {
          fireEvent.change(screen.getByTestId('column-cast-select'), {
            target: { value: 'DOUBLE' },
          })
        })
        await act(async () => {
          fireEvent.click(screen.getByTestId('column-cast-commit'))
        })
      },
      headers: [
        ['id', 'BIGINT'],
        ['country', 'VARCHAR'],
        ['salary', 'DOUBLE'],
      ],
      pending: ['2 pending changes', '1 column rename', '1 column cast'],
      history: 2,
      panel: ['id', 'country', 'salary'],
      badge: 'DOUBLE',
      staleAffordance: 'Rename column income',
    },
  ]

  it.each(rows)('applies $name across the grid, the summary and the history', async (row) => {
    await openFixture()

    await row.apply()

    // Applied ops never raise the durable edit error.
    expect(screen.queryByTestId('edit-error')).toBeNull()
    expect(gridHeaders()).toEqual(row.headers)
    const pending = screen.getByTestId('pending-changes').textContent ?? ''
    for (const fragment of row.pending) {
      expect(pending).toContain(fragment)
    }
    expect(screen.getAllByTestId('history-description')).toHaveLength(row.history)

    if (row.panel !== undefined) {
      expect(panelColumns()).toEqual(row.panel)
      const rekeyed = screen
        .getAllByTestId('schema-column')
        .find((el) => el.getAttribute('data-col-name') === row.panel?.at(-1))
      expect(within(rekeyed!).getByTestId('schema-type-badge').textContent).toBe(row.badge)
    }
    if (row.staleAffordance !== undefined) {
      // The pre-rename entry is gone from the panel (the stale-panel bug kept
      // it and offered an affordance the effective schema no longer had).
      expect(
        within(screen.getByTestId('schema-panel')).queryByRole('button', {
          name: row.staleAffordance,
        }),
      ).toBeNull()
    }

    if (row.undo !== undefined) {
      await act(async () => {
        fireEvent.click(screen.getByTestId('history-undo'))
      })
      expect(gridHeaders()).toEqual(row.undo)
      expect(screen.getByTestId('pending-changes').textContent).toBe('No pending changes.')
    }
  })
})

/**
 * A4 — the export dialog's staged count and the toolbar's pending summary read
 * the SAME prop (`activeOps(history).length`). One row per cursor state, and
 * ONE dialog open per row: the count is read from the open dialog, never
 * through a repeated open/close round trip.
 */
describe('history-prefix staged count (m4-4)', () => {
  interface StagedRow {
    readonly name: string
    readonly arrange: () => Promise<void>
    /** The pending summary at this state. */
    readonly pending: string
    /** The export dialog's staged line, or `null` when nothing is staged. */
    readonly staged: string | null
    /** A further cursor move, observed through the SAME open dialog. */
    readonly then?: {
      readonly move: () => Promise<void>
      readonly pending: string
      readonly staged: string | null
    }
  }

  const twoRenames = async (): Promise<void> => {
    await renameColumn('country', 'nation')
    await renameColumn('income', 'salary')
  }
  const undo = async (): Promise<void> => {
    await act(async () => {
      fireEvent.click(screen.getByTestId('history-undo'))
    })
  }

  const rows: readonly StagedRow[] = [
    { name: 'no history', arrange: async () => {}, pending: 'No pending changes.', staged: null },
    {
      name: 'two active ops',
      arrange: twoRenames,
      pending: '2 pending changes',
      staged: 'Includes 2 staged changes — review in History',
    },
    {
      // The full history still holds two entries, but only the first is active.
      name: 'one active op after an undo',
      arrange: async () => {
        await twoRenames()
        await undo()
      },
      pending: '1 pending change',
      staged: 'Includes 1 staged change — review in History',
      then: {
        move: async () => {
          await act(async () => {
            fireEvent.click(screen.getByTestId('history-redo'))
          })
        },
        pending: '2 pending changes',
        staged: 'Includes 2 staged changes — review in History',
      },
    },
    {
      name: 'no active ops after two undos',
      arrange: async () => {
        await twoRenames()
        await undo()
        await undo()
      },
      pending: 'No pending changes.',
      staged: null,
    },
    {
      // A new op after an undo truncates the redo tail.
      name: 'one active op after truncating the redo tail',
      arrange: async () => {
        await twoRenames()
        await undo()
        await undo()
        await renameColumn('country', 'territory')
      },
      pending: '1 pending change',
      staged: 'Includes 1 staged change — review in History',
    },
  ]

  const pendingText = (): string => screen.getByTestId('pending-changes').textContent ?? ''
  const stagedText = (): string | null =>
    screen.queryByTestId('export-staged-count')?.textContent ?? null

  it.each(rows)('exports the active history-prefix count ($name)', async (row) => {
    await openFixture()
    await row.arrange()

    expect(pendingText()).toContain(row.pending)

    // The ONE dialog open for this state.
    await act(async () => {
      fireEvent.click(screen.getByTestId('export-open'))
    })
    expect(stagedText()).toBe(row.staged)

    if (row.then !== undefined) {
      // The dialog stays open across the cursor move: the count follows the
      // live prefix with no second open/close round trip.
      await row.then.move()
      expect(pendingText()).toContain(row.then.pending)
      expect(stagedText()).toBe(row.then.staged)
    }
  })
})

describe('cast validate-before-commit (m4-4 fix round)', () => {
  it('re-checks and drops a stale verdict when the history changes mid-check', async () => {
    await openFixture()

    // Defer the engine's check so a same-table history change can land while
    // it is in flight, and make the *changed* state refuse the cast — the
    // reviewer's race: a stale `hasNonConvertibleValues:false` computed over
    // the empty overlay must not append a cast over the changed state.
    let releaseCheck!: () => void
    h.castCheckGate = new Promise<void>((resolve) => {
      releaseCheck = resolve
    })
    h.castCheckRefuseWhenNonEmpty = true

    await castColumn('income', 'DECIMAL(10,2)')
    // The first call validated the empty overlay, and pending is visible.
    expect(h.castCheckOpCounts).toEqual([0])
    expect(screen.getByTestId('column-cast-pending').textContent).toBe('Checking…')

    // A same-table edit (rename) lands during the check window.
    await renameColumn('country', 'nation')

    // Release the stale (empty-overlay) verdict: it must be discarded and the
    // check re-run against the renamed state, which then refuses.
    await act(async () => {
      releaseCheck()
    })
    await screen.findByTestId('edit-error')

    expect(screen.getByTestId('edit-error').textContent).toContain('No cast was applied')
    // Two checks ran: the stale one (no ops) and the re-check (one op).
    expect(h.castCheckOpCounts).toEqual([0, 1])
    // Only the rename was applied; the stale cast was never appended over it.
    expect(screen.getByTestId('pending-changes').textContent).toContain('1 column rename')
    expect(screen.getByTestId('pending-changes').textContent).not.toContain('column cast')
    expect(screen.queryByTestId('column-cast-pending')).toBeNull()
  })
})

describe('double-failure honesty + recoverable grid (m4-3 carry-over b)', () => {
  it('surfaces the retry and recovers when the engine returns', async () => {
    await openFixture()

    // The next commit's refresh AND its rollback refresh will both reject.
    h.healthy = false
    await renameColumn('country', 'nation')

    // The double-failure copy itself is owned by `edit/session.test.ts` and
    // `sessions/session-errors.test.tsx`; here only the DOM wiring is pinned:
    // the recoverable-view alert and its Retry, on the real composition root.
    expect(screen.getByTestId('edit-error')).toBeTruthy()
    expect(screen.getByTestId('view-error')).toBeTruthy()
    const retry = screen.getByTestId('view-retry')

    // Engine recovers → Retry reloads the previous (clean) view.
    h.healthy = true
    await act(async () => {
      fireEvent.click(retry)
    })
    expect(screen.queryByTestId('view-error')).toBeNull()
    expect(screen.getByTestId('grid-total-rows').textContent).toBe('1')
  })
})

describe('value-free edit rejection (q-8)', () => {
  it('renders the engine materialization class, never a value/SQL fragment, and rolls back', async () => {
    await openFixture()

    // The engine maps its raw DuckDB error to the value-free class before
    // posting (engine-executor); the component test stands in for that
    // protocol reply. The failure is one-shot, so the rollback refresh
    // succeeds and the previous view is restored. The reply's summary line is
    // the class, but the reflected SQL tail below it carries the typed value
    // — `errorSummary` keeps only the first line, so the tail must not leak.
    h.overlayFailureOnce =
      'the edited view could not be materialized\n' +
      "LINE 1: SELECT CAST('not-a-date''; DROP TABLE x --' AS DATE)"
    await renameColumn('country', 'nation')

    const alert = screen.getByTestId('edit-error')
    expect(alert.textContent).toBe(
      'The engine rejected this edit: the edited view could not be materialized. ' +
        'The previous view is unchanged.',
    )
    // Class-only: the reply carried a value/SQL fragment on its second line,
    // yet the rendered alert holds only the class.
    expect(alert.textContent).not.toContain("'; DROP TABLE x --")
    expect(alert.textContent).not.toContain('SELECT')

    // Rolled back: header unchanged, no history entry, previous view intact.
    expect(
      screen.getAllByTestId('grid-header-cell').map((el) => el.getAttribute('data-col-name')),
    ).toEqual(['id', 'country', 'income'])
    expect(screen.queryByTestId('history-description')).toBeNull()
    expect(screen.getByTestId('grid-total-rows').textContent).toBe('1')
  })
})

/**
 * rd-3c pin: durable edit feedback from any task.
 *
 * The durable `edit-error` (engine rejection, cast refusal, non-applied op)
 * lives in the Editing section, which rd-3b hides outside Change. The shell
 * therefore reveals that section through the existing `revealSectionFromNav`
 * seam when the error transitions to a non-null value — once per error, and
 * without moving focus. These cases drive the REAL App composition root from
 * the Explore default (no task activation), so they fail if the reveal is
 * missing, if it fires on success, or if the ref guard is dropped.
 *
 * A3 — one row per transition: error from Explore (reveals), success (no
 * reveal), the same error again (no re-reveal), a cleared error followed by a
 * new one (reveals again), and an error raised while Change is already active
 * with Editing already open (no-op — and no focus move).
 *
 * Scope note: this DOM has no layout and no scroll containers, so the
 * *in-viewport* half of the reveal is proven in the browser, from this same
 * Explore default, by `tests/e2e/grid-editing.spec.ts` ("engine rejection…").
 * These cases keep the trigger and ref-guard semantics (task selection,
 * section expansion, message identity, and whether a scroll was even REQUESTED)
 * — all layout-independent. The one scroll-adjacent claim made here is the
 * negative one the skip guard exists for: a reveal that has nothing to change
 * requests no scroll at all (see `scrollRequests`).
 */
describe('durable edit feedback reveals the Editing section (rd-3c)', () => {
  /**
   * Records `scrollIntoView` requests. The opt-in `{ scroll: true }` reveal is
   * the only caller in this flow, and a NO-OP reveal must issue none of them —
   * that is the skip guard's whole claim ("nothing scrolls when nothing would
   * change"). The call is observable without layout, which is why the negative
   * half belongs here; the positive half (the section really is in view) stays
   * with the e2e spec.
   */
  const scrollRequests = vi.fn()
  const originalScrollIntoView = Element.prototype.scrollIntoView
  beforeEach(() => {
    scrollRequests.mockClear()
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: (options?: ScrollIntoViewOptions): void => {
        scrollRequests(options)
      },
    })
  })
  afterEach(() => {
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: originalScrollIntoView,
    })
  })

  const editingExpanded = (): string | null =>
    screen.getByTestId('section-toggle-editing').getAttribute('aria-expanded')
  const checkTask = (task: 'explore' | 'change'): string | null =>
    screen.getByTestId(`task-${task}`).getAttribute('aria-checked')
  const returnToExplore = async (): Promise<void> => {
    await act(async () => {
      fireEvent.click(screen.getByTestId('task-explore'))
    })
  }

  interface RevealRow {
    readonly name: string
    /** Drive the app to the row's scenario through real affordances only. */
    readonly drive: () => Promise<void>
    /** The active task after the row's last edit. */
    readonly task: 'explore' | 'change'
    /** The Editing section's expansion after the row's last edit. */
    readonly editing: 'true' | 'false'
    /** Fragments of the durable error; `null` when no error may be on screen. */
    readonly error: readonly string[] | null
    /** The complete durable message, where the class is the whole claim. */
    readonly errorExact?: string
    /** Pin the documented "the reveal does not move focus" rule. */
    readonly keepsFocus: boolean
    /** Pin the skip guard's "nothing scrolls when nothing would change". */
    readonly expectNoScroll?: boolean
    /** Pin the positive half: a state-changing reveal opts into the scroll. */
    readonly expectScroll?: boolean
  }

  const rows: readonly RevealRow[] = [
    {
      name: 'an engine rejection from Explore',
      drive: async () => {
        // Clear the counter immediately before the failing edit, so only the
        // reveal under test can record a request (opening the fixture may
        // legitimately scroll the nav).
        scrollRequests.mockClear()
        h.castCheck = 'throw'
        await castColumn('income', 'INTEGER')
      },
      task: 'change',
      editing: 'true',
      // The message itself is unchanged (same text, same single place, no
      // second render) — only its section is now exposed.
      error: ['The engine rejected this edit'],
      errorExact:
        'The engine rejected this edit: engine unavailable. The previous view is unchanged.',
      keepsFocus: false,
      expectScroll: true,
    },
    {
      // A successful rename and a successful cast both leave `editError` null,
      // so no reveal happens: the user stays where they were.
      name: 'edits that apply',
      drive: async () => {
        await renameColumn('country', 'nation')
        await castColumn('income', 'DOUBLE')
      },
      task: 'explore',
      editing: 'false',
      error: null,
      keepsFocus: false,
    },
    {
      // The user deliberately goes back to Explore with the error still on
      // record — they must not be yanked back, and a repeated attempt produces
      // the SAME message, which the ref guard treats as the same error.
      name: 'the same error again after returning to Explore',
      drive: async () => {
        h.castCheck = 'throw'
        await castColumn('income', 'INTEGER')
        await returnToExplore()
        // Unrelated re-renders (another task selection) do not re-fire either.
        await returnToExplore()
        await castColumn('income', 'INTEGER')
      },
      task: 'explore',
      // The section stays EXPANDED when the user returns to Explore — only the
      // active task moves, so the pin is the task, not the expansion.
      editing: 'true',
      error: ['The engine rejected this edit'],
      keepsFocus: false,
    },
    {
      // A successful edit clears the durable error in the session hook, which
      // resets the guard; a DIFFERENT later error is a fresh transition.
      name: 'a later error once the previous one has cleared',
      drive: async () => {
        h.castCheck = 'throw'
        await castColumn('income', 'INTEGER')
        h.castCheck = 'ok'
        await castColumn('income', 'DOUBLE')
        await returnToExplore()
        h.castCheck = 'refuse'
        await castColumn('income', 'BIGINT')
      },
      task: 'change',
      editing: 'true',
      error: ['No cast was applied'],
      keepsFocus: false,
    },
    {
      // An error raised while the target is already exposed: the message
      // appears in place, nothing is re-activated, nothing re-opens and
      // nothing is scrolled (no jitter) — and, the rd-3c rule nothing
      // asserted until now, the reveal never moves focus.
      name: 'an error while Change is already active with Editing open',
      drive: async () => {
        await act(async () => {
          fireEvent.click(screen.getByTestId('task-change'))
        })
        // Park focus on a control the edit cannot unmount: the cast/rename
        // editors focus their own input and take focus with them on close.
        screen.getByTestId('edit-insert-row').focus()
        scrollRequests.mockClear()
        h.healthy = false
        await act(async () => {
          fireEvent.click(screen.getByTestId('edit-insert-row'))
        })
      },
      task: 'change',
      editing: 'true',
      // A failed COMMIT (the double-failure class), which is all this row
      // needs: the durable error's class is owned by the session tests.
      error: ['The change could not be applied'],
      keepsFocus: true,
      expectNoScroll: true,
    },
  ]

  it.each(rows)('reveals the Editing section for $name', async (row) => {
    await openFixture()
    // Every row starts from the rd-3b default: Explore active, Editing closed.
    expect(checkTask('explore')).toBe('true')
    expect(editingExpanded()).toBe('false')

    await row.drive()

    expect(checkTask(row.task)).toBe('true')
    expect(editingExpanded()).toBe(row.editing)

    if (row.error === null) {
      expect(screen.queryByTestId('edit-error')).toBeNull()
    } else {
      const alert = screen.getByTestId('edit-error')
      for (const fragment of row.error) {
        expect(alert.textContent).toContain(fragment)
      }
      if (row.errorExact !== undefined) expect(alert.textContent).toBe(row.errorExact)
      // Same message, same single place — never a second render.
      expect(screen.getAllByTestId('edit-error')).toHaveLength(1)
    }

    if (row.keepsFocus) {
      expect(document.activeElement).toBe(screen.getByTestId('edit-insert-row'))
    }
    if (row.expectNoScroll === true) {
      // The skip guard's own claim: with Change active and Editing already
      // open, the error's render requests no scroll. (The counter is cleared
      // after the row's own task switch, so only the error can record one.)
      expect(scrollRequests).not.toHaveBeenCalled()
    } else if (row.expectScroll === true) {
      // …and the positive half: a reveal that DOES change state opts into the
      // scroll. Without this, deleting the `{ scroll: true }` opt-in entirely
      // would leave every row green (the negative rows cannot see it).
      expect(scrollRequests).toHaveBeenCalled()
      expect(scrollRequests).toHaveBeenCalledWith({ block: 'start' })
    }
  })
})
