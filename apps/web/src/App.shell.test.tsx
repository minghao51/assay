// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EngineTableHandle } from '@assay/engine-duckdb'
import { App } from './App'
import { IDLE_CAPABILITY } from './lib/app'
import { WelcomeBlock } from './workbench/WelcomeBlock'
import type { ArrowTableLike } from './grid/provider'

/**
 * q-15 — workbench shell slice 2 (spec docs/product/05-workbench-shell.md §3;
 * ADR 0044), driven through the REAL App composition root with only the
 * picker/engine boundaries faked (the `App.headings` posture).
 *
 * Test-audit (2026-12-05): this file keeps what App alone can prove. Where a
 * faster unit/component test — or an e2e spec — owns a claim by name, the
 * App-level copy is delegated to it and the owner is named in a comment.
 *
 * What this file pins:
 *
 * 1. **Two-pane DOM.** The tool pane (nav + ten tool sections) renders before
 *    the center column (grid + record dock): the tools-left reading order the
 *    ADR rules. The <1024px stack order is a CSS `order` concern (index.css),
 *    not DOM — so the heading map is stable across layouts. The full
 *    twelve-section DOM ORDER is owned by `tests/e2e/shell.spec.ts` and
 *    `App.headings.test.tsx`; only the pane/center split is pinned here.
 * 2. **Grid is the persistent center.** The grid section is always mounted and
 *    sits in the center column; collapsing it (or the tool pane to a rail) never
 *    unmounts it.
 * 3. **Disclosure discipline.** First paint expands exactly one tool section
 *    (Schema — an inner-disclosure panel) and collapses every managed tool
 *    section; expansion is non-exclusive (opening one never closes another), so
 *    a validate→jump→edit round-trip can hold several tools open.
 * 4. **Sticky nav.** The nav follows the ug-22 reading order (schema, filters,
 *    grid, validation, compare, sql, editing, history, export, record, profile,
 *    pipeline — ADR 0044 / D14 + the q-15 placement ruling authorize the nav
 *    order only, no DOM reorder), exposes all twelve anchors in that order with
 *    pipeline last, groups them by task without a wrapper element, and clicking
 *    one expands its target section.
 * 5. **rd-3b focus rescue.** When the focused panel stops being rendered, focus
 *    lands on the checked task radio; when it is still rendered, focus is
 *    untouched. (The exposure rule the guard reads is owned by
 *    `shell-visibility.test.ts` and `tests/e2e/workbench-visibility.spec.ts`.)
 * 6. **Pane rail.** The pane toggle collapses the tool pane to a rail without
 *    touching the center column, and it carries its OWN action-reflecting
 *    accessible name (CO-3, ug-23) — never the nav landmark's "Workbench
 *    sections".
 */

const FAKE_HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }

const FAKE_SCHEMA: readonly { name: string; type: string }[] = [
  { name: 'id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
]

function fakeBatch(): ArrowTableLike {
  const columns = [{ get: () => 1 }, { get: () => 'SG' }]
  return {
    numRows: 1,
    numCols: columns.length,
    getChildAt: (index: number) => columns[index] ?? null,
  }
}

vi.mock('@assay/data-sources/browser', () => ({
  pickDataFile: async (): Promise<{ source: { getFile: () => Promise<File> } }> => ({
    source: { getFile: async () => new File(['id\n1\n'], 'shell.jsonl') },
  }),
}))

vi.mock('./lib/engine', () => ({
  engineClient: {
    open: async () => FAKE_HANDLE,
    schema: async () => FAKE_SCHEMA,
    rowCount: async () => 1,
    fetchRange: async () => ({ batch: fakeBatch(), hasMore: false }),
  },
}))

// Real SqlPanel/ProfilePanel render (their sections are part of the shell)
// but never call the engine on mount, so no query/profile fakes are needed.

afterEach(cleanup)

/**
 * rd-3b focus guard: this environment computes NO layout, so
 * `getComputedStyle(section).display` is the only thing the guard can be told
 * about a stylesheet it cannot apply. These tests therefore STUB the layout for
 * one section and nothing else: the stub stands in for the browser's
 * `@media (min-width: 1024px)` evaluation, which the real-layout assertions in
 * `tests/e2e/workbench-visibility.spec.ts` (F-2) own. Every other element still
 * resolves through the real implementation.
 */
const REAL_GET_COMPUTED_STYLE = window.getComputedStyle

afterEach(() => {
  window.getComputedStyle = REAL_GET_COMPUTED_STYLE
})

/** Report `display: <value>` for exactly one element (the layout stub). */
function stubSectionDisplay(section: HTMLElement, display: string): void {
  window.getComputedStyle = ((element: Element, pseudoElement?: string | null) =>
    element === section
      ? ({ display } as unknown as CSSStyleDeclaration)
      : REAL_GET_COMPUTED_STYLE.call(
          window,
          element,
          pseudoElement,
        )) as typeof window.getComputedStyle
}

/**
 * UI-RD-01 (2026-11-04): the section links are rendered in task membership
 * order — Explore (schema, filters, sql, profile), Check (validation,
 * compare), Change (editing, history, export), Prepare (pipeline), then the
 * Grid/Record workspace anchors. The DOM stays flat with one deliberate
 * within-Change reorder (History before Export); there are no task wrappers.
 */
const NAV_ORDER = [
  'schema',
  'filters',
  'sql',
  'profile',
  'validation',
  'compare',
  'editing',
  'history',
  'export',
  'pipeline',
  'grid',
  'record',
] as const

/** The tool-pane half of the two-pane DOM: tools-left, then the center column. */
const TOOL_DOM_ORDER = [
  'schema',
  'editing',
  'history',
  'export',
  'validation',
  'compare',
  'filters',
  'sql',
  'profile',
  'pipeline',
] as const

/** Tool sections whose shell owns the shared `section-toggle-<id>` disclosure. */
const MANAGED_TOOL_SECTIONS = [
  'editing',
  'export',
  'history',
  'validation',
  'compare',
  'sql',
  'pipeline',
] as const

/** The task nav's membership, exactly as the sticky nav groups it. */
const NAV_TASK_GROUPS = [
  { task: 'explore', ids: ['schema', 'filters', 'sql', 'profile'] },
  { task: 'check', ids: ['validation', 'compare'] },
  { task: 'change', ids: ['editing', 'history', 'export'] },
  { task: 'prepare', ids: ['pipeline'] },
] as const

/**
 * One row per sticky-nav claim: a link (its position, `href` and resolving
 * anchor) or a group (its exact membership). Two tables, one test — only App
 * can prove the nav is built from the section registry in this order.
 */
type NavRow =
  | { readonly kind: 'link'; readonly label: string; readonly id: (typeof NAV_ORDER)[number] }
  | {
      readonly kind: 'group'
      readonly label: string
      readonly task: string
      readonly ids: readonly string[]
    }

const NAV_ROWS: readonly NavRow[] = [
  ...NAV_ORDER.map((id): NavRow => ({ kind: 'link', label: `link ${id}`, id })),
  ...NAV_TASK_GROUPS.map((group): NavRow => ({
    kind: 'group',
    label: `task group ${group.task}`,
    task: group.task,
    ids: group.ids,
  })),
  // Workspace anchors are not task sections: they group on their own.
  { kind: 'group', label: 'workspace group', task: 'workspace', ids: ['grid', 'record'] },
]

async function open(): Promise<void> {
  render(<App />)
  await act(async () => {
    fireEvent.click(screen.getByTestId('open-button'))
  })
  await screen.findByTestId('schema-section')
}

describe('q-15 — workbench two-pane shell', () => {
  it('renders the tool pane before the center column, grid in the center', async () => {
    await open()

    const tools = document.querySelectorAll('.workbench-tools .workbench-section')
    expect(Array.from(tools).map((section) => section.getAttribute('data-section'))).toEqual([
      ...TOOL_DOM_ORDER,
    ])

    const center = document.querySelectorAll('.workbench-center .workbench-section')
    expect(Array.from(center).map((section) => section.getAttribute('data-section'))).toEqual([
      'grid',
      'record',
    ])

    // The full twelve-section DOM order is NOT re-pinned here: it is owned by
    // `tests/e2e/shell.spec.ts` (`every section renders in the two-pane DOM
    // order with matching anchors`) and by the h2 map in
    // `App.headings.test.tsx`.
  })

  it.each([
    { label: 'on first paint', opens: [] as readonly string[], expanded: ['grid'] },
    {
      label: 'after opening Editing and then Export',
      opens: ['editing', 'export'],
      expanded: ['grid', 'editing', 'export'],
    },
  ])('keeps exactly the opened tool sections expanded ($label)', async ({ opens, expanded }) => {
    await open()

    // Non-exclusive disclosure: opening one section never closes another, so a
    // validate→jump→edit round-trip can hold several tools open.
    for (const id of opens) {
      await act(async () => {
        fireEvent.click(screen.getByTestId(`section-toggle-${id}`))
      })
    }

    for (const id of ['grid', ...MANAGED_TOOL_SECTIONS] as const) {
      expect(screen.getByTestId(`section-toggle-${id}`).getAttribute('aria-expanded'), id).toBe(
        expanded.includes(id) ? 'true' : 'false',
      )
    }

    // Inner-disclosure Schema is the one open tool section at first paint.
    expect(screen.getByTestId('schema-toggle').getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByTestId('filter-toggle').getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByTestId('profile-toggle').getAttribute('aria-expanded')).toBe('false')
    // Schema/Filters/Profile/Record keep their own equivalent disclosure and
    // get NO second shell toggle (the owned-subtitle half of this rule lives in
    // `App.section-purposes.test.tsx`).
    for (const id of ['schema', 'filters', 'profile', 'record']) {
      expect(
        screen.queryByTestId(`section-toggle-${id}`),
        `${id} keeps its own disclosure`,
      ).toBeNull()
    }
  })

  it('collapses and re-expands a managed section while keeping it mounted', async () => {
    await open()

    const toggle = screen.getByTestId('section-toggle-editing')
    const body = document.getElementById('section-editing-content')
    expect(body).not.toBeNull()
    const toolbar = screen.getByTestId('edit-toolbar')

    await act(async () => {
      fireEvent.click(toggle)
    })
    // CSS-only collapse: the same nodes stay mounted through the transition
    // (grid/fetch + memo invariants). The `aria-expanded`/`hidden` pairs this
    // block used to re-pin are owned by `workbench/WorkbenchSection.test.tsx`.
    expect(document.getElementById('section-editing-content')).toBe(body)
    expect(screen.getByTestId('edit-toolbar')).toBe(toolbar)

    await act(async () => {
      fireEvent.click(toggle)
    })
    expect(document.getElementById('section-editing-content')).toBe(body)
    expect(screen.getByTestId('edit-toolbar')).toBe(toolbar)

    // The one sentence pin this block keeps: THIS FILE IS CURRENTLY ITS ONLY
    // HOME for the byte-exact overlay sentence (`EditToolbar` renders it;
    // `tests/e2e/theme.spec.ts` only checks the 'the opened file is never
    // modified' substring as part of a token/contrast probe).
    expect(screen.getByTestId('edit-overlay-explanation').textContent).toBe(
      'Edits are staged in this session; the opened file is never modified. Export writes a copy.',
    )
  })

  it.each(NAV_ROWS)('pins the sticky nav — $label', async (row) => {
    await open()

    const nav = screen.getByTestId('section-nav')

    if (row.kind === 'link') {
      const linkIds = Array.from(nav.querySelectorAll('a')).map((link) =>
        link.getAttribute('data-testid'),
      )
      expect(linkIds).toEqual(NAV_ORDER.map((id) => `section-nav-${id}`))
      // q-15 placement ruling: pipeline stays the last TOOL section in the nav;
      // the Grid/Record workspace anchors follow it.
      expect(linkIds[9]).toBe('section-nav-pipeline')
      expect(linkIds.slice(10)).toEqual(['section-nav-grid', 'section-nav-record'])
      // Explore reads filters before grid, and grid is a workspace anchor.
      expect(linkIds.indexOf('section-nav-filters')).toBeLessThan(
        linkIds.indexOf('section-nav-grid'),
      )

      const link = screen.getByTestId(`section-nav-${row.id}`)
      expect(link.getAttribute('href')).toBe(`#section-${row.id}`)
      // The anchor resolves to the section it names.
      expect(document.getElementById(`section-${row.id}`)).not.toBeNull()
      return
    }

    // Grouping is exact, and task membership adds NO wrapper: the pane stays
    // one flat list of ten tool sections (the Change reorder — History before
    // Export — lives in the nav only, which the link order above has already
    // pinned).
    const group = screen.getByTestId(`section-nav-group-${row.task}`)
    expect(
      Array.from(group.querySelectorAll('a')).map((link) => link.getAttribute('data-testid')),
    ).toEqual(row.ids.map((id) => `section-nav-${id}`))
    expect(document.querySelectorAll('.workbench-tools-body > .workbench-section')).toHaveLength(10)
  })

  /**
   * rd-3b F-2, proved deterministically. The browser cannot isolate the guard:
   * every user-reachable task change in Chromium already moves focus (a real
   * click focuses the radio, TaskNav focuses it on arrow keys, the reveal seams
   * focus their target), so `tests/e2e/workbench-visibility.spec.ts` pins the
   * user-visible guarantee rather than the guard's own branch. Here the branch
   * IS reachable, because a JSDOM `fireEvent.click` does not move focus: focus
   * stays inside the SQL panel while the task changes, exactly the state the
   * guard exists for. The layout is stubbed (see `stubSectionDisplay`) because
   * no stylesheet is applied in this environment, so one row proves the rescue
   * and the other proves the guard stays inert.
   */
  it.each([
    {
      label: 'the focused panel stops being rendered',
      display: 'none',
      rescue: true,
    },
    {
      label: 'the focused panel is still rendered',
      display: 'block',
      rescue: false,
    },
  ])('keeps focus safe when the layout changes ($label)', async ({ display, rescue }) => {
    await open()
    fireEvent.click(screen.getByTestId('section-toggle-sql'))
    const input = screen.getByTestId('sql-input') as HTMLTextAreaElement
    input.focus()
    expect(document.activeElement).toBe(input)

    const sqlSection = document.getElementById('section-sql')
    expect(sqlSection).not.toBeNull()
    if (sqlSection === null) return
    // Layout stub: `display: none` is the ≥1024px rule for every task except
    // the one that owns the section (Change is being chosen); `display: block`
    // is the <1024px stack, where the guard must not steal focus.
    stubSectionDisplay(sqlSection, display)

    await act(async () => {
      fireEvent.click(screen.getByTestId('task-change'))
    })

    expect(sqlSection.contains(input)).toBe(true)
    if (rescue) {
      // Focus left the now-hidden subtree and landed on the checked radio.
      expect(document.activeElement).toBe(screen.getByTestId('task-change'))
      expect(screen.getByTestId('task-change').getAttribute('aria-checked')).toBe('true')
      return
    }
    expect(document.activeElement).toBe(input)
    expect(document.activeElement).not.toBe(screen.getByTestId('task-change'))
  })

  /**
   * R-07/nav regression: activating a sticky-nav link reveals its target even
   * when that target is currently collapsed — the Grid case covers a section
   * that starts OPEN and is collapsed by the user, the Validation case one that
   * starts closed.
   */
  it.each([
    { label: 'a collapsed Grid from its workspace anchor', id: 'grid', preCollapse: true },
    { label: 'a closed Validation from its task link', id: 'validation', preCollapse: false },
  ])('expands the target section when its nav link is activated ($label)', async (row) => {
    await open()

    const toggle = screen.getByTestId(`section-toggle-${row.id}`)
    expect(toggle.getAttribute('aria-expanded')).toBe(row.preCollapse ? 'true' : 'false')
    if (row.preCollapse) {
      fireEvent.click(toggle)
      expect(toggle.getAttribute('aria-expanded')).toBe('false')
    }

    await act(async () => {
      fireEvent.click(screen.getByTestId(`section-nav-${row.id}`))
    })

    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(`section-${row.id}-content`)?.hasAttribute('hidden')).toBe(false)
    if (row.id === 'grid') expect(screen.getByTestId('grid')).toBeTruthy()
  })

  it('keeps the grid mounted and in the center when the pane collapses to a rail', async () => {
    await open()

    // The grid is mounted before and after the rail collapse.
    expect(screen.getByTestId('grid')).toBeTruthy()
    const toggle = screen.getByTestId('pane-toggle')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    await act(async () => {
      fireEvent.click(toggle)
    })

    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.getElementById('workbench-tools-body')?.hasAttribute('hidden')).toBe(true)
    // Same mounted grid (rendering position only — no data-flow change).
    expect(screen.getByTestId('grid')).toBeTruthy()
    expect(screen.getByTestId('section-toggle-grid').getAttribute('aria-expanded')).toBe('true')
  })

  /**
   * CO-3 (ug-23): the pane toggle and the in-pane nav used to share the
   * accessible name "Workbench sections", so one name covered a `button` and a
   * `navigation` — a role-insensitive name lookup could not tell the control
   * from the landmark. The toggle now names its action and tracks the state
   * `aria-expanded` publishes; the nav keeps "Workbench sections" verbatim.
   */
  it('gives the pane toggle its own action name, distinct from the nav landmark', async () => {
    await open()

    const landmark = screen.getByRole('navigation', { name: 'Workbench sections' })
    const toggle = screen.getByRole('button', { name: 'Collapse workbench pane' })
    expect(toggle).toBe(screen.getByTestId('pane-toggle'))
    // The two accessible names genuinely differ…
    expect(toggle.getAttribute('aria-label')).not.toBe(landmark.getAttribute('aria-label'))
    // …and neither name leaks onto the other role (the defect this fixes).
    expect(screen.queryByRole('button', { name: 'Workbench sections' })).toBeNull()

    // The name mirrors the state it acts on.
    await act(async () => {
      fireEvent.click(toggle)
    })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: 'Expand workbench pane' })).toBe(toggle)
    // A stale collapse label would still describe the previous state.
    expect(screen.queryByRole('button', { name: 'Collapse workbench pane' })).toBeNull()

    // Expanding restores the collapse label (the mapping is state, not order).
    await act(async () => {
      fireEvent.click(toggle)
    })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: 'Collapse workbench pane' })).toBe(toggle)
  })
})

/**
 * WF-03 subpart 1 (WFD-05 selection §1, 2026-11-23) — the guide's ONE opener
 * moved out of the open-flow line and into the header cluster, beside the
 * Settings opener. What this block pins, and nothing else:
 *
 * 1. exactly one opener in `idle` and in `ready`, a direct child of the
 *    cluster that also holds the Settings opener (the move itself), with no
 *    second "Help" button anywhere for any breakpoint;
 * 2. the open-flow control line no longer contains it — the ready stack's line
 *    box is the Open control's alone, which is what keeps the ≤140px
 *    ready-workspace top a measured (not assumed) fact.
 *
 * The guard (`helpBlocked || intent.kind !== 'none'`) and the focus return onto
 * the moved control are NOT re-pinned here: they belong to
 * `help/WorkbenchHelp.test.tsx` (per-surface guard table, close paths) and to
 * the browser leg in `tests/e2e/workbench-help.spec.ts`.
 */
describe('WF-03 subpart 1 — the guide opener lives in the header cluster', () => {
  it('renders exactly one opener in idle and in ready, beside the Settings opener', async () => {
    render(<App />)
    const cluster = screen.getByTestId('header-controls')
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')

    const idleOpeners = screen.getAllByTestId('help-open')
    expect(idleOpeners).toHaveLength(1)
    expect(idleOpeners[0]?.parentElement).toBe(cluster)
    expect(cluster.contains(screen.getByTestId('settings-toggle'))).toBe(true)
    // One Help control, no responsive duplicate at any breakpoint.
    expect(screen.getAllByRole('button', { name: 'Help' })).toHaveLength(1)

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await screen.findByTestId('schema-section')

    const readyOpeners = screen.getAllByTestId('help-open')
    expect(readyOpeners).toHaveLength(1)
    expect(readyOpeners[0]?.parentElement).toBe(cluster)
    expect(screen.getAllByRole('button', { name: 'Help' })).toHaveLength(1)
    // The moved control is no longer part of the ready stack's control line.
    expect(screen.getByTestId('open-flow').querySelector('[data-testid="help-open"]')).toBeNull()
  })
})

/**
 * WF-03 subpart 3 (WFD-05 selection §1, 2026-11-23) — the idle-only welcome
 * block. App renders `<WelcomeBlock />` inside its existing
 * `phase.kind === 'idle'` region (the uxv-4 insertion pattern); this block
 * pins the composition facts that are this row's: every visible line is one of
 * the existing `lib/app.ts` constants, as a direct child of the block, and the
 * block is present in `idle` and gone once the frame is `ready`. The `opening`
 * and `error` absence legs live in the unchanged `App.open-status.test.tsx`
 * (`does not render the welcome copy while opening` / `… on an open error`),
 * which is why this suite adds no engine deferral or failure mock of its own.
 *
 * Copy OWNERSHIP: the constants' values are pinned in `lib/app.test.ts` and the
 * rendered strings in `tests/e2e/smoke.spec.ts`, so only one constant is
 * byte-checked here.
 */
describe('WF-03 subpart 3 — the idle welcome block composes existing constants', () => {
  it('renders each existing IDLE_* constant as a direct child of the block', () => {
    render(<WelcomeBlock />)
    const root = screen.getByTestId('idle-intro')

    for (const testId of [
      'idle-capability',
      'idle-formats',
      'idle-engine-line',
      'idle-engine-note',
      'idle-drop-hint',
    ]) {
      const line = screen.getByTestId(testId)
      expect(line.parentElement, `${testId} stays a direct child of the block`).toBe(root)
      expect(line.tagName, `${testId} stays a paragraph`).toBe('P')
    }
    // One constant is still byte-checked end to end (the wiring, not the copy:
    // the literals are owned by `lib/app.test.ts` and the rendered strings by
    // the e2e smoke spec).
    expect(screen.getByTestId('idle-capability').textContent).toBe(IDLE_CAPABILITY)

    // Static copy: no control, heading, live region or focus target of its own.
    expect(root.querySelectorAll('button, a, input, select, textarea, [tabindex]')).toHaveLength(0)
    expect(root.querySelectorAll('h1, h2, h3, h4, h5, h6')).toHaveLength(0)
    expect(root.querySelectorAll('[aria-live]')).toHaveLength(0)
    expect(screen.queryByRole('status')).toBeNull()
    cleanup()
  })

  it('renders App’s classified drop notice, and nothing when there is none', () => {
    // The approved copy of each drop class is owned by `tests/e2e/drop-open.spec.ts`
    // (`toHaveText(DROP_WITHOUT_FILE)`); this pin covers the component's own
    // seam only — whatever App classifies is rendered verbatim, into one polite
    // status region, and nothing renders when there is no notice.
    render(<WelcomeBlock dropNotice="that drop had no file" />)
    const notice = screen.getByTestId('drop-notice')
    expect(notice.textContent).toBe('that drop had no file')
    expect(notice.getAttribute('role')).toBe('status')
    cleanup()

    render(<WelcomeBlock />)
    expect(screen.queryByTestId('drop-notice')).toBeNull()
  })

  it('is present in idle and absent once a dataset is ready', async () => {
    render(<App />)
    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('idle')
    expect(screen.getByTestId('idle-intro')).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-button'))
    })
    await screen.findByTestId('schema-section')

    expect(screen.getByTestId('open-status').getAttribute('data-phase')).toBe('ready')
    expect(screen.queryByTestId('idle-intro')).toBeNull()
    expect(screen.queryByTestId('idle-capability')).toBeNull()
    expect(screen.queryByTestId('idle-drop-hint')).toBeNull()
  })
})
