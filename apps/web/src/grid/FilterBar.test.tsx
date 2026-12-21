// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FilterApplyError } from '@assay/grid'
import type { FilterSpec, GridViewportModel } from '@assay/grid'
import {
  FILTER_COMPOSE_VALUE_ID,
  FilterBar,
  filterActivePredicateId,
  filterChipKey,
  filterInputId,
} from './FilterBar'
import { FILTER_RELOAD_FAILED_MESSAGE, FILTER_RESTORE_FAILED_MESSAGE } from './filter-failure'
import { filterFailureCopy } from './filter-failure'
import { filterOperators } from './filter-builder'
import {
  FILTER_DRAFT_DESCRIPTION,
  FILTER_DRAFT_MARKER_LABEL,
  FILTER_DRAFT_MARKER_TEXT,
} from './filter-draft'

/**
 * FilterBar rendered-behaviour pins. Pure rules are owned by their modules
 * (`filter-builder.test.ts`, `filter-failure.test.ts`, `filter-draft.test.ts`,
 * `query-state.test.ts`, `lib/dom-id.test.ts`); this file keeps the component
 * wiring and rendered contracts, folded where one shared tail covers several
 * controls.
 *
 * AR-W11: distinct column names produce distinct DOM ids (`a.b` / `a-b`),
 * and each per-column input keeps a matching label target while the single
 * compose value input keeps its compose-scoped id.
 *
 * ux-4: the collapsed-by-default disclosure with a `model.filters` summary,
 * the type-aware compose row compiling operator+value to the `FilterSpec`
 * predicate grammar (through the real component), the client-side rejection
 * that never reaches the model, the preserved SQL-fragment escape hatch, and
 * the programmatic-`setFilters` auto-open bridge (including the collapse
 * latch and its collapse-during-apply policy).
 *
 * ug-18: ONE compose row instead of the per-column builder wall, editable
 * rows for the active filters, exactly one removal control per filter in each
 * state, the escape hatch behind its own `SQL predicates` disclosure, the
 * collapsed summary naming the active columns in filter order, and the chips
 * rendered beside — never inside — the collapsed toggle.
 *
 * WF-O1: the exact-equality `Not applied` marker and its value-free
 * description (native quiet button, reverts draft-only and refocuses, disabled
 * while pending); no-op Apply / trimmed-storage re-seed; programmatic
 * replacement re-seeds the draft and retires the marker; a refused apply keeps
 * its unapplied draft marked; the restore-failed state gains no live region.
 * ug-19: optional `onPendingChange` reports the single-flight apply epoch.
 * CO-2: injective chip keys on header and display-only body chip surfaces.
 */

const COLUMNS: readonly { name: string; type: string }[] = [
  { name: 'income', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
  { name: 'signup_date', type: 'DATE' },
  { name: 'active', type: 'BOOLEAN' },
]

/** Minimal model surface FilterBar reads (subscribe/getVersion/schema/filters). */
function fakeModel(
  columns: readonly { name: string; type: string }[],
  filters: readonly FilterSpec[] = [],
): { model: GridViewportModel; setFilters: ReturnType<typeof vi.fn> } {
  const setFilters = vi.fn(async () => {})
  return {
    setFilters,
    model: {
      subscribe: () => () => {},
      getVersion: () => 0,
      schema: columns,
      filters,
      setFilters,
    } as unknown as GridViewportModel,
  }
}

/**
 * A tiny reactive store (the real `GridViewportModel` shape FilterBar uses):
 * `setFilters` replaces the list, bumps the version, and notifies — so a test
 * can drive the programmatic bridge exactly as the validation panel does.
 */
function storeModel(
  columns: readonly { name: string; type: string }[],
): GridViewportModel & { setFilters: (next: FilterSpec[] | null) => Promise<void> } {
  let version = 0
  const listeners = new Set<() => void>()
  const model = {
    schema: columns,
    filters: [] as readonly FilterSpec[],
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getVersion: () => version,
    setFilters: async (next: FilterSpec[] | null) => {
      model.filters = next ?? []
      version += 1
      for (const listener of listeners) listener()
    },
  }
  return model as unknown as GridViewportModel & {
    setFilters: (next: FilterSpec[] | null) => Promise<void>
  }
}

/**
 * A store model whose `setFilters` is held open until `flush()` is called, so a
 * test can act while an apply is in flight (the uxc-4 collapse-during-apply
 * race, and the ug-18 round-2 pending-guard pins). Applies land in call order;
 * `flush()` releases the oldest. `initialFilters` lets a test start with an
 * accepted list (and therefore active rows) already in place.
 */
function blockingModel(
  columns: readonly { name: string; type: string }[],
  initialFilters: readonly FilterSpec[] = [],
): {
  model: GridViewportModel
  flush: () => void
} {
  let version = 0
  const listeners = new Set<() => void>()
  const releases: (() => void)[] = []
  const model = {
    schema: columns,
    filters: initialFilters as readonly FilterSpec[],
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getVersion: () => version,
    setFilters: (next: FilterSpec[] | null) =>
      new Promise<void>((resolve) => {
        releases.push(() => {
          model.filters = next ?? []
          version += 1
          for (const listener of listeners) listener()
          resolve()
        })
      }),
  }
  return {
    model: model as unknown as GridViewportModel,
    flush: () => {
      releases.shift()?.()
    },
  }
}

/**
 * A model whose first `failures.length` `setFilters` calls reject in order,
 * then accepts. Each entry is thrown verbatim, so a test names the exact
 * `FilterApplyError.phase` the real model would classify (C02b: the FilterBar
 * no longer restores anything itself — the model owns the transaction and its
 * single restoration attempt). `filters` seeds the published list.
 */
function failingModel(
  columns: readonly { name: string; type: string }[],
  {
    failures = [],
    filters = [],
  }: { failures?: readonly unknown[]; filters?: readonly FilterSpec[] } = {},
): {
  model: GridViewportModel
  setFilters: ReturnType<typeof vi.fn>
  refresh: ReturnType<typeof vi.fn>
} {
  let version = 0
  const listeners = new Set<() => void>()
  let calls = 0
  const setFilters = vi.fn(async (next: FilterSpec[] | null) => {
    calls += 1
    if (calls <= failures.length) throw failures[calls - 1]
    model.filters = next ?? []
    version += 1
    for (const listener of listeners) listener()
  })
  const refresh = vi.fn(async () => {})
  const model = {
    schema: columns,
    filters: filters as readonly FilterSpec[],
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getVersion: () => version,
    setFilters,
    refresh,
  }
  return {
    model: model as unknown as GridViewportModel,
    setFilters,
    refresh,
  }
}

/** A per-column control scoped to one column (the SQL hatch repeats per column). */
function control(testId: string, column: string): HTMLElement {
  const element = document.querySelector(`[data-testid="${testId}"][data-col-name="${column}"]`)
  if (element === null) throw new Error(`no ${testId} for column ${column}`)
  return element as HTMLElement
}

/**
 * Every removal control currently mounted, across both states: the collapsed
 * header's chip buttons and the expanded active rows' Remove buttons. The
 * ug-18 round-2 finding-4 invariant is that this set has exactly one entry per
 * active filter — never two for one filter (expanded body chips are
 * display-only).
 */
function removalControls(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-testid="filter-chip-remove"], [data-testid="filter-active-remove"]',
    ),
  )
}

function openBar(): void {
  fireEvent.click(screen.getByTestId('filter-toggle'))
}

/**
 * Open the bar unless it is already open: a model that mounts with filters
 * auto-opens through the uxc-4 effect, so an unconditional click would close
 * it (the "collapse" action).
 */
function ensureOpen(): void {
  if (screen.getByTestId('filter-toggle').getAttribute('aria-expanded') !== 'true') openBar()
}

/**
 * Flip the disclosure (open when collapsed, collapse when open). The same
 * action as `openBar`, named for the uxc-4 latch pins where the direction is
 * the point under test.
 */
const toggleBar = openBar

/** The compose row's controls (ug-18: exactly one set exists). */
function composeColumn(): HTMLSelectElement {
  return screen.getByTestId('filter-compose-column') as HTMLSelectElement
}

function composeOperator(): HTMLSelectElement {
  return screen.getByTestId('filter-compose-operator') as HTMLSelectElement
}

function composeValue(): HTMLInputElement {
  return screen.getByTestId('filter-compose-value') as HTMLInputElement
}

function composeApply(): HTMLElement {
  return screen.getByTestId('filter-compose-apply')
}

/** Choose a column, an operator and a value in the compose row, then Apply. */
function compose(column: string, operatorId: string, value?: string): void {
  fireEvent.change(composeColumn(), { target: { value: column } })
  fireEvent.change(composeOperator(), { target: { value: operatorId } })
  if (value !== undefined) fireEvent.change(composeValue(), { target: { value } })
  fireEvent.click(composeApply())
}

/** The operator ids the compose row currently offers, in catalog order. */
function composeOperatorIds(): string[] {
  return Array.from(composeOperator().options).map((option) => option.value)
}

/** Accepted predicates used by the marker/no-op/replacement pins. */
const INCOME: FilterSpec = { column: 'income', predicate: '> 50000' }
const COUNTRY: FilterSpec = { column: 'country', predicate: "= 'US'" }

const ACTIVE_MARKER = 'filter-active-draft-marker'
const HATCH_MARKER = 'filter-draft-marker'
const ACTIVE_DESCRIPTION = 'filter-active-draft-description'
const HATCH_DESCRIPTION = 'filter-draft-description'

/** The marker (or its absence) for one column's control. */
function markerFor(testId: string, column: string): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>(
    `[data-testid="${testId}"][data-col-name="${column}"]`,
  )
}

function activeInput(column: string): HTMLInputElement {
  return control('filter-active-predicate', column) as HTMLInputElement
}

function hatchInput(column: string): HTMLInputElement {
  return control('filter-input', column) as HTMLInputElement
}

afterEach(cleanup)

describe('FilterBar ids and label association (AR-W11)', () => {
  it('gives each surface injective, non-colliding ids and matching labels', () => {
    // One column's active-row and SQL-hatch inputs use different prefixes, so
    // neither can collide with the other (or with a sibling column).
    expect(filterActivePredicateId('a.b')).not.toBe(filterInputId('a.b'))
    expect(filterActivePredicateId('a.b')).toBe(filterActivePredicateId('a.b'))
    expect(filterActivePredicateId('a.b')).not.toBe(filterActivePredicateId('a-b'))

    // AR-W11: distinct column names must produce distinct DOM ids. The old
    // `[^A-Za-z0-9_-] → -` mapping made `a.b` and `a-b` collide, so one label
    // pointed at the other column's input.
    const columns = [
      { name: 'a.b', type: 'VARCHAR' },
      { name: 'a-b', type: 'VARCHAR' },
    ]
    const { model } = fakeModel(columns, [{ column: 'income', predicate: '> 50000' }])
    render(<FilterBar model={model} />)
    ensureOpen()

    const inputs = screen.getAllByTestId('filter-input')
    expect(inputs).toHaveLength(2)
    expect(inputs[0]?.id).not.toBe(inputs[1]?.id)
    for (const input of inputs) {
      const label = document.querySelector(`label[for="${input.id}"]`)
      expect(label).not.toBeNull()
      expect(label?.textContent).toBe(input.getAttribute('data-col-name'))
    }

    // One compose value control per bar: its id is compose-scoped rather than
    // a historical per-column builder id (`filter-builder-value-<column>`),
    // and distinct from the per-column inputs, so no label can point at it.
    expect(composeValue().id).toBe(FILTER_COMPOSE_VALUE_ID)
    expect(document.querySelectorAll(`#${FILTER_COMPOSE_VALUE_ID}`)).toHaveLength(1)
    for (const column of COLUMNS) {
      expect(FILTER_COMPOSE_VALUE_ID).not.toBe(filterInputId(column.name))
      expect(FILTER_COMPOSE_VALUE_ID).not.toBe(filterActivePredicateId(column.name))
    }
  })
})

describe('FilterBar disclosure (ux-4)', () => {
  it('is collapsed by default and shows a bare "Filters" summary', () => {
    const { model } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    const toggle = screen.getByTestId('filter-toggle')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toBe('Filters')
    expect(screen.queryByTestId('filter-body')).toBeNull()
  })

  it('opens to reveal the compose row after a programmatic setFilters (validation bridge)', async () => {
    const model = storeModel(COLUMNS)
    render(<FilterBar model={model} />)
    expect(screen.getByTestId('filter-toggle').getAttribute('aria-expanded')).toBe('false')

    await act(async () => {
      await model.setFilters([{ column: 'country', predicate: "= 'US'" }])
    })

    expect(screen.getByTestId('filter-toggle').getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByTestId('filter-compose')).toBeTruthy()
    expect(screen.getByTestId('filter-toggle').textContent).toBe('Filters · 1 active: country')
    expect(screen.getByTestId('filter-chip')).toBeTruthy()
  })
})

describe('FilterBar collapsed summary (ug-18 / UG-17)', () => {
  it('names the active columns in filter order at 1 and 2 filters', () => {
    const one = fakeModel(COLUMNS, [{ column: 'income', predicate: '> 50000' }])
    const { unmount } = render(<FilterBar model={one.model} />)
    expect(screen.getByTestId('filter-toggle').textContent).toBe('Filters · 1 active: income')
    unmount()

    const two = fakeModel(COLUMNS, [
      { column: 'income', predicate: '> 50000' },
      { column: 'country', predicate: "= 'US'" },
    ])
    render(<FilterBar model={two.model} />)
    expect(screen.getByTestId('filter-toggle').textContent).toBe(
      'Filters · 2 active: income, country',
    )
  })

  it('renders the chips beside the toggle, never inside the button', () => {
    const { model } = fakeModel(COLUMNS, [
      { column: 'income', predicate: '> 50000' },
      { column: 'country', predicate: "= 'US'" },
    ])
    render(<FilterBar model={model} />)
    // The bar auto-opens on a non-empty filter list (uxc-4); collapse it to
    // reach the recommended collapsed posture.
    toggleBar()
    expect(screen.getByTestId('filter-toggle').getAttribute('aria-expanded')).toBe('false')

    const toggle = screen.getByTestId('filter-toggle')
    const chips = screen.getAllByTestId('filter-chip')
    expect(chips).toHaveLength(2)
    for (const chip of chips) {
      // Sibling, not descendant: a button may not contain interactive controls.
      expect(toggle.contains(chip)).toBe(false)
      expect(chip.closest('button')).toBeNull()
    }
    const header = screen.getByTestId('filter-chips-header')
    expect(header.previousElementSibling).toBe(toggle)
    expect(header.parentElement).toBe(toggle.parentElement)
    expect(chips.map((chip) => chip.getAttribute('data-col-name'))).toEqual(['income', 'country'])
    // The expanded body's own chip list is not rendered while collapsed, so no
    // chip appears twice.
    expect(screen.queryByTestId('filter-chips')).toBeNull()
  })

  it('removes a filter from a collapsed chip and restores the summary', async () => {
    const model = storeModel(COLUMNS)
    render(<FilterBar model={model} />)
    await act(async () => {
      await model.setFilters([{ column: 'income', predicate: '> 50000' }])
    })
    const toggle = screen.getByTestId('filter-toggle')
    toggleBar()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toBe('Filters · 1 active: income')

    fireEvent.click(control('filter-chip-remove', 'income'))

    await waitFor(() => {
      expect(toggle.textContent).toBe('Filters')
    })
    expect(model.filters).toEqual([])
    expect(screen.queryByTestId('filter-chip')).toBeNull()
    expect(screen.queryByTestId('filter-chips-header')).toBeNull()
  })
})

describe('FilterBar auto-open identity (uxc-4)', () => {
  it('re-opens a user-collapsed bar on a same-count programmatic replacement (identity, not count)', async () => {
    const model = storeModel(COLUMNS)
    render(<FilterBar model={model} />)

    // Rule A lands programmatically and auto-opens.
    await act(async () => {
      await model.setFilters([{ column: 'country', predicate: "= 'US'" }])
    })
    const toggle = screen.getByTestId('filter-toggle')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    // The user collapses over rule A.
    toggleBar()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    // Rule B replaces rule A at the same active count (1). The predicate
    // changed, so the bar must re-open instead of silently swapping under it.
    await act(async () => {
      await model.setFilters([{ column: 'income', predicate: '> 50000' }])
    })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByTestId('filter-chip').getAttribute('data-col-name')).toBe('income')
    expect(screen.getByTestId('filter-chip').querySelector('code')?.textContent).toBe(
      'income > 50000',
    )
  })

  it('honors the user-collapse latch across a same-identity programmatic re-set (latch is load-bearing)', async () => {
    const model = storeModel(COLUMNS)
    render(<FilterBar model={model} />)

    await act(async () => {
      await model.setFilters([{ column: 'country', predicate: "= 'US'" }])
    })
    const toggle = screen.getByTestId('filter-toggle')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    // The user collapses; the latch binds to this exact predicate.
    toggleBar()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    // A routine programmatic re-set with the same identity (fresh array, same
    // column:predicate) re-fires the effect but must match the latch and leave
    // the bar collapsed. Deleting the latch-match guard makes this fail.
    await act(async () => {
      await model.setFilters([{ column: 'country', predicate: "= 'US'" }])
    })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  it('does not force-open when filters empty out, then auto-opens a fresh filter', async () => {
    const model = storeModel(COLUMNS)
    render(<FilterBar model={model} />)

    await act(async () => {
      await model.setFilters([{ column: 'country', predicate: "= 'US'" }])
    })
    const toggle = screen.getByTestId('filter-toggle')
    toggleBar()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    // Emptying retires the latch but never force-opens the bar.
    await act(async () => {
      await model.setFilters([])
    })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    // A fresh filter after the empty state auto-opens (the latch for the old
    // set was retired, so this counts as a new set even if it repeats a
    // predicate).
    await act(async () => {
      await model.setFilters([{ column: 'country', predicate: "= 'US'" }])
    })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  })

  it('honors a collapse made mid-apply for the incoming set (collapse-during-apply policy (i))', async () => {
    const { model, flush } = blockingModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    // A user edit starts an apply that has not landed yet (pending).
    compose('income', 'gt', '50000')

    // While it is in flight the user collapses. Latching the *visible*
    // (pre-apply, empty) signature would let the incoming filter force-open
    // the bar over this deliberate collapse.
    const toggle = screen.getByTestId('filter-toggle')
    toggleBar()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    // The apply lands: the deliberate collapse survives the user's own edit.
    await act(async () => {
      flush()
    })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toBe('Filters · 1 active: income')
  })
})

describe('FilterBar compose row (ug-18 / UG-16)', () => {
  it('renders exactly one column/operator/value/Apply set and no builder wall', () => {
    const { model } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    expect(screen.getAllByTestId('filter-compose-column')).toHaveLength(1)
    expect(screen.getAllByTestId('filter-compose-operator')).toHaveLength(1)
    expect(screen.getAllByTestId('filter-compose-value')).toHaveLength(1)
    expect(screen.getAllByTestId('filter-compose-apply')).toHaveLength(1)
    expect(screen.getByText('Filter on:')).toBeTruthy()

    // The per-column builder wall is gone: none of its controls remain.
    for (const testId of [
      'filter-builder-column',
      'filter-builder-operator',
      'filter-builder-value',
      'filter-builder-apply',
    ]) {
      expect(screen.queryAllByTestId(testId)).toHaveLength(0)
    }
    expect(screen.queryAllByTestId('filter-active-row')).toHaveLength(0)
  })

  it("offers the schema columns and the selected column kind's operators", () => {
    const { model } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    expect(Array.from(composeColumn().options).map((option) => option.value)).toEqual([
      'income',
      'country',
      'signup_date',
      'active',
    ])
    // Default column = the first schema column (numeric), default operator =
    // that kind's first catalog entry; both catalogs are owned by
    // `filter-builder.test.ts` and compared through the shared helper here.
    expect(composeColumn().value).toBe('income')
    expect(composeOperatorIds()).toEqual(filterOperators('numeric').map((operator) => operator.id))

    fireEvent.change(composeColumn(), { target: { value: 'country' } })
    expect(composeOperatorIds()).toEqual(filterOperators('string').map((operator) => operator.id))

    fireEvent.change(composeColumn(), { target: { value: 'active' } })
    expect(composeOperatorIds()).toEqual(filterOperators('boolean').map((operator) => operator.id))
  })

  it.each([
    {
      name: 'numeric→string resets to eq, value input stays',
      change: 'column' as const,
      to: 'country',
      op: 'eq',
      hasValue: true,
    },
    {
      name: '→boolean resets to is-true, hides value input',
      change: 'column' as const,
      to: 'active',
      op: 'is-true',
      hasValue: false,
    },
    {
      name: 'operator is-null hides the value input',
      change: 'operator' as const,
      to: 'is-null',
      op: 'is-null',
      hasValue: false,
    },
  ])('$name', ({ change, to, op, hasValue }) => {
    const { model } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    if (change === 'column') {
      fireEvent.change(composeOperator(), { target: { value: 'gt' } })
      expect(composeOperator().value).toBe('gt')
      fireEvent.change(composeColumn(), { target: { value: to } })
    } else {
      fireEvent.change(composeOperator(), { target: { value: to } })
    }
    expect(composeOperator().value).toBe(op)
    // A boolean `= true` or a null-check operator takes no value, so the
    // input is gone; a value-requiring one keeps it.
    expect(screen.queryByTestId('filter-compose-value') !== null).toBe(hasValue)
  })

  it.each([
    { column: 'income', operator: 'gt', value: '50000', predicate: '> 50000' },
    {
      column: 'country',
      operator: 'contains',
      value: '50%',
      predicate: "LIKE '%50\\%%' ESCAPE '\\'",
    },
    {
      column: 'signup_date',
      operator: 'gte',
      value: '2025-01-04',
      predicate: ">= DATE '2025-01-04'",
    },
  ])(
    'compiles $column $operator $value into the exact predicate handed to setFilters',
    async ({ column, operator, value, predicate }) => {
      const { model, setFilters } = fakeModel(COLUMNS)
      render(<FilterBar model={model} />)
      ensureOpen()

      compose(column, operator, value)

      await waitFor(() => {
        expect(setFilters).toHaveBeenCalledWith([{ column, predicate }])
      })
    },
  )

  it('clears only the value after a successful apply and keeps the selection', async () => {
    const { model, setFilters } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    compose('country', 'contains', 'U')

    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(composeValue().value).toBe('')
    })
    expect(composeColumn().value).toBe('country')
    expect(composeOperator().value).toBe('contains')
  })

  it('applies on Enter in the value input', async () => {
    const { model, setFilters } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(composeColumn(), { target: { value: 'income' } })
    fireEvent.change(composeOperator(), { target: { value: 'gt' } })
    fireEvent.change(composeValue(), { target: { value: '50000' } })
    fireEvent.keyDown(composeValue(), { key: 'Enter' })

    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledWith([{ column: 'income', predicate: '> 50000' }])
    })
  })
})

describe('FilterBar client-side rejection (ux-4 / ug-18)', () => {
  it.each([
    {
      name: 'an empty value',
      column: 'income',
      operator: 'gt',
      value: undefined as string | undefined,
      message: 'Enter a value for this operator.',
    },
    {
      name: 'a non-numeric value for a numeric column',
      column: 'income',
      operator: 'gt',
      value: 'abc',
      message: 'That is not a number.',
    },
    {
      name: 'a malformed date',
      column: 'signup_date',
      operator: 'eq',
      value: '2025-02-30',
      message: 'Enter a date as YYYY-MM-DD.',
    },
  ])('rejects $name inline without calling setFilters', ({ column, operator, value, message }) => {
    const { model, setFilters } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    compose(column, operator, value)

    expect(setFilters).not.toHaveBeenCalled()
    const error = screen.getByTestId('filter-builder-error')
    expect(error.getAttribute('role')).toBe('alert')
    expect(error.textContent).toBe(message)
    expect(error.textContent).not.toMatch(/\r|\n/)
    // The rejection names the column it is about, so a column-scoped locator
    // (tests/e2e/a11y.spec.ts) keeps its association instead of matching any
    // future error element in the bar.
    expect(error.getAttribute('data-col-name')).toBe(column)
  })

  it('replaces the message on the next successful apply', async () => {
    const { model, setFilters } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    compose('income', 'gt', 'abc')
    expect(screen.getByTestId('filter-builder-error')).toBeTruthy()

    compose('income', 'gt', '50000')
    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledWith([{ column: 'income', predicate: '> 50000' }])
    })
    expect(screen.queryByTestId('filter-builder-error')).toBeNull()
  })
})

describe('FilterBar active filter rows (ug-18)', () => {
  it('pre-fills the current predicate and names the column', () => {
    const { model } = fakeModel(COLUMNS, [
      { column: 'income', predicate: '> 50000' },
      { column: 'country', predicate: "= 'US'" },
    ])
    render(<FilterBar model={model} />)
    ensureOpen()

    const rows = screen.getAllByTestId('filter-active-row')
    expect(rows.map((row) => row.getAttribute('data-col-name'))).toEqual(['income', 'country'])
    expect((control('filter-active-predicate', 'income') as HTMLInputElement).value).toBe('> 50000')
    expect((control('filter-active-predicate', 'country') as HTMLInputElement).value).toBe("= 'US'")
    // The label is the fixed column name, wired to the editable predicate.
    const label = document.querySelector(`label[for="${filterActivePredicateId('income')}"]`)
    expect(label?.textContent).toBe('income')
  })

  it("replaces one column's predicate through setFilters", async () => {
    const { model, setFilters } = fakeModel(COLUMNS, [
      { column: 'income', predicate: '> 50000' },
      { column: 'country', predicate: "= 'US'" },
    ])
    render(<FilterBar model={model} />)
    ensureOpen()

    const input = control('filter-active-predicate', 'income') as HTMLInputElement
    fireEvent.change(input, {
      target: { value: '> 60000' },
    })
    // The fidelity pin: what Apply hands over is the value the input displays
    // (never `''`, never a stale draft).
    expect(input.value).toBe('> 60000')
    fireEvent.click(control('filter-active-apply', 'income'))

    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledWith([
        { column: 'country', predicate: "= 'US'" },
        { column: 'income', predicate: '> 60000' },
      ])
    })
  })

  it('removes one filter with its Remove button, keeping the others', async () => {
    const { model, setFilters } = fakeModel(COLUMNS, [
      { column: 'income', predicate: '> 50000' },
      { column: 'country', predicate: "= 'US'" },
    ])
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.click(control('filter-active-remove', 'income'))

    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledWith([{ column: 'country', predicate: "= 'US'" }])
    })
  })

  it('applies an active-row edit on Enter', async () => {
    const { model, setFilters } = fakeModel(COLUMNS, [{ column: 'income', predicate: '> 50000' }])
    render(<FilterBar model={model} />)
    ensureOpen()

    const input = control('filter-active-predicate', 'income')
    fireEvent.change(input, { target: { value: 'IS NULL' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledWith([{ column: 'income', predicate: 'IS NULL' }])
    })
  })
})

describe('FilterBar removal surfaces (ug-18 round 2)', () => {
  it('has exactly one removal control per filter in each state', () => {
    const { model } = fakeModel(COLUMNS, [
      { column: 'income', predicate: '> 50000' },
      { column: 'country', predicate: "= 'US'" },
    ])
    render(<FilterBar model={model} />)
    ensureOpen()

    // Expanded: each filter has one removal control — its active row's Remove.
    expect(removalControls()).toHaveLength(2)
    expect(screen.queryAllByTestId('filter-chip-remove')).toHaveLength(0)
    for (const row of screen.getAllByTestId('filter-active-row')) {
      expect(row.querySelectorAll('[data-testid="filter-active-remove"]')).toHaveLength(1)
    }
    // The body chips survive as a DISPLAY surface (other panels assert their
    // code text) but carry no remove button of their own.
    expect(
      screen.getAllByTestId('filter-chip').map((chip) => chip.querySelector('code')?.textContent),
    ).toEqual(['income > 50000', "country = 'US'"])

    // Collapsed: the header chips are the only removal surface; the rows are
    // gone. Still exactly one control per filter.
    toggleBar()
    expect(removalControls()).toHaveLength(2)
    expect(screen.getAllByTestId('filter-chip-remove')).toHaveLength(2)
    expect(screen.queryAllByTestId('filter-active-remove')).toHaveLength(0)
  })
})

describe('FilterBar removal guard and rollback (ug-18 round 2)', () => {
  it('ignores a removal while an apply is in flight (pending guard)', async () => {
    const { model, flush } = blockingModel(COLUMNS, [{ column: 'income', predicate: '> 50000' }])
    const setFilters = vi.spyOn(model, 'setFilters')
    render(<FilterBar model={model} />)

    // A second apply (an edit of the same row) is in flight and has not landed.
    fireEvent.change(control('filter-active-predicate', 'income'), { target: { value: '> 60000' } })
    fireEvent.click(control('filter-active-apply', 'income'))
    expect(setFilters).toHaveBeenCalledTimes(1)

    // Removal is refused while that apply is pending: the control is disabled,
    // and `applyList`'s guard drops a call that reaches it anyway.
    const remove = control('filter-active-remove', 'income') as HTMLButtonElement
    expect(remove.disabled).toBe(true)
    fireEvent.click(remove)
    expect(setFilters).toHaveBeenCalledTimes(1)

    // The in-flight apply is the only thing that lands — nothing was removed.
    await act(async () => {
      flush()
    })
    expect(setFilters).toHaveBeenCalledTimes(1)
    expect(model.filters).toEqual([{ column: 'income', predicate: '> 60000' }])

    // The guard is a gate, not a permanent block: removal works once idle.
    fireEvent.click(control('filter-active-remove', 'income'))
    await act(async () => {
      flush()
    })
    expect(model.filters).toEqual([])
  })

  it('leaves restoration to the model and frames the refusal once (single setFilters per attempt)', async () => {
    const previous = [
      { column: 'income', predicate: '> 50000' },
      { column: 'country', predicate: "= 'US'" },
    ]
    const { model, setFilters } = failingModel(COLUMNS, {
      filters: previous,
      failures: [
        new FilterApplyError(
          'refused-before-change',
          new Error(
            'Binder Error: Referenced column "nope" not found in FROM clause!\n' +
              'LINE 1: SELECT * FROM "assay_t1" WHERE "nope" = 1',
          ),
        ),
      ],
    })
    render(<FilterBar model={model} />)

    fireEvent.click(control('filter-active-remove', 'income'))

    const error = await screen.findByTestId('filter-error')
    expect(error.getAttribute('role')).toBe('alert')
    expect(error.textContent).toBe(
      'The filter could not be applied: Binder Error: Referenced column "nope" not found in ' +
        'FROM clause. The previous filters are still in effect.',
    )
    expect(error.textContent).not.toMatch(/\r|\n/)
    // C02b — exactly ONE `setFilters` per attempt: the refusal is
    // all-before-commit and the model keeps the previous list effective, so
    // there is nothing for the bar to restore (C01 §7 single owner).
    expect(setFilters).toHaveBeenCalledTimes(1)
    expect(setFilters).toHaveBeenCalledWith([{ column: 'country', predicate: "= 'US'" }])
    expect(model.filters).toEqual(previous)
  })
})

describe('FilterBar SQL predicate escape hatch (ux-4 / ug-18)', () => {
  it('is a collapsed "SQL predicates" disclosure holding the per-column inputs', () => {
    const { model } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    const disclosure = screen.getByTestId('filter-sql-disclosure')
    expect(disclosure.tagName).toBe('DETAILS')
    expect(disclosure.hasAttribute('open')).toBe(false)
    expect(disclosure.querySelector('summary')?.textContent).toBe('SQL predicates')
    // The hint and the per-column inputs live inside the disclosure.
    expect(disclosure.contains(screen.getByTestId('filter-hint'))).toBe(true)
    expect(disclosure.contains(screen.getByTestId('filter-columns'))).toBe(true)
    expect(screen.getByTestId('filter-hint').textContent).toContain('("column" <predicate>)')
    expect(control('filter-input', 'country').closest('details')).toBe(disclosure)
  })

  it('still emits the raw fragment through setFilters', async () => {
    const { model, setFilters } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(control('filter-input', 'country'), { target: { value: "= 'US'" } })
    fireEvent.click(control('filter-apply', 'country'))

    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledWith([{ column: 'country', predicate: "= 'US'" }])
    })
  })

  it('applies a fragment on Enter', async () => {
    const { model, setFilters } = fakeModel(COLUMNS)
    render(<FilterBar model={model} />)
    ensureOpen()

    const input = control('filter-input', 'income')
    fireEvent.change(input, { target: { value: 'IS NOT NULL' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledWith([{ column: 'income', predicate: 'IS NOT NULL' }])
    })
  })
})

/**
 * UG-30 pin, extended by C02b: a rejected filter change renders ONE
 * single-line message. The FilterBar no longer restores anything itself — the
 * model owns the transaction, its single restoration attempt and the
 * `FilterApplyError.phase` classification (C01 §7), so the copy is derived
 * from the phase and the bar issues exactly one `setFilters` per attempt.
 */
describe('FilterBar engine-error framing (UG-30, C02b phases)', () => {
  it('renders a single-line, framed refusal and leaves restoration to the model', async () => {
    const refusal = new FilterApplyError(
      'refused-before-change',
      new Error(
        'Binder Error: Referenced column "nope" not found in FROM clause!\n' +
          'LINE 1: SELECT * FROM "assay_t1" WHERE "nope" = 1',
      ),
    )
    const { model, setFilters } = failingModel(COLUMNS, { failures: [refusal] })
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(control('filter-input', 'country'), { target: { value: "= 'US'" } })
    fireEvent.click(control('filter-apply', 'country'))

    const error = await screen.findByTestId('filter-error')
    expect(error.getAttribute('role')).toBe('alert')
    // The sentence is the shared phase mapping's own output (its cases are
    // owned by `filter-failure.test.ts`), not a second spelling here.
    expect(error.textContent).toBe(filterFailureCopy(refusal).message)
    expect(error.textContent).not.toMatch(/\r|\n/)
    expect(document.body.textContent).not.toContain('LINE 1')
    // One attempt, no compensating restore: the refused list was never in
    // effect, so the model still publishes the previous (empty) list.
    expect(setFilters).toHaveBeenCalledTimes(1)
    expect(setFilters).toHaveBeenCalledWith([{ column: 'country', predicate: "= 'US'" }])
    expect(model.filters).toEqual([])
    // A refusal offers no recovery control: re-applying IS the recovery.
    expect(screen.queryByTestId('filter-error-retry')).toBeNull()
    expect(screen.queryByTestId('filter-error-clear')).toBeNull()
  })

  it('renders the reload-failure copy for an accepted apply whose view could not reload (case b)', async () => {
    const VIOLENT = 'VIOLENT_SENTINEL'
    const { model, setFilters, refresh } = failingModel(COLUMNS, {
      failures: [
        new FilterApplyError(
          'accepted-reload-failed',
          new Error(`${VIOLENT}: the filtered count failed to execute\nLINE 1: SELECT ...`),
        ),
      ],
    })
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(control('filter-input', 'country'), { target: { value: "= 'US'" } })
    fireEvent.click(control('filter-apply', 'country'))

    const error = await screen.findByTestId('filter-error')
    expect(error.getAttribute('role')).toBe('alert')
    // C01 §10 decision 5: applied, view not reloaded. Never a rollback claim.
    expect(error.textContent).toBe(FILTER_RELOAD_FAILED_MESSAGE)
    expect(error.textContent).not.toContain('previous filters')
    expect(error.textContent).not.toContain('still in effect')
    // The reload error is diagnostics only — `model.reloadError` is never
    // rendered, so the sentinel and any engine text stay out of the DOM.
    expect(document.body.textContent).not.toContain(VIOLENT)
    expect(document.body.textContent).not.toContain('LINE 1')
    expect(error.textContent).not.toMatch(/\r|\n/)
    // One attempt; the accepted list is the model's business.
    expect(setFilters).toHaveBeenCalledTimes(1)

    // The recovery is the model's own reload: one `refresh()`, no filter write,
    // and the alert clears once the view actually reloads.
    const retry = screen.getByTestId('filter-error-retry') as HTMLButtonElement
    expect(retry.textContent).toBe('Retry')
    fireEvent.click(retry)
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(screen.queryByTestId('filter-error')).toBeNull()
    })
    expect(setFilters).toHaveBeenCalledTimes(1)
  })

  it('states the unknown filter list when a legacy restore also failed (restore-failed)', async () => {
    const { model, setFilters } = failingModel(COLUMNS, {
      failures: [
        new FilterApplyError(
          'restore-failed',
          new Error(
            'Binder Error: Referenced column "nope" not found in FROM clause!\n' +
              'LINE 1: SELECT * FROM "assay_t1" WHERE "nope" = 1',
          ),
        ),
      ],
    })
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(control('filter-input', 'country'), { target: { value: "= 'US'" } })
    fireEvent.click(control('filter-apply', 'country'))

    const error = await screen.findByTestId('filter-error')
    expect(error.getAttribute('role')).toBe('alert')
    expect(error.textContent).toBe(FILTER_RESTORE_FAILED_MESSAGE)
    // Neither list is claimed: no rollback promise may survive here.
    expect(error.textContent).not.toContain('still in effect')
    // No raw diagnostic, no engine vocabulary, no second line.
    expect(error.textContent).not.toContain('Binder Error')
    expect(error.textContent).not.toMatch(/\r|\n/)
    expect(document.body.textContent).not.toContain('LINE 1')
    // Exactly one attempt: the model's restore already failed, so a caller
    // retry would be a second guess at an unknown state.
    expect(setFilters).toHaveBeenCalledTimes(1)

    // The documented way out: Clear filters re-applies the empty list — the
    // one call that also clears the model's `filtersUnknown`.
    const clear = screen.getByTestId('filter-error-clear') as HTMLButtonElement
    expect(clear.textContent).toBe('Clear filters')
    fireEvent.click(clear)
    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledTimes(2)
    })
    expect(setFilters).toHaveBeenLastCalledWith([])
  })
})

/**
 * ug-19 (UG-19) pin: the bar's EXISTING single-flight `pending` transition is
 * reported to the host through the optional `onPendingChange` prop, so the grid
 * can expose `aria-busy` + the footer `Filtering…` status. The callback is
 * reporting only — the apply/rollback path, the disabled controls and the error
 * copy below are unchanged.
 */
describe('FilterBar pending transition reporting (ug-19)', () => {
  it('reports true for the in-flight apply and false once it settles', async () => {
    const { model, flush } = blockingModel(COLUMNS)
    const onPendingChange = vi.fn()
    render(<FilterBar model={model} onPendingChange={onPendingChange} />)
    ensureOpen()

    compose('income', 'gt', '50000')
    expect(onPendingChange.mock.calls).toEqual([[true]])
    // The controls are disabled while the epoch is in flight (unchanged).
    expect((composeApply() as HTMLButtonElement).disabled).toBe(true)

    await act(async () => {
      flush()
      for (let tick = 0; tick < 4; tick += 1) await Promise.resolve()
    })
    expect(onPendingChange.mock.calls).toEqual([[true], [false]])
  })

  it('reports false on a rejected apply too (the epoch ends on failure)', async () => {
    const { model } = failingModel(COLUMNS, { failures: [new Error('engine unavailable')] })
    const onPendingChange = vi.fn()
    render(<FilterBar model={model} onPendingChange={onPendingChange} />)
    ensureOpen()

    compose('income', 'gt', '50000')
    expect(onPendingChange.mock.calls).toEqual([[true]])

    await screen.findByTestId('filter-error')
    // One epoch: opened once, closed once — the rollback did not re-open it.
    expect(onPendingChange.mock.calls).toEqual([[true], [false]])
  })
})

/**
 * CO-2 (ug-23) pins: the chip React key must be **injective** in `(column,
 * predicate)`. The old `` `${column}:${predicate}` `` join was not — column
 * `a:b` with predicate `c` and column `a` with predicate `b:c` both joined to
 * `a:b:c`, so two distinct active filters became the same React child (React
 * reconciles by key: one surface can be reused for the other, and the
 * duplicate-key warning is the only trace). Every chip key site — the
 * removable collapsed-header chips and the display-only expanded-body list —
 * uses the shared `filterChipKey` helper.
 */
describe('FilterBar chip identity — injective keys (CO-2, ug-23)', () => {
  // The two pairs collide under the old join and are distinct filters.
  const COLON_COLUMN: FilterSpec = { column: 'a:b', predicate: 'c' }
  const COLON_PREDICATE: FilterSpec = { column: 'a', predicate: 'b:c' }
  // Both are real, distinct columns (a quoted identifier may contain `:`), so
  // the bar can address them through its normal surfaces.
  const COLLIDING_COLUMNS = [
    ...COLUMNS,
    { name: 'a:b', type: 'VARCHAR' },
    { name: 'a', type: 'VARCHAR' },
  ]

  /** Every React duplicate-key warning emitted while `run` executes. */
  async function duplicateKeyWarnings(run: () => Promise<void>): Promise<unknown[][]> {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await run()
      return spy.mock.calls.filter((call) => String(call[0]).includes('same key'))
    } finally {
      spy.mockRestore()
    }
  }

  /** A chip's rendered `<column> <predicate>` label (not its × control). */
  function chipLabel(chip: Element): string {
    return chip.querySelector('code')?.textContent ?? ''
  }

  it('is injective on the colliding pair, where the old join was not', () => {
    // The bug, stated directly: the retired join maps both filters to one key.
    expect(`${COLON_COLUMN.column}:${COLON_COLUMN.predicate}`).toBe(
      `${COLON_PREDICATE.column}:${COLON_PREDICATE.predicate}`,
    )
    // The helper does not.
    expect(filterChipKey(COLON_COLUMN)).not.toBe(filterChipKey(COLON_PREDICATE))
    // …and it is still stable for the same filter (a key, not a random id).
    expect(filterChipKey({ ...COLON_COLUMN })).toBe(filterChipKey(COLON_COLUMN))
  })

  it.each([
    { name: 'collapsed header', collapse: true },
    { name: 'expanded body', collapse: false },
  ])(
    'renders the colliding pair as two chips without duplicate-key warnings ($name)',
    async ({ collapse }) => {
      const model = storeModel(COLLIDING_COLUMNS)
      const warnings = await duplicateKeyWarnings(async () => {
        render(<FilterBar model={model} />)
        await act(async () => {
          await model.setFilters([COLON_COLUMN, COLON_PREDICATE])
        })
        if (collapse) toggleBar()
        else ensureOpen()
      })

      if (collapse) {
        expect(screen.getByTestId('filter-toggle').getAttribute('aria-expanded')).toBe('false')
        // Header: the removable chips are the only chip surface while collapsed.
        const chips = screen.getAllByTestId('filter-chip')
        expect(chips).toHaveLength(2)
        // Two different chips, not one child rendered twice (the header chip's own
        // text also contains its × control, so compare the label, not the row).
        expect(chips.map(chipLabel)).toEqual(['a:b c', 'a b:c'])
        expect(chips.map((chip) => chip.getAttribute('data-col-name'))).toEqual(['a:b', 'a'])
      } else {
        // Expanded body: the display-only list renders both chips, separately.
        const body = screen.getByTestId('filter-chips')
        expect(Array.from(body.children).map((chip) => chipLabel(chip))).toEqual(['a:b c', 'a b:c'])
        expect(Array.from(body.children).map((chip) => chip.getAttribute('data-col-name'))).toEqual(
          ['a:b', 'a'],
        )
      }
      // React only logs this when two children share a key.
      expect(warnings).toEqual([])
    },
  )

  it('removes each colliding filter independently from its own chip', async () => {
    const model = storeModel(COLLIDING_COLUMNS)
    render(<FilterBar model={model} />)
    await act(async () => {
      await model.setFilters([COLON_COLUMN, COLON_PREDICATE])
    })
    toggleBar()

    // Remove the FIRST filter through its own chip control.
    fireEvent.click(control('filter-chip-remove', 'a:b'))

    await waitFor(() => {
      expect(model.filters).toEqual([COLON_PREDICATE])
    })
    // A changed filter set force-opens the bar (uxc-4), so collapse again to
    // read the collapsed header chips.
    toggleBar()
    const remaining = screen.getAllByTestId('filter-chip')
    expect(remaining).toHaveLength(1)
    // Exactly the untouched filter survives — its own column, predicate and
    // removal control (not a reused node carrying the removed filter's props).
    expect(remaining[0] === undefined ? null : chipLabel(remaining[0])).toBe('a b:c')
    expect(remaining[0]?.getAttribute('data-col-name')).toBe('a')
    expect(control('filter-chip-remove', 'a').getAttribute('aria-label')).toBe(
      'Remove filter a b:c',
    )
    expect(screen.getByTestId('filter-toggle').textContent).toBe('Filters · 1 active: a')
  })
})

/**
 * WF-O1 (E04 filter-draft clarity) pins — design
 * [§3.1–§3.3 and §3.5](../../../../docs/process/handoff/20261120-e04-bounded-ux-design.md).
 *
 * One modest indication distinguishes a drafted filter edit from the applied
 * one: a control whose displayed draft differs **exactly** from the accepted
 * predicate for its column carries a `Not applied` marker, and that marker IS
 * the revert affordance (draft-only, no dispatch). Applying a predicate that is
 * already accepted — trimmed, the storage form — is a no-op: no dispatch, no
 * busy epoch, no error, marker cleared.
 *
 * The state table's other rows are preserved and asserted around this block
 * rather than replaced: untouched (no marker), invalid compose (unchanged
 * `role="alert"` line, no marker — the compose value is a new filter, not a
 * draft), cleared (a removal, so it DOES dispatch), programmatic replace
 * (re-seeds, retires the marker), busy (marker disabled), single failure
 * (existing copy; the still-unapplied draft stays marked), double
 * failure/unknown state (existing honesty copy, no new live region).
 */
describe('FilterBar draft-vs-accepted marker (WF-O1)', () => {
  it.each([
    {
      name: 'clean drafts render no marker and no phantom tab stop',
      column: 'income',
      testId: ACTIVE_MARKER,
      draft: null as string | null,
      previous: null as string | null,
      dirty: false,
    },
    {
      name: 'a whitespace-only difference is dirty',
      column: 'income',
      testId: ACTIVE_MARKER,
      draft: '> 50000 ',
      previous: null as string | null,
      dirty: true,
    },
    {
      name: 'an exact match after a dirty edit is clean again',
      column: 'income',
      testId: ACTIVE_MARKER,
      draft: '> 50000',
      previous: '> 50000 ' as string | null,
      dirty: false,
    },
    {
      name: 'an SQL-equivalent-looking predicate is dirty',
      column: 'income',
      testId: ACTIVE_MARKER,
      draft: '>= 50001',
      previous: null as string | null,
      dirty: true,
    },
    {
      name: 'a case-only difference on the SQL hatch is dirty (no case folding)',
      column: 'country',
      testId: HATCH_MARKER,
      draft: "= 'us'",
      previous: null as string | null,
      dirty: true,
    },
  ])('marks only on an EXACT mismatch — $name', ({ column, testId, draft, previous, dirty }) => {
    const { model } = fakeModel(COLUMNS, [INCOME, COUNTRY])
    render(<FilterBar model={model} />)
    ensureOpen()

    if (draft === null) {
      // Nothing is marked and nothing is described as dirty: the description
      // span exists only while its own input differs.
      expect(screen.queryAllByTestId(ACTIVE_MARKER)).toHaveLength(0)
      expect(screen.queryAllByTestId(HATCH_MARKER)).toHaveLength(0)
      for (const input of screen.getAllByTestId('filter-input')) {
        expect(input.getAttribute('aria-describedby')).toBeNull()
      }
      for (const input of screen.getAllByTestId('filter-active-predicate')) {
        expect(input.getAttribute('aria-describedby')).toBeNull()
      }
    } else {
      const target = testId === HATCH_MARKER ? hatchInput(column) : activeInput(column)
      if (previous !== null) {
        fireEvent.change(target, { target: { value: previous } })
        expect(markerFor(testId, column)).not.toBeNull()
      }
      fireEvent.change(target, { target: { value: draft } })
      expect(markerFor(testId, column) !== null).toBe(dirty)
      if (!dirty) expect(target.getAttribute('aria-describedby')).toBeNull()
    }
    // Untouched controls stay unmarked beside a dirty one.
    expect(markerFor(ACTIVE_MARKER, 'signup_date')).toBeNull()
  })

  it('is a native, quiet control with a value-free name and description wiring', () => {
    const { model } = fakeModel(COLUMNS, [INCOME])
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(activeInput('income'), { target: { value: '> 60000' } })
    const marker = markerFor(ACTIVE_MARKER, 'income')
    expect(marker).not.toBeNull()
    const input = activeInput('income')

    // A native button (Enter/Space are the platform default), not a status,
    // not a link.
    expect(marker?.tagName).toBe('BUTTON')
    expect(marker?.getAttribute('type')).toBe('button')
    expect(marker?.getAttribute('role')).toBeNull()
    expect(marker?.tabIndex).toBe(0)

    // Visible copy and accessible name are wired to the pinned constants; the
    // name never carries the current predicate value or dataset-dirtiness claim.
    expect(marker?.textContent).toBe(FILTER_DRAFT_MARKER_TEXT)
    expect(marker?.getAttribute('aria-label')).toBe(FILTER_DRAFT_MARKER_LABEL)
    expect(marker?.getAttribute('aria-label')).not.toContain('> 60000')
    expect(marker?.getAttribute('title')).toBeNull()

    // The description is wired through the input's aria-describedby: rendered
    // hidden text, not a live announcement, and value-free.
    const description = document.getElementById(input.getAttribute('aria-describedby') ?? '')
    expect(description).not.toBeNull()
    expect(description?.tagName).toBe('SPAN')
    expect(description?.getAttribute('data-testid')).toBe(ACTIVE_DESCRIPTION)
    expect(description?.textContent).toBe(FILTER_DRAFT_DESCRIPTION)
    expect(description?.className).toBe('visually-hidden')
    expect(input.getAttribute('aria-describedby')).toBe(description?.id)
    expect(document.getElementById(description?.id ?? '')).toBe(description)
    expect(description?.getAttribute('aria-live')).toBeNull()
    expect(description?.textContent).not.toContain('> 60000')
  })

  it('marks the SQL-hatch input through the same shared draft, value-free', () => {
    const { model } = fakeModel(COLUMNS, [COUNTRY])
    render(<FilterBar model={model} />)
    ensureOpen()

    expect(markerFor(HATCH_MARKER, 'country')).toBeNull()
    fireEvent.change(hatchInput('country'), { target: { value: "= 'SG'" } })

    const hatchMarker = markerFor(HATCH_MARKER, 'country')
    expect(hatchMarker).not.toBeNull()
    expect(hatchMarker?.textContent).toBe(FILTER_DRAFT_MARKER_TEXT)
    expect(hatchMarker?.getAttribute('aria-label')).toBe(FILTER_DRAFT_MARKER_LABEL)
    const description = document.getElementById(
      hatchInput('country').getAttribute('aria-describedby') ?? '',
    )
    expect(description?.textContent).toBe(FILTER_DRAFT_DESCRIPTION)
    expect(document.querySelectorAll(`[data-testid="${HATCH_DESCRIPTION}"]`)).toHaveLength(1)
    expect(hatchInput('country').getAttribute('aria-describedby')).not.toContain("= 'SG'")

    // One draft map, two controls: the active row for that column shows the
    // marker too, because it displays the same (now differing) draft.
    expect(markerFor(ACTIVE_MARKER, 'country')).not.toBeNull()
    // A column with no accepted filter is clean until it is typed into.
    expect(markerFor(HATCH_MARKER, 'income')).toBeNull()
  })

  it('does NOT mark the compose value input (a new filter, not a draft of an accepted one)', () => {
    const { model } = fakeModel(COLUMNS, [INCOME])
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(composeValue(), { target: { value: '60000' } })
    expect(composeValue().value).toBe('60000')
    expect(screen.queryAllByTestId(ACTIVE_MARKER)).toHaveLength(0)
    expect(screen.queryAllByTestId(HATCH_MARKER)).toHaveLength(0)
    // The compose row's own client-side rejection is unchanged and adds no
    // marker either.
    fireEvent.change(composeValue(), { target: { value: 'not a number' } })
    fireEvent.click(composeApply())
    expect(screen.getByTestId('filter-builder-error').getAttribute('role')).toBe('alert')
    expect(screen.queryAllByTestId(ACTIVE_MARKER)).toHaveLength(0)
  })

  it.each([
    {
      name: 'active row',
      markerId: ACTIVE_MARKER,
      column: 'income',
      accepted: '> 50000',
      dirty: '> 60000',
      input: activeInput,
    },
    {
      name: 'SQL hatch',
      markerId: HATCH_MARKER,
      column: 'country',
      accepted: "= 'US'",
      dirty: "= 'SG'",
      input: hatchInput,
    },
  ])(
    'marker activation reverts the drafted edit (draft-only) and refocuses its input ($name)',
    async ({ markerId, column, accepted, dirty, input }) => {
      const { model, setFilters } = fakeModel(COLUMNS, [INCOME, COUNTRY])
      const onPendingChange = vi.fn()
      render(<FilterBar model={model} onPendingChange={onPendingChange} />)
      ensureOpen()

      fireEvent.change(input(column), { target: { value: dirty } })
      expect(markerFor(markerId, column)).not.toBeNull()
      // One shared draft: the active row for the same column is marked too.
      expect(markerFor(ACTIVE_MARKER, column)).not.toBeNull()
      fireEvent.click(markerFor(markerId, column) as HTMLButtonElement)

      // The accepted predicate string is restored exactly, and the marker (and
      // its description) retire because the draft now matches accepted.
      expect(input(column).value).toBe(accepted)
      expect(markerFor(markerId, column)).toBeNull()
      expect(input(column).getAttribute('aria-describedby')).toBeNull()
      // The shared draft was reverted, so the active row is clean again too.
      expect(markerFor(ACTIVE_MARKER, column)).toBeNull()
      expect(activeInput(column).value).toBe(accepted)
      // Draft-only: no filter write, no busy epoch, no error, no engine call.
      await act(async () => {
        await Promise.resolve()
      })
      expect(setFilters).not.toHaveBeenCalled()
      expect(onPendingChange).not.toHaveBeenCalled()
      expect(screen.queryByTestId('filter-error')).toBeNull()
      // The marker unmounts, so focus must land on the input it belongs to.
      expect(document.activeElement).toBe(input(column))
    },
  )

  it('is disabled while an apply is pending, like every other bar control', async () => {
    const { model, flush } = blockingModel(COLUMNS, [INCOME])
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(activeInput('income'), { target: { value: '> 60000' } })
    expect((markerFor(ACTIVE_MARKER, 'income') as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(control('filter-active-apply', 'income'))
    expect((markerFor(ACTIVE_MARKER, 'income') as HTMLButtonElement).disabled).toBe(true)

    await act(async () => {
      flush()
    })
    // The accepted apply landed: the draft is re-seeded from the new list, so
    // the marker retires rather than lingering over applied state.
    expect(activeInput('income').value).toBe('> 60000')
    expect(markerFor(ACTIVE_MARKER, 'income')).toBeNull()

    // A fresh edit re-arms an enabled marker (nothing latches it disabled).
    fireEvent.change(activeInput('income'), { target: { value: '> 70000' } })
    expect((markerFor(ACTIVE_MARKER, 'income') as HTMLButtonElement).disabled).toBe(false)
  })

  it.each([
    { name: 'untouched row, Apply click', draft: null as string | null, submit: 'active-click' },
    { name: 'untouched row, Enter', draft: null as string | null, submit: 'active-enter' },
    { name: 'untouched SQL-hatch Apply', draft: null as string | null, submit: 'hatch-click' },
    { name: 'whitespace-only draft', draft: '  > 50000  ', submit: 'active-click' },
  ])(
    'a no-op Apply dispatches nothing, opens no epoch, and leaves the list order alone ($name)',
    async ({ draft, submit }) => {
      const model = storeModel(COLUMNS)
      const setFilters = vi.spyOn(model, 'setFilters')
      const onPendingChange = vi.fn()
      render(<FilterBar model={model} onPendingChange={onPendingChange} />)
      await act(async () => {
        await model.setFilters([INCOME, COUNTRY])
      })
      ensureOpen()
      setFilters.mockClear()

      if (draft !== null) {
        fireEvent.change(activeInput('income'), { target: { value: draft } })
        expect(markerFor(ACTIVE_MARKER, 'income')).not.toBeNull()
      }

      // Every submission path that would re-apply the accepted/trimmed predicate.
      await act(async () => {
        if (submit === 'active-click') fireEvent.click(control('filter-active-apply', 'income'))
        if (submit === 'active-enter') fireEvent.keyDown(activeInput('income'), { key: 'Enter' })
        if (submit === 'hatch-click') fireEvent.click(control('filter-apply', 'income'))
      })

      expect(setFilters).not.toHaveBeenCalled()
      expect(onPendingChange).not.toHaveBeenCalled()
      expect(screen.queryByTestId('filter-error')).toBeNull()
      // No reorder round trip: the accepted list is exactly as the model holds it.
      expect(model.filters).toEqual([INCOME, COUNTRY])
      // The draft is re-seeded to the storage form (what the accepted list holds),
      // so the display stops differing and every marker clears.
      expect(activeInput('income').value).toBe('> 50000')
      expect(markerFor(ACTIVE_MARKER, 'income')).toBeNull()
      expect(markerFor(HATCH_MARKER, 'income')).toBeNull()
    },
  )

  it('a real edit still dispatches, and the marker clears when accepted catches up', async () => {
    const model = storeModel(COLUMNS)
    render(<FilterBar model={model} />)
    await act(async () => {
      await model.setFilters([INCOME])
    })
    ensureOpen()

    fireEvent.change(activeInput('income'), { target: { value: '> 60000' } })
    expect(markerFor(ACTIVE_MARKER, 'income')).not.toBeNull()

    fireEvent.click(control('filter-active-apply', 'income'))
    await waitFor(() => {
      expect(model.filters).toEqual([{ column: 'income', predicate: '> 60000' }])
    })
    await waitFor(() => {
      expect(markerFor(ACTIVE_MARKER, 'income')).toBeNull()
    })
    expect(activeInput('income').value).toBe('> 60000')
  })

  it('an emptied draft is a removal, not a no-op (it is dirty, then dispatched)', async () => {
    const { model, setFilters } = fakeModel(COLUMNS, [INCOME])
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(activeInput('income'), { target: { value: '' } })
    expect(markerFor(ACTIVE_MARKER, 'income')).not.toBeNull()

    fireEvent.click(control('filter-active-apply', 'income'))
    await waitFor(() => {
      expect(setFilters).toHaveBeenCalledWith([])
    })
  })

  it.each([
    { name: 'dirty draft', acceptedFirst: false },
    { name: 'after an accepted apply', acceptedFirst: true },
  ])(
    'a programmatic replacement re-seeds the draft and retires the marker ($name)',
    async ({ acceptedFirst }) => {
      const model = storeModel(COLUMNS)
      const setFilters = vi.spyOn(model, 'setFilters')
      render(<FilterBar model={model} />)
      await act(async () => {
        await model.setFilters([INCOME])
      })
      ensureOpen()

      fireEvent.change(activeInput('income'), { target: { value: '> 60000' } })
      expect(activeInput('income').value).toBe('> 60000')
      if (acceptedFirst) {
        // An accepted apply seeds the draft (`applyList` → sync).
        fireEvent.click(control('filter-active-apply', 'income'))
        await waitFor(() => {
          expect(model.filters).toEqual([{ column: 'income', predicate: '> 60000' }])
        })
      } else {
        expect(markerFor(ACTIVE_MARKER, 'income')).not.toBeNull()
      }

      await act(async () => {
        await model.setFilters([{ column: 'income', predicate: '> 70000' }])
      })
      // The draft never outlives its filter: the row now shows the replacement
      // and the marker is gone.
      expect(activeInput('income').value).toBe('> 70000')
      expect(markerFor(ACTIVE_MARKER, 'income')).toBeNull()
      expect(activeInput('income').getAttribute('aria-describedby')).toBeNull()
      setFilters.mockClear()

      // WF-O1: the re-seeded draft IS the accepted predicate, so this Apply
      // dispatches nothing at all — the replacement survives untouched.
      await act(async () => {
        fireEvent.click(control('filter-active-apply', 'income'))
      })
      expect(setFilters).not.toHaveBeenCalled()
      expect(model.filters).toEqual([{ column: 'income', predicate: '> 70000' }])
    },
  )

  it('a refused apply keeps its existing copy, and the still-unapplied draft stays marked', async () => {
    const { model, setFilters } = failingModel(COLUMNS, {
      filters: [INCOME],
      failures: [new FilterApplyError('refused-before-change', new Error('Binder Error: nope'))],
    })
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(activeInput('income'), { target: { value: '> 60000' } })
    fireEvent.click(control('filter-active-apply', 'income'))

    const error = await screen.findByTestId('filter-error')
    expect(error.getAttribute('role')).toBe('alert')
    expect(error.textContent).toContain('The previous filters are still in effect.')
    expect(setFilters).toHaveBeenCalledTimes(1)
    // One write, and the accepted list is still the previous one — so the typed
    // draft really is unapplied and the marker keeps saying exactly that (it
    // describes input vs accepted, never the failed attempt).
    expect(model.filters).toEqual([INCOME])
    expect(activeInput('income').value).toBe('> 60000')
    expect(markerFor(ACTIVE_MARKER, 'income')).not.toBeNull()
  })

  it('the double-failure state keeps its honesty copy and gains no live region', async () => {
    const { model } = failingModel(COLUMNS, {
      filters: [INCOME],
      failures: [new FilterApplyError('restore-failed', new Error('Binder Error: nope'))],
    })
    render(<FilterBar model={model} />)
    ensureOpen()

    fireEvent.change(hatchInput('income'), { target: { value: '> 60000' } })
    fireEvent.click(control('filter-apply', 'income'))

    const error = await screen.findByTestId('filter-error')
    expect(error.getAttribute('role')).toBe('alert')
    // Byte-exact existing copy (WF-O1 does not touch the double-failure text):
    // unknown state, no rollback claim, the Clear/re-apply recovery named.
    expect(error.textContent).toBe(FILTER_RESTORE_FAILED_MESSAGE)
    expect(error.textContent).toContain('The filters now in effect are unknown')
    expect(error.textContent).not.toContain('still in effect')
    // No new live region, no status/banner treatment: the marker is rendered
    // text on an operable control, and the alert set is unchanged.
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(0)
    expect(screen.queryAllByRole('status')).toHaveLength(0)
    expect(markerFor(HATCH_MARKER, 'income')?.getAttribute('role')).toBeNull()
    // The draft is still not the accepted predicate, so the marker remains.
    expect(markerFor(HATCH_MARKER, 'income')).not.toBeNull()
  })
})
