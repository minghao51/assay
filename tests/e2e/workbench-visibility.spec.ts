import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { activateTask, expandAllSections, openFixture, openSection } from './support/fixtures'
import {
  bindContract,
  bindSourceDataset,
  openPipelineDocument,
  runPipelineToGate,
  watchFileChoosers,
  writeGatePipelineFixture,
} from './support/pipeline-panel'
import { row, waitForReadyRow } from './support/grid'

/**
 * rd-3b — conditional task visibility in a real browser (the actual acceptance
 * for the slice).
 *
 * At ≥1024px only the active task's tool sections are EXPOSED; the others are
 * `display: none` but stay MOUNTED, so a task switch re-mounts nothing and
 * loses no draft, overlay cursor or scroll position. The section-link groups
 * follow the same rule (active task + Workspace). Below 1024px nothing is
 * filtered (ADR 0044 narrow contract). Grid and Record are workspace and are
 * never filtered.
 *
 * Everything here is a real-browser measurement (`getComputedStyle`,
 * `document.activeElement`, real gestures, real worker traffic) because the
 * unit suites cannot apply a stylesheet — `apps/web/src/shell-visibility.test.ts`
 * pins the rule SHAPES and the `data-task` wiring, and
 * `apps/web/src/App.shell.test.tsx` pins the per-task attributes; those are
 * structural pins, not exposure proof.
 *
 * Privacy (ADR 0025): no cell value, filename or path is asserted or logged.
 */

const CUSTOMERS = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')

/** The ten tool sections and the task that owns each (the CSS rule's key). */
const SECTION_TASK: Readonly<Record<string, string>> = {
  schema: 'explore',
  filters: 'explore',
  sql: 'explore',
  profile: 'explore',
  validation: 'check',
  compare: 'check',
  editing: 'change',
  history: 'change',
  export: 'change',
  pipeline: 'prepare',
}

/** All twelve sections in DOM order (fixed; exposure never reorders or drops). */
const SECTION_IDS = [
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
  'grid',
  'record',
] as const

/** The desktop samples the exposure contract is defined on. */
const VIEWPORTS = [
  { label: '1024×700', width: 1024, height: 700 },
  { label: '1440×900', width: 1440, height: 900 },
] as const

/** The complete h2 map in open state (record open), in two-pane DOM order. */
const HEADING_MAP = [
  'Schema',
  'Editing',
  'History',
  'Export',
  'Validation',
  'Compare',
  'Filters',
  'SQL',
  'Profile',
  'Pipeline',
  'Grid',
  'Record',
] as const

/** Spec §4 geometry tolerance for box measurement. */
const GEOMETRY_TOLERANCE_PX = 2

/** Ready-workspace top budget (spec §4). */
const READY_TOP_BUDGET_PX = 140

/** A measured box; every geometry assertion reads one of these. */
interface MeasuredBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Box of one selector inside the page; a missing box fails the test loudly. */
async function measure(page: Page, selector: string): Promise<MeasuredBox> {
  const box = await page.locator(selector).first().boundingBox()
  if (box === null) throw new Error(`missing bounding box for ${selector}`)
  return box
}

/** Assert one measurement against the matrix row within the ±2px tolerance. */
function expectMatrixValue(actual: number, expected: number, label: string): void {
  expect(
    Math.abs(actual - expected),
    `${label}: measured ${String(Math.round(actual * 100) / 100)}px, matrix ${String(expected)}px (±${String(GEOMETRY_TOLERANCE_PX)}px)`,
  ).toBeLessThanOrEqual(GEOMETRY_TOLERANCE_PX)
}

test.beforeEach(async ({ page }) => {
  // Hidden-`<input type="file">` fallback (the m1-5 pattern).
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
    } catch {
      // Non-configurable globals would be a Chromium change; fail loudly later.
    }
  })
})

interface SectionExposure {
  readonly id: string
  readonly display: string
  readonly attached: boolean
}

interface NavGroupExposure {
  readonly id: string | null
  readonly display: string
}

/** Read the computed exposure of all twelve sections and all five nav groups. */
async function readExposure(
  page: Page,
): Promise<{ sections: SectionExposure[]; groups: NavGroupExposure[] }> {
  return page.evaluate(() => ({
    sections: Array.from(document.querySelectorAll('.workbench-section')).map((section) => ({
      id: section.getAttribute('data-section') ?? '',
      display: getComputedStyle(section).display,
      attached: section.isConnected,
    })),
    groups: Array.from(document.querySelectorAll('.workbench-nav-group')).map((group) => ({
      id: group.getAttribute('data-testid'),
      display: getComputedStyle(group).display,
    })),
  }))
}

/** Ids whose computed `display` is not `none` (i.e. really exposed). */
function exposedIds(sections: readonly SectionExposure[]): string[] {
  return sections.filter((section) => section.display !== 'none').map((section) => section.id)
}

/** The exposed TOOL sections (the center column is asserted separately). */
function exposedToolIds(sections: readonly SectionExposure[]): string[] {
  return exposedIds(sections).filter((id) => SECTION_TASK[id] !== undefined)
}

/**
 * Assert one task's exposure at the current viewport: the owning task's tool
 * sections plus the Grid/Record workspace, every other section attached and
 * computed-hidden, and the nav exposing exactly the task's group + Workspace.
 */
async function expectTaskExposure(page: Page, task: string): Promise<void> {
  const expectedTools = Object.entries(SECTION_TASK)
    .filter(([, owner]) => owner === task)
    .map(([id]) => id)

  const { sections, groups } = await readExposure(page)

  // All twelve sections are still in the DOM, in the shipped order.
  expect(sections.map((section) => section.id)).toEqual([...SECTION_IDS])
  expect(sections.every((section) => section.attached)).toBe(true)

  // Exactly the active task's tool sections are exposed …
  expect(exposedToolIds(sections)).toEqual(expectedTools)
  // … the workspace is never filtered (no `data-task`, so no rule can catch it).
  expect(exposedIds(sections).filter((id) => SECTION_TASK[id] === undefined)).toEqual([
    'grid',
    'record',
  ])
  // Every other tool section is attached but has NO layout box (`display: none`).
  for (const [id, owner] of Object.entries(SECTION_TASK)) {
    if (owner === task) continue
    await expect(page.locator(`#section-${id}`)).toBeAttached()
    const box = await page.locator(`#section-${id}`).boundingBox()
    expect(box, `#section-${id} must be display:none while ${task} is active`).toBeNull()
  }

  // Nav: the active task's group + Workspace; the other four groups hidden.
  expect(groups.filter((group) => group.display !== 'none').map((group) => group.id)).toEqual([
    `section-nav-group-${task}`,
    'section-nav-group-workspace',
  ])
  // The four hidden group links are still in the DOM (CSS, not rendering).
  expect(await page.locator('.workbench-nav-group a').count()).toBe(12)
}

test('each task exposes exactly its own sections + the workspace at both desktop widths', async ({
  page,
}) => {
  const expected: Readonly<Record<string, readonly string[]>> = {
    explore: ['schema', 'filters', 'sql', 'profile'],
    check: ['validation', 'compare'],
    change: ['editing', 'history', 'export'],
    prepare: ['pipeline'],
  }

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await openFixture(page, CUSTOMERS, {
      assertFileNameHidden: true,
      expandSections: false,
    })
    await expect(page.getByTestId('task-explore')).toHaveAttribute('aria-checked', 'true')

    for (const [task, ids] of Object.entries(expected)) {
      await activateTask(page, task as 'explore' | 'check' | 'change' | 'prepare')
      await expect(page.getByTestId(`task-${task}`)).toHaveAttribute('aria-checked', 'true')
      await expectTaskExposure(page, task)
      const { sections } = await readExposure(page)
      expect(exposedToolIds(sections), `${task} at ${viewport.label}`).toEqual([...ids])
    }

    // Hidden sections keep their headings and bodies in the DOM.
    await activateTask(page, 'explore')
    await expect(page.locator('#section-validation h2')).toHaveCount(1)
    await expect(page.locator('#section-pipeline')).toBeAttached()
  }
})

test('F-2: focus never lands on <body> or inside a hidden section after a task change', async ({
  page,
}) => {
  await openFixture(page, CUSTOMERS, { assertFileNameHidden: true, expandSections: false })
  await openSection(page, 'sql')
  await waitForReadyRow(page, 0)

  /** Where focus is now, and whether that node sits in a non-rendered section. */
  const focusedInfo = async (): Promise<{ testId: string | null; inHidden: boolean }> =>
    page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null
      const section = active === null ? null : active.closest('.workbench-section')
      return {
        testId: active === null ? null : active.getAttribute('data-testid'),
        inHidden: section !== null && !section.checkVisibility(),
      }
    })

  // A PROGRAMMATIC cross-task change (the context bar's reveal seam) while
  // focus sits inside an Explore panel: the seam moves focus into the
  // revealed, exposed panel, so focus is never left in a hidden subtree and
  // never dropped to <body>.
  await page.getByTestId('sql-input').focus()
  await expect(page.getByTestId('sql-input')).toBeFocused()
  await expect(page.getByTestId('context-state')).toHaveText('No contract loaded')
  await page.getByTestId('context-action').click()
  await expect(page.getByTestId('task-check')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('validation-open-contract')).toBeFocused()
  await expect(page.locator('body')).not.toBeFocused()
  expect((await focusedInfo()).inHidden, 'never focused inside a hidden section').toBe(false)
})

test('reveal from a filtered state: pipeline gate → Validation loads the contract and focuses it', async ({
  page,
}) => {
  test.setTimeout(240_000)
  const fixture = writeGatePipelineFixture()

  // Prepare frame: open the gated pipeline, bind, run to the gate.
  await openPipelineDocument(page, fixture.pipelinePath)
  await bindSourceDataset(page)
  await bindContract(page, fixture.failingContractPath)
  await runPipelineToGate(page)
  // Review-round pin: RE-BIND the validate node to a DIFFERENT (passing)
  // contract AFTER the failed run. The cross-link must load the contract THAT
  // RUN failed, never the new binding.
  await bindContract(page, fixture.passingContractPath)
  await expect(page.getByTestId('task-prepare')).toHaveAttribute('aria-checked', 'true')
  // Validation is filtered out of the Prepare frame (that is the point).
  const before = await readExposure(page)
  expect(exposedToolIds(before.sections)).toEqual(['pipeline'])

  const choosers = watchFileChoosers(page)
  // The App-level reveal seam: task switches, section exposed + expanded,
  // panel focused, run contract loaded, nothing picked and nothing run.
  await page.getByTestId('pipeline-inspect-contract').click()
  await expect(page.getByTestId('task-check')).toHaveAttribute('aria-checked', 'true')
  const after = await readExposure(page)
  expect(exposedToolIds(after.sections)).toEqual(['validation', 'compare'])
  await expect(page.getByTestId('section-toggle-validation')).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  await expect(page.getByTestId('validation-panel')).toBeVisible()
  await expect(page.getByTestId('validation-panel')).toBeFocused()
  await expect(page.getByTestId('validation-contract-name')).toContainText('gate-strict')
  // Loading is not validating: no verdict exists yet.
  await expect(page.getByTestId('validation-verdict')).toHaveCount(0)
  choosers.expectNone()

  // The explicit Validate now names the failing rule of the RUN's contract.
  await page.getByTestId('validation-run').click()
  await expect(page.getByTestId('validation-verdict')).toContainText('rules fail', {
    timeout: 60_000,
  })
  const failingRule = page.locator(
    '[data-testid="validation-rule"][data-rule-id="columns[2].required"]',
  )
  await expect(failingRule).toHaveAttribute('data-failing', 'true')
  choosers.expectNone()

  // R-07: the close-focus target is EXPOSED whenever it can be the target —
  // revealing a section activates its task first, so `section-nav-validation`
  // is never a hidden link. (The move itself is the recovery path's
  // `closeSection`; the browser pin here is that the target is real and
  // focusable, never filtered out from under the focus.)
  const navLink = page.getByTestId('section-nav-validation')
  await expect(navLink).toBeVisible()
  await navLink.focus()
  await expect(navLink).toBeFocused()

  // R-04: a section link is only clicked after its task is active — the Check
  // group is exposed because Check is the active task, so the link is a real
  // target and never a hidden one. The reveal opens the section if needed.
  await page.getByTestId('section-nav-compare').click()
  await expect(page.getByTestId('section-toggle-compare')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('#section-compare')).toBeInViewport()

  // A workspace anchor is always exposed and never changes the task.
  await page.getByTestId('section-nav-grid').click()
  await expect(page.getByTestId('task-check')).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('#section-grid')).toBeVisible()
})

/* ---- <1024px: nothing is filtered (ADR 0044) ---- */

test('900px unfiltered: all twelve sections and all five nav groups stay exposed with no clip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 900 })
  await openFixture(page, CUSTOMERS, { assertFileNameHidden: true })
  await waitForReadyRow(page, 0)

  const { sections, groups } = await readExposure(page)
  expect(sections.map((section) => section.id)).toEqual([...SECTION_IDS])
  expect(exposedIds(sections), 'no section may be filtered below 1024px').toEqual([...SECTION_IDS])
  expect(groups.filter((group) => group.display !== 'none')).toHaveLength(5)

  // The narrow contract: schema → grid (promoted) → the tool sections.
  const yOf = async (id: string): Promise<number> => {
    const box = await page.locator(`#section-${id}`).boundingBox()
    if (box === null) throw new Error(`missing bounding box for ${id}`)
    return box.y
  }
  expect(await yOf('schema')).toBeLessThan(await yOf('grid'))
  expect(await yOf('grid')).toBeLessThan(await yOf('editing'))
  expect(await yOf('record')).toBeGreaterThan(await yOf('filters'))
  expect(await yOf('pipeline')).toBeGreaterThan(await yOf('profile'))

  // Sticky jump strip: the section nav stays pinned in the stack.
  const nav = page.getByTestId('section-nav')
  await expect(nav).toBeVisible()
  expect(await nav.evaluate((element) => getComputedStyle(element).position)).toBe('sticky')

  // Scroll, never clip (ux-1).
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)

  // Keyboard-reachable nav at the stack; anchoring reaches the last section.
  await page.getByTestId('section-nav-pipeline').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#section-pipeline')).toBeInViewport()

  // The complete h2 map holds in the stack too (same DOM order, open state).
  await expandAllSections(page)
  await waitForReadyRow(page, 0)
  await row(page, 0).click()
  await expect(page.getByTestId('record-inspector')).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([...HEADING_MAP])

  // 900×900 geometry: 16px gutters, 868px main, no pane box, no clip.
  const main = await measure(page, 'main')
  const gridColumn = await measure(page, '#section-grid')
  const layout = await measure(page, '.workbench-layout')
  expectMatrixValue(main.x, 16, 'left gutter')
  expectMatrixValue(900 - (main.x + main.width), 16, 'right gutter')
  expectMatrixValue(main.width, 868, 'main width')
  await expect(page.locator('.workbench-pane-head')).toBeHidden()
  expectMatrixValue(gridColumn.width, 868, 'grid column (available stack width)')
  expectMatrixValue(gridColumn.x, main.x, 'grid column left edge')
  expect(layout.y).toBeLessThanOrEqual(READY_TOP_BUDGET_PX)
})
