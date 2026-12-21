import path from 'node:path'
import { mkdir } from 'node:fs/promises'
import { expect, test } from './support/fixture'
import type { Page } from '@playwright/test'
import { activateTask, openFixture } from './support/fixtures'

// q-2: light/dark theme smoke. Proves the token layer actually drives the UI:
// the same representative view (grid + open profile panel + open export
// dialog) is captured under both `prefers-color-scheme` values, and the
// computed background/text colours are asserted to differ.
//
// Determinism: the SCREENSHOTS are artifacts for human review only — pixel
// baselines are environment-dependent (font rasterisation, device scale), so
// gating CI on them would be flaky. The deterministic gate is the
// computed-style comparison below, which is stable across machines. The
// screenshots are attached to the test result (never committed, never
// asserted) so a reviewer can eyeball the two schemes.
//
// Picker path (m1-5 pattern): the init script removes the FSA globals so the
// app takes the hidden-<input type="file"> fallback. Privacy (ADR 0025): the
// fixture is a committed golden file; the picked name is never asserted
// visible.

const CUSTOMERS_FIXTURE = path.join(process.cwd(), 'fixtures', 'parquet', 'customers.parquet')

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
    } catch {
      // Non-configurable globals would be a Chromium change; the fallback
      // would then be skipped and the test would fail loudly at the chooser.
    }
  })
})

/** The single probe whose resolved colours are compared across the two schemes. */
const PROBES = {
  body: 'body',
} as const

type ProbeKey = keyof typeof PROBES

/** The computed colours of one probe element. */
interface ProbeStyles {
  readonly background: string
  readonly color: string
}

/** One measured text-on-surface pair. */
interface ContrastReading {
  readonly probe: string
  /** The text colour the browser resolved (`rgb(...)`). */
  readonly color: string
  /** The first opaque ancestor background the text really sits on. */
  readonly background: string
  /** The WCAG 2.x contrast ratio, computed from those two resolved colours. */
  readonly ratio: number
}

/** The AA floor for normal text (WCAG 1.4.3). */
const AA_NORMAL_TEXT = 4.5

/**
 * Measure real contrast in a real browser: read each probe's computed text
 * colour, walk up to the first opaque background, and apply the WCAG relative
 * luminance formula to the RESOLVED values (never to literals repeated in the
 * test). Held inside `page.evaluate` so it runs against the rendered page.
 */
async function measureTextContrast(
  page: Page,
  selectors: readonly string[],
): Promise<ContrastReading[]> {
  return page.evaluate((probeSelectors: readonly string[]) => {
    type Rgba = [number, number, number, number]
    const parse = (value: string): Rgba | null => {
      const match =
        /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(
          value.trim(),
        )
      if (match === null) return null
      return [
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        match[4] === undefined ? 1 : Number(match[4]),
      ]
    }
    const channel = (raw: number): number => {
      const s = raw / 255
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    }
    const luminance = (rgba: Rgba): number =>
      0.2126 * channel(rgba[0]) + 0.7152 * channel(rgba[1]) + 0.0722 * channel(rgba[2])
    const ratio = (a: Rgba, b: Rgba): number => {
      const la = luminance(a)
      const lb = luminance(b)
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
    }
    const opaqueBackground = (element: Element): Rgba => {
      let node: Element | null = element
      while (node !== null) {
        const parsed = parse(getComputedStyle(node).backgroundColor)
        if (parsed !== null && parsed[3] > 0) return parsed
        node = node.parentElement
      }
      const bodyBackground = parse(getComputedStyle(document.body).backgroundColor)
      if (bodyBackground === null) throw new Error('body background is not resolvable')
      return bodyBackground
    }
    return probeSelectors.map((selector) => {
      const element = document.querySelector(selector)
      if (element === null) throw new Error(`contrast probe missing: ${selector}`)
      const style = getComputedStyle(element)
      const color = parse(style.color)
      if (color === null) throw new Error(`probe colour is not resolvable: ${selector}`)
      const background = opaqueBackground(element)
      return {
        probe: selector,
        color: style.color,
        background: `rgb(${String(background[0])}, ${String(background[1])}, ${String(background[2])})`,
        ratio: ratio(color, background),
      }
    })
  }, selectors)
}

/**
 * Resolve a colour token to the exact colour the browser paints, by letting
 * the browser itself resolve it on a throwaway probe element (`#rrggbb` tokens
 * normalise to `rgb(...)`, so the comparison is literal-free).
 */
async function resolveToken(page: Page, token: string): Promise<string> {
  return page.evaluate((cssCustomProperty: string) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${cssCustomProperty})`
    document.body.append(probe)
    const resolved = getComputedStyle(probe).color
    probe.remove()
    return resolved
  }, token)
}

/** Read the computed background/text colour of every probe. */
async function readStyles(page: Page): Promise<Record<ProbeKey, ProbeStyles>> {
  return page.evaluate((probes: Record<ProbeKey, string>) => {
    const out = {} as Record<ProbeKey, ProbeStyles>
    for (const key of Object.keys(probes) as ProbeKey[]) {
      const element = document.querySelector(probes[key])
      if (element === null) throw new Error(`theme probe missing: ${probes[key]}`)
      const style = getComputedStyle(element)
      out[key] = { background: style.backgroundColor, color: style.color }
    }
    return out
  }, PROBES)
}

/** Open the representative view: grid ready, profile panel populated, export dialog open. */
async function openRepresentativeView(page: Page): Promise<void> {
  await openFixture(page, CUSTOMERS_FIXTURE, { assertFileNameHidden: true })
  await expect(page.getByTestId('grid-total-rows')).toHaveText('5')

  // Profile panel (q-15: the shared open-section step expanded it); populate it.
  await expect(page.getByTestId('profile-toggle')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('profile-panel')).toBeVisible()
  await page.getByTestId('profile-run').click()
  await expect(page.getByTestId('profile-columns')).toBeVisible({ timeout: 60_000 })

  // Export dialog open (the modal surface, q-3). rd-3b: the dialog renders
  // inside the Export section — a Change-task surface — so the task is
  // activated first (Profile above is Explore and stays mounted).
  await activateTask(page, 'change')
  await page.getByTestId('export-open').click()
  await expect(page.getByTestId('export-dialog')).toBeVisible()
  // Reading a control's base treatment must not race the pointer: opening the
  // dialog can scroll/focus it so the primary action lands under the mouse and
  // reports its :hover colour.
  await page.mouse.move(0, 0)

  // uxv-1/R-09: the telemetry Settings dialog open (the floating surface the
  // token repair is about), so the scheme comparison below covers it too.
  await page.getByTestId('settings-toggle').click()
  await expect(page.getByTestId('settings-dialog')).toBeVisible()
}

test('theme: light and dark schemes resolve distinct token values', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  await openRepresentativeView(page)

  // Screenshots are LOCAL-ONLY review artifacts, never asserted: pixel
  // baselines are environment-dependent, so they are not a CI gate. Writing
  // them under test-results/ (gitignored) keeps them inspectable after a
  // local run; the attachments below ride along in the report. The
  // deterministic gate is the computed-style comparison that follows.
  const screenshotDir = path.join(process.cwd(), 'test-results', 'q-2-theme')
  if (!process.env['CI']) await mkdir(screenshotDir, { recursive: true })
  const capture = async (scheme: 'light' | 'dark'): Promise<void> => {
    const shot = await page.screenshot({ fullPage: true })
    await testInfo.attach(`theme-${scheme}`, { body: shot, contentType: 'image/png' })
    if (!process.env['CI']) {
      await page.screenshot({ path: path.join(screenshotDir, `${scheme}.png`), fullPage: true })
    }
  }

  await page.emulateMedia({ colorScheme: 'light' })
  const light = await readStyles(page)
  await capture('light')

  await page.emulateMedia({ colorScheme: 'dark' })
  const dark = await readStyles(page)
  await capture('dark')

  // The whole point of the token layer: both schemes resolve, and they differ.
  expect(dark.body.background, 'body background must change with the scheme').not.toBe(
    light.body.background,
  )
  expect(dark.body.color, 'body text must change with the scheme').not.toBe(light.body.color)
})

// ---------------------------------------------------------------------------
// uxv-2 / R-10: the semantic token layer and its bounded control adoption.
// ---------------------------------------------------------------------------

/** One resolved-alias probe: a CSS property fed by a `var(--token)`. */
interface TokenProbe {
  readonly token: string
  /** The CSS property name, as `style.getPropertyValue` expects it. */
  readonly property: string
  /** The px (or family) value the token layer promises at a 16px root. */
  readonly expected: string
}

/** One alias resolution smoke probe (the full scale is owned by design-tokens.test). */
const TOKEN_PROBES: readonly TokenProbe[] = [
  { token: '--space-1', property: 'padding-left', expected: '4px' },
]

/**
 * Resolve aliases the way the browser does: apply `var(--token)` to a throwaway
 * probe and read the COMPUTED value back, so nothing here re-states a literal
 * that the stylesheet could drift away from.
 */
async function resolveAliases(page: Page, probes: readonly TokenProbe[]): Promise<string[]> {
  return page.evaluate(
    (list: readonly { token: string; property: string }[]) => {
      return list.map(({ token, property }) => {
        const probe = document.createElement('div')
        probe.style.setProperty(property, `var(${token})`)
        document.body.append(probe)
        const value = getComputedStyle(probe).getPropertyValue(property)
        probe.remove()
        return value
      })
    },
    probes.map(({ token, property }) => ({ token, property })),
  )
}

/** The computed values of a fixed property list on one element. */
async function readComputed(
  page: Page,
  selector: string,
  properties: readonly string[],
): Promise<Record<string, string>> {
  return page.evaluate(
    ({ target, props }: { target: string; props: readonly string[] }) => {
      const element = document.querySelector(target)
      if (element === null) throw new Error(`computed-style probe missing: ${target}`)
      const style = getComputedStyle(element)
      const out: Record<string, string> = {}
      for (const property of props) out[property] = style.getPropertyValue(property)
      return out
    },
    { target: selector, props: properties },
  )
}

/** The focus-ring properties a keyboard-focused control must carry. */
const FOCUS_PROPERTIES = [
  'outline-style',
  'outline-width',
  'outline-offset',
  'outline-color',
] as const

/**
 * Tab from the document start until `testId` owns focus. Keyboard traversal is
 * the point: Chromium only matches `:focus-visible` on a control that was
 * reached by keyboard, so a programmatic `.focus()` could not prove the ring.
 */
async function tabToTestId(page: Page, testId: string, maxTabs = 40): Promise<void> {
  for (let index = 0; index < maxTabs; index += 1) {
    await page.keyboard.press('Tab')
    const focused = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset['testid'] ?? null,
    )
    if (focused === testId) return
  }
  throw new Error(
    `keyboard focus never reached [data-testid="${testId}"] within ${String(maxTabs)} tabs`,
  )
}

test('theme: uxv-2 token alias resolves in the browser', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
    timeout: 20_000,
  })

  const resolved = await resolveAliases(page, TOKEN_PROBES)
  TOKEN_PROBES.forEach((probe, index) => {
    expect(
      resolved[index],
      `${probe.token} applied to ${probe.property} must resolve to ${probe.expected}`,
    ).toBe(probe.expected)
  })
})

/**
 * 2026-11-27 usability pass, finding 3: the shared focus ring used to be a
 * hand-enumerated selector list, so 47 of 68 button/summary classes fell back to
 * the UA `outline: auto 1px` — panel run controls, record-node toggles, filters,
 * schema/history/repair actions, every dialog button. The fix scopes the ring by
 * CONTAINER (`.workbench-section`, `dialog`, …). `export-open` lives in the
 * Change task's Export section and carried no rule at all, so it is the
 * regression witness: this fails against the pre-fix stylesheet.
 *
 * Also pins the WCAG AA contrast of the two primary/secondary controls in both
 * schemes (resolved colours, not literals) and the Tab-only `:focus-visible`
 * ring on the open-flow controls, the outside-the-adopted-list control
 * (`csv-review-button`) and the panel control (`export-open`).
 */
test('theme: uxv-2 keyboard focus ring and contrast on the open and panel controls', async ({
  page,
}) => {
  const ringIds = ['open-button', 'example-data-button', 'csv-review-button'] as const
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })

    await page.goto('/')
    await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
      timeout: 20_000,
    })
    const focus = await resolveToken(page, '--color-focus')
    // Normal text on its own painted background must clear the AA floor.
    const readings = await measureTextContrast(page, [
      '[data-testid="open-button"]',
      '[data-testid="example-data-button"]',
    ])
    for (const reading of readings) {
      expect(
        reading.ratio,
        `[${scheme}] ${reading.probe} must clear the ${String(AA_NORMAL_TEXT)}:1 AA floor (measured ${reading.ratio.toFixed(2)}:1)`,
      ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT)
    }

    // Focus: reach each control by KEYBOARD (Chromium only paints
    // `:focus-visible` for keyboard focus) and require the shared ring.
    for (const testId of ringIds) {
      await page.goto('/')
      await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', 'idle', {
        timeout: 20_000,
      })
      await tabToTestId(page, testId)
      const ring = await readComputed(page, `[data-testid="${testId}"]`, FOCUS_PROPERTIES)
      expect(ring['outline-style'], `[${scheme}] ${testId} focus ring style`).toBe('solid')
      expect(ring['outline-width'], `[${scheme}] ${testId} focus ring width`).toBe('2px')
      expect(ring['outline-offset'], `[${scheme}] ${testId} focus ring offset`).toBe('2px')
      expect(ring['outline-color'], `[${scheme}] ${testId} focus ring token`).toBe(focus)
    }

    // A panel control outside the adopted list carries the container-scoped ring.
    await page.goto('/')
    await openFixture(page, CUSTOMERS_FIXTURE, { assertFileNameHidden: true, task: 'change' })
    await tabToTestId(page, 'export-open', 200)
    const panelRing = await readComputed(page, '[data-testid="export-open"]', FOCUS_PROPERTIES)
    expect(panelRing['outline-style'], `[${scheme}] export-open focus ring style`).toBe('solid')
    expect(panelRing['outline-width'], `[${scheme}] export-open focus ring width`).toBe('2px')
    expect(panelRing['outline-offset'], `[${scheme}] export-open focus ring offset`).toBe('2px')
    expect(panelRing['outline-color'], `[${scheme}] export-open focus ring token`).toBe(focus)
  }
})
