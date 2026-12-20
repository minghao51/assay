import path from 'node:path'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { DEFERRED_A11Y, assertNoCriticalOrSerious, scanA11y } from './support/a11y'
import { openFixture } from './support/fixtures'

// ADR 0057 — the capability tour, proved in a real browser.
//
// The component pins (`apps/web/src/showcase/CapabilityTour.test.tsx`) own the
// content, the ready-only target buttons and the callback contract; the App
// pins (`apps/web/src/App.capability-tour.test.tsx`) own modal arbitration and
// the reveal wiring. This spec owns the things only a browser can prove:
//
//  1. the tour is a genuine native modal (top layer, inert background) that
//     opens from the header control in idle and ready;
//  2. keyboard-only operation: Tab to the opener, Enter opens, Tab stays
//     inside, Escape closes, focus returns to the opener;
//  3. in idle it shows no target buttons, makes no network request and starts
//     no engine/picker work;
//  4. in ready a target button closes the tour and reveals the mapped task +
//     section without running validation/diff or touching the session;
//  5. axe (shared scanner, unchanged empty allowlist) reports no unallowlisted
//     critical/serious violation in both schemes at 1024×700 and 1440×900, with
//     no horizontal clip and no console errors.

const CUSTOMERS_FIXTURE = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')

const TOUR_TITLE = 'Capability tour'
const FORBIDDEN_CLAIMS = /validated|intuitive|easier|fastest|offline|seamless|instant|user-tested/i

const VIEWPORTS = [
  { width: 1024, height: 700 },
  { width: 1440, height: 900 },
] as const

const SCHEMES = ['light', 'dark'] as const

/** Collect page console errors and uncaught errors for the whole test. */
function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => {
    errors.push(error.message)
  })
  return errors
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
    } catch {
      // Non-configurable globals would be a Chromium change; the test then
      // fails loudly at the chooser instead of silently.
    }
  })
})

async function openIdle(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
    timeout: 20_000,
  })
}

/** Reach a testid by pressing Tab only — never `.focus()` — so the real tab order is proved. */
async function tabTo(page: Page, testId: string): Promise<void> {
  for (let index = 0; index < 40; index += 1) {
    await page.keyboard.press('Tab')
    const focused = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset['testid'] ?? null,
    )
    if (focused === testId) return
  }
  throw new Error(`keyboard focus never reached [data-testid="${testId}"] within 40 tabs`)
}

async function clipFacts(page: Page): Promise<{
  readonly docOverflow: number
  readonly dialogOverflow: number
  readonly bodyOverflow: number
}> {
  return page.evaluate(() => {
    const doc = document.documentElement
    const dialog = document.querySelector('[data-testid="capability-tour"]')
    const body = document.querySelector('[data-testid="capability-tour-body"]')
    if (dialog === null || body === null) throw new Error('the capability tour is not open')
    return {
      docOverflow: doc.scrollWidth - doc.clientWidth,
      dialogOverflow: dialog.scrollWidth - dialog.clientWidth,
      bodyOverflow: body.scrollWidth - body.clientWidth,
    }
  })
}

for (const { width, height } of VIEWPORTS) {
  for (const scheme of SCHEMES) {
    test(`ADR 0057 capability tour: ${String(width)}×${String(height)} ${scheme} — native modal, keyboard only, axe, no clip`, async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const consoleErrors = trackConsoleErrors(page)
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme })
      await openIdle(page)

      expect(
        await page.evaluate(() => window.matchMedia('(prefers-color-scheme: dark)').matches),
        `emulated colour scheme must be ${scheme}`,
      ).toBe(scheme === 'dark')

      // Keyboard only: Tab to the header control, Enter opens the tour.
      await tabTo(page, 'capability-tour-open')
      await page.keyboard.press('Enter')

      const dialog = page.getByTestId('capability-tour')
      await expect(dialog).toBeVisible()
      expect(
        await dialog.evaluate((element) => (element as HTMLDialogElement).matches(':modal')),
      ).toBe(true)
      expect(await dialog.evaluate((element) => element.getAttribute('aria-labelledby'))).toBe(
        'capability-tour-title',
      )
      await expect(page.getByRole('dialog', { name: TOUR_TITLE })).toBeVisible()

      // Initial focus is inside the tour (its own title, a reading start).
      expect(
        await dialog.evaluate((element) => element.contains(document.activeElement)),
        'initial focus must be inside the tour',
      ).toBe(true)

      // Tab and Shift+Tab stay inside the modal.
      for (let index = 0; index < 6; index += 1) {
        await page.keyboard.press('Tab')
        expect(
          await dialog.evaluate((element) => element.contains(document.activeElement)),
          `Tab ${String(index + 1)} must stay inside the tour`,
        ).toBe(true)
      }
      for (let index = 0; index < 3; index += 1) {
        await page.keyboard.press('Shift+Tab')
        expect(
          await dialog.evaluate((element) => element.contains(document.activeElement)),
          `Shift+Tab ${String(index + 1)} must stay inside the tour`,
        ).toBe(true)
      }

      // Idle: no section buttons; the hint explains they appear after opening.
      await expect(dialog.locator('button')).toHaveCount(1)
      await expect(page.getByTestId('capability-tour-not-ready')).toBeVisible()
      await expect(page.getByTestId('capability-tour-close')).toBeInViewport()

      // Axe: the shared scanner, the unchanged (empty) allowlist.
      const results = await scanA11y(page)
      assertNoCriticalOrSerious(results.violations, DEFERRED_A11Y)

      // No horizontal clip at the dialog, its scrolling body, or the page.
      const clip = await clipFacts(page)
      expect(clip.docOverflow, 'the page must not scroll horizontally').toBeLessThanOrEqual(0)
      expect(clip.dialogOverflow, 'the tour must not clip horizontally').toBeLessThanOrEqual(1)
      expect(clip.bodyOverflow, 'the tour body must not clip horizontally').toBeLessThanOrEqual(1)

      // The dialog content is the static overview, with no forbidden claim.
      const text = (await dialog.innerText()).replaceAll(/\s+/g, ' ')
      expect(text).toContain(TOUR_TITLE)
      expect(text).toContain('Explore and inspect data')
      expect(text).toContain('Local-first and privacy')
      expect(text).toContain('Shared core across surfaces')
      expect(text).toContain('extensions.duckdb.org')
      expect(text).not.toMatch(FORBIDDEN_CLAIMS)

      // Escape closes and returns focus to the opening control.
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(page.getByTestId('capability-tour-open')).toBeFocused()

      // Re-open by keyboard alone, then close through the Close control with
      // the pointer at its real coordinates (the second close path).
      await page.keyboard.press('Enter')
      await expect(dialog).toBeVisible()
      await page.mouse.move(0, 0)
      const closeBox = await page.evaluate(() => {
        const close = document.querySelector('[data-testid="capability-tour-close"]')
        if (close === null) throw new Error('the Close control is missing')
        const rect = close.getBoundingClientRect()
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      })
      await page.mouse.click(closeBox.x, closeBox.y)
      await expect(dialog).toHaveCount(0)
      await expect(page.getByTestId('capability-tour-open')).toBeFocused()

      expect(consoleErrors).toEqual([])
    })
  }
}

test('ADR 0057 capability tour: opening in idle makes no network, picker or engine request', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const consoleErrors = trackConsoleErrors(page)
  await page.setViewportSize({ width: 1024, height: 700 })
  await openIdle(page)

  const requests: string[] = []
  let fileChoosers = 0
  page.on('request', (request) => {
    requests.push(request.url())
  })
  page.on('filechooser', () => {
    fileChoosers += 1
  })

  await page.getByTestId('capability-tour-open').click()
  const dialog = page.getByTestId('capability-tour')
  await expect(dialog).toBeVisible()
  // Give any stray async effect a chance to fire before asserting.
  await page.waitForTimeout(150)
  await page.getByTestId('capability-tour-close').click()
  await expect(dialog).toHaveCount(0)
  await page.waitForTimeout(150)

  expect(requests).toEqual([])
  expect(fileChoosers).toBe(0)
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle')
  expect(consoleErrors).toEqual([])
})

for (const { width, height, scheme } of [
  { width: 1440, height: 900, scheme: 'light' as const },
  { width: 1024, height: 700, scheme: 'dark' as const },
]) {
  test(`ADR 0057 capability tour: ready ${String(width)}×${String(height)} ${scheme} — target button reveals task and section`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const consoleErrors = trackConsoleErrors(page)
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme: scheme })
    await openFixture(page, CUSTOMERS_FIXTURE, {
      assertFileNameHidden: true,
      expandSections: false,
    })
    await expect(page.getByTestId('grid-total-rows')).toHaveText('5')
    await expect(page.getByTestId('task-explore')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('section-toggle-validation')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    const infoBefore = await page.getByTestId('table-info').innerText()

    const requests: string[] = []
    page.on('request', (request) => {
      requests.push(request.url())
    })

    const opener = page.getByTestId('capability-tour-open')
    await opener.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByTestId('capability-tour')
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('capability-tour-not-ready')).toHaveCount(0)

    // Target buttons are present in ready; axe sees the dialog with them.
    const action = page.getByTestId('capability-tour-action-validate-contract')
    await expect(action).toBeVisible()
    await expect(action).toHaveText('Open Validation section')
    const results = await scanA11y(page)
    assertNoCriticalOrSerious(results.violations, DEFERRED_A11Y)

    const clip = await clipFacts(page)
    expect(clip.docOverflow).toBeLessThanOrEqual(0)
    expect(clip.dialogOverflow).toBeLessThanOrEqual(1)
    expect(clip.bodyOverflow).toBeLessThanOrEqual(1)

    // Navigating closes the tour and reveals Check → Validation.
    await page.mouse.move(0, 0)
    await action.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('task-check')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('section-toggle-validation')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(page.getByTestId('validation-panel')).toBeVisible()
    await expect(page.locator('#section-validation')).toBeInViewport()
    await expect(page.getByTestId('capability-tour-open')).toBeFocused()

    // Navigation only: no validation/diff ran, the session is unchanged, and
    // no engine/CDN request was issued.
    await expect(page.getByTestId('validation-verdict')).toHaveCount(0)
    await expect(page.getByTestId('diff-result')).toHaveCount(0)
    await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'ready')
    await expect(page.getByTestId('table-info')).toHaveText(infoBefore)
    expect(
      requests.filter((url) => /extensions\.duckdb\.org|\.wasm\b|duckdb/i.test(url)),
      'revealing a section must not request the engine or CDN',
    ).toEqual([])

    expect(consoleErrors).toEqual([])
  })
}

test('ADR 0057 capability tour: while Export owns the shell the opener is unreachable', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openFixture(page, CUSTOMERS_FIXTURE, { task: 'change', assertFileNameHidden: true })
  await expect(page.getByTestId('capability-tour-open')).toBeEnabled()

  await page.getByTestId('export-open').click()
  await expect(page.getByTestId('export-dialog')).toBeVisible()
  await expect(page.getByTestId('capability-tour-open')).toBeDisabled()
  await page.getByTestId('capability-tour-open').dispatchEvent('click')
  await expect(page.getByTestId('capability-tour')).toHaveCount(0)
  await expect(page.getByTestId('export-dialog')).toBeVisible()

  await page.getByTestId('export-close').click()
  await expect(page.getByTestId('export-dialog')).toHaveCount(0)
  await expect(page.getByTestId('capability-tour-open')).toBeEnabled()
})
