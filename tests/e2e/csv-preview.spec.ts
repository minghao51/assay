import path from 'node:path'
import { expect, test } from './support/fixture'
import { openFixture } from './support/fixtures'
import type { Page } from './support/fixture'

/**
 * EW-03I-b — the CSV review journey against the REAL engine, in Chromium.
 *
 * The RTL legs (`apps/web/src/csv/*.test.tsx`, `App.csv-review.test.tsx`) pin
 * the copy, the option matrix and the adoption contract with a faked engine
 * boundary. This spec proves the parts only a real browser can: the review
 * reads the committed fixture through DuckDB-WASM, `sniff_csv` really reports
 * the semicolon dialect, an option change really re-reads the head, and the
 * adopted open really carries the reviewed option set into `engine/open`.
 *
 * The `engine/open` / `engine/csv-preview` requests are observed by wrapping
 * `Worker.prototype.postMessage` in an init script (the `open-cancel.spec.ts`
 * precedent) and reading the messages back — so "the reviewed options rode the
 * adoption" and "quick open sends no options field at all" are asserted on the
 * WIRE, not inferred from rendering.
 *
 * No copy is imported from the app: the literals below are the independent
 * pins. Nothing here asserts a filename in the app's UI (ADR 0025).
 */

const SEMICOLON_FIXTURE = path.join(process.cwd(), 'fixtures', 'csv', 'semicolon.csv')
const CUSTOMERS_FIXTURE = path.join(process.cwd(), 'fixtures', 'csv', 'customers.csv')
const DUP_HEADER_FIXTURE = path.join(process.cwd(), 'fixtures', 'csv', 'dup-header.csv')
const QUOTED_NEWLINE_FIXTURE = path.join(process.cwd(), 'fixtures', 'csv', 'quoted-newline.csv')

/** D3-1: the verified per-file rename list's lead-in. */
const RENAME_LIST_INTRO =
  'The reader renames duplicate and empty header names on its own. This is what it renamed in this file’s header:'

/** One observed engine request (only the fields this spec asserts). */
interface ObservedRequest {
  readonly type: string
  /** True when the message carried an `options` field at all. */
  readonly hasOptions: boolean
  readonly options: Record<string, unknown> | null
  readonly sampleRows: number | null
}

type ProbeWindow = typeof window & {
  __assayCsvProbe?: { requests: ObservedRequest[] }
}

test.beforeEach(async ({ page }) => {
  // The hidden-input fallback is the picker path every spec drives.
  await page.addInitScript(() => {
    try {
      delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    } catch {
      // A non-configurable global would fail loudly at the chooser instead.
    }
    const probe: { requests: ObservedRequest[] } = { requests: [] }
    ;(window as ProbeWindow).__assayCsvProbe = probe
    const prototype = Worker.prototype as unknown as {
      postMessage: (message: unknown, transfer?: Transferable[]) => void
    }
    const originalPostMessage = prototype.postMessage
    prototype.postMessage = function postMessage(
      this: Worker,
      message: unknown,
      transfer?: Transferable[],
    ): void {
      if (typeof message === 'object' && message !== null) {
        const request = message as { type?: unknown; options?: unknown; sampleRows?: unknown }
        if (typeof request.type === 'string') {
          if (request.type === 'engine/open' || request.type === 'engine/csv-preview') {
            probe.requests.push({
              type: request.type,
              hasOptions: Object.prototype.hasOwnProperty.call(request, 'options'),
              options: (request.options as Record<string, unknown> | undefined) ?? null,
              sampleRows: typeof request.sampleRows === 'number' ? request.sampleRows : null,
            })
          }
        }
      }
      originalPostMessage.call(this, message, transfer)
    }
  })
})

function observed(page: Page): Promise<readonly ObservedRequest[]> {
  return page.evaluate(() => (window as ProbeWindow).__assayCsvProbe?.requests ?? []) as Promise<
    readonly ObservedRequest[]
  >
}

async function waitForPhase(page: Page, phase: 'idle' | 'ready'): Promise<void> {
  await expect(page.getByTestId('open-status')).toHaveAttribute('data-phase', phase, {
    timeout: 20_000,
  })
}

/** Open the review through the idle control and pick `fixturePath`. */
async function openIdleReview(page: Page, fixturePath: string): Promise<void> {
  await page.goto('/')
  await waitForPhase(page, 'idle')
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('csv-review-button').click()
  const chooser = await chooserPromise
  await chooser.setFiles(fixturePath)
  await expect(page.getByTestId('csv-review')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('csv-review-sample-table')).toBeVisible({ timeout: 20_000 })
}

test('the review reads the real engine dialect, follows an option change, adopts it, and discloses header renames', async ({
  page,
}) => {
  await openIdleReview(page, SEMICOLON_FIXTURE)

  // The reader's own dialect for this fixture: ';' and three columns.
  await expect(page.getByTestId('csv-review-sniff-delimiter')).toHaveText(';')
  await expect(page.getByTestId('csv-review-sniff-column')).toHaveCount(3)

  // Override the delimiter: the sample follows it to one column.
  await page.getByTestId('csv-review-delim').fill(',')
  await page.getByTestId('csv-review-update').click()
  await expect(page.getByTestId('csv-review-sniff-delimiter')).toHaveText(',', { timeout: 20_000 })
  await expect(page.getByTestId('csv-review-sniff-column')).toHaveCount(1, { timeout: 20_000 })

  // Adoption: one open, and it carries the reviewed option set on the wire.
  await page.getByTestId('csv-review-adopt').click()
  await waitForPhase(page, 'ready')
  const requests = await observed(page)
  const opens = requests.filter((request) => request.type === 'engine/open')
  expect(opens).toHaveLength(1)
  expect(opens[0]?.options).toEqual({ delim: ',' })
  await expect(page.getByTestId('grid-column-count')).toHaveText('1')

  // ---- D3-1: the per-file rename list, on the real engine ----------------
  await openIdleReview(page, DUP_HEADER_FIXTURE)
  await expect(page.getByTestId('csv-review-sniff-column-name')).toHaveText([
    'id',
    'column1',
    'id_1',
  ])
  await expect(page.getByTestId('csv-review-rename-list')).toBeVisible({ timeout: 20_000 })
  const renamePairs = page.getByTestId('csv-review-rename')
  await expect(renamePairs).toHaveCount(2)
  await expect(renamePairs.nth(0)).toHaveText('(empty name) → column1')
  await expect(renamePairs.nth(1)).toHaveText('id → id_1')
  await expect(page.getByTestId('csv-review-meaning-renames')).toContainText(RENAME_LIST_INTRO)
  await page.getByTestId('csv-review-adopt').click()
  await waitForPhase(page, 'ready')
  await expect(page.getByTestId('grid-column-count')).toHaveText('3')
  await expect(page.getByTestId('grid-header-name')).toHaveText(['id', 'column1', 'id_1'])

  // ---- A quoted delimiter and newline are values, not a rename -----------
  await openIdleReview(page, QUOTED_NEWLINE_FIXTURE)
  await expect(page.getByTestId('csv-review-sniff-quote')).toHaveText('"')
  await expect(page.getByTestId('csv-review-sniff-column-name')).toHaveText([
    'a,b',
    'id',
    /^line\s+one$/,
    'id_1',
    'column4',
  ])
  await expect(page.getByTestId('csv-review-rename-list')).toBeVisible({ timeout: 20_000 })
  const quotedPairs = page.getByTestId('csv-review-rename')
  await expect(quotedPairs).toHaveCount(2)
  await expect(quotedPairs.nth(0)).toHaveText('id → id_1')
  await expect(quotedPairs.nth(1)).toHaveText('(empty name) → column4')
  await expect(page.getByTestId('csv-review-rename-list')).not.toContainText('a,b')

  // ---- B02: a CRLF file discloses its terminator, never the raw sentinel --
  await page.goto('/')
  await waitForPhase(page, 'idle')
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByTestId('csv-review-button').click()
  const chooser = await chooserPromise
  await chooser.setFiles({
    name: 'crlf-review.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('id;name\r\n1;anna\r\n2;braedon\r\n'),
  })
  await expect(page.getByTestId('csv-review')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('csv-review-sniff-newline')).toHaveText('\\r\\n')
  expect(await page.getByTestId('csv-review').innerText()).not.toContain('(empty)')
})

test('sample evidence precedes advanced options and stays reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openIdleReview(page, SEMICOLON_FIXTURE)

  const body = await page.locator('.csv-review-body').boundingBox()
  const sample = await page.getByTestId('csv-review-sample').boundingBox()
  const options = await page.getByTestId('csv-review-options').boundingBox()
  const firstRow = await page.getByTestId('csv-review-sample-row').first().boundingBox()
  if (body === null || sample === null || options === null || firstRow === null) {
    throw new Error('missing CSV review geometry')
  }
  expect(sample.y, 'sample must precede advanced options in reading order').toBeLessThan(options.y)
  expect(firstRow.y, 'first sample row must be inside the scroll container').toBeGreaterThanOrEqual(
    body.y,
  )
  expect(
    firstRow.y + firstRow.height,
    'first sample row must be visible before scrolling',
  ).toBeLessThanOrEqual(body.y + body.height)

  await expect(page.getByTestId('csv-review-adopt')).toBeVisible()
  await page.getByTestId('csv-review-delim').focus()
  await expect(page.getByTestId('csv-review-delim')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('csv-review')).toHaveCount(0)
  await expect(page.getByTestId('csv-review-button')).toBeFocused()

  await page.setViewportSize({ width: 1024, height: 700 })
  await openIdleReview(page, SEMICOLON_FIXTURE)
  await expect(page.getByTestId('csv-review-adopt')).toBeVisible()
  await expect(page.getByTestId('csv-review-options')).toBeAttached()
  await expect(page.getByTestId('csv-review-delim')).toBeAttached()
})

/* ---- Catalog neutrality, both directions (EW-03I-b done-when 6) -------------
 *
 * The preview's registration is proven not to grow the USER catalog, and the
 * same probe is proven not to be vacuous: adoption — a fresh `engine/open` —
 * moves it. Both are read through the app's own SQL surface in a READY session
 * (the only place that surface exists), on the real engine:
 *
 *   SELECT count(*) FROM duckdb_tables() WHERE NOT internal
 *   SELECT count(*) FROM duckdb_views()  WHERE NOT internal
 *
 * A session relation is a VIEW (`CREATE VIEW "assay_tN"`), so the expected
 * adoption delta is +1 view / +0 tables — and the retired session's view is
 * RETAINED (ADR 0047), so it is a true increment rather than a drop-and-add.
 * A proxy ("engine/open was not called") would not satisfy this leg; the
 * counts come from the catalog itself.
 */

/** The one-cell result of a catalog query, after running it. */
async function runCatalogQuery(
  page: Page,
  catalog: 'duckdb_tables' | 'duckdb_views',
): Promise<import('@playwright/test').Locator> {
  const sql = `SELECT count(*) FROM ${catalog}() WHERE NOT internal`
  const input = page.getByTestId('sql-input')
  // Type-then-run is retried as one unit: a new dataset session clears the SQL
  // pane's draft shortly after a replacement, and a fill that lands inside that
  // window would be discarded (pre-existing session-scoped behaviour, not this
  // row's).
  await expect(async () => {
    await input.fill(sql)
    await expect(input).toHaveValue(sql)
    await expect(page.getByTestId('sql-run')).toBeEnabled()
  }).toPass({ timeout: 20_000 })
  await page.getByTestId('sql-run').click()
  return page
    .locator('[data-testid="sql-result-row"]')
    .first()
    .locator('[data-testid="sql-result-cell"]')
    .first()
}

/** The SQL-facing count of one user-catalog function, read as a number. */
async function readUserCatalogCount(
  page: Page,
  catalog: 'duckdb_tables' | 'duckdb_views',
): Promise<number> {
  const cell = await runCatalogQuery(page, catalog)
  await expect(cell).toHaveText(/^\d+$/, { timeout: 20_000 })
  return Number(await cell.innerText())
}

/** The same probe, asserting an exact value (retried until it holds). */
async function expectUserCatalogCount(
  page: Page,
  catalog: 'duckdb_tables' | 'duckdb_views',
  expected: number,
): Promise<void> {
  const cell = await runCatalogQuery(page, catalog)
  await expect(cell).toHaveText(String(expected), { timeout: 20_000 })
}

test('a preview leaves the user catalog unchanged, and adoption moves it', async ({ page }) => {
  // A live session (the SQL surface exists only in a ready session). It is the
  // control for both directions: one session relation already exists.
  await openFixture(page, CUSTOMERS_FIXTURE)
  const tablesBefore = await readUserCatalogCount(page, 'duckdb_tables')
  const viewsBefore = await readUserCatalogCount(page, 'duckdb_views')
  expect(viewsBefore).toBeGreaterThanOrEqual(1)
  expect((await observed(page)).filter((request) => request.type === 'engine/open')).toHaveLength(1)

  // Direction 1 — the preview registers the candidate but adds no catalog
  // object. Assert the preview really landed before stopping (a vacuous probe
  // would leave the sample unread).
  const previewsBefore = (await observed(page)).filter(
    (request) => request.type === 'engine/csv-preview',
  ).length
  const reviewChooser = page.waitForEvent('filechooser')
  await page.getByTestId('csv-review-open').click()
  await (await reviewChooser).setFiles(SEMICOLON_FIXTURE)
  await expect(page.getByTestId('csv-review-sample-table')).toBeVisible({ timeout: 20_000 })
  await expect
    .poll(
      async () =>
        (await observed(page)).filter((request) => request.type === 'engine/csv-preview').length,
      { timeout: 20_000 },
    )
    .toBeGreaterThan(previewsBefore)
  await page.getByTestId('csv-review-stop').click()
  await expect(page.getByTestId('csv-review')).toHaveCount(0)
  await expectUserCatalogCount(page, 'duckdb_tables', tablesBefore)
  await expectUserCatalogCount(page, 'duckdb_views', viewsBefore)

  // Direction 2 — adoption DOES move it, so the probe above is not vacuous:
  // exactly one new user view (the adopted session relation), no user table,
  // and the previous session's view retained (ADR 0047).
  const adoptChooser = page.waitForEvent('filechooser')
  await page.getByTestId('csv-review-open').click()
  await (await adoptChooser).setFiles(SEMICOLON_FIXTURE)
  await expect(page.getByTestId('csv-review-sample-table')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('csv-review-adopt').click()
  await waitForPhase(page, 'ready')
  await expect(page.getByTestId('csv-review')).toHaveCount(0)
  // The adopted session clears the SQL pane's draft; wait for that reset so the
  // catalog reads below are typed into the settled pane.
  await expect(page.getByTestId('sql-input')).toHaveValue('', { timeout: 15_000 })
  await expectUserCatalogCount(page, 'duckdb_tables', tablesBefore)
  await expectUserCatalogCount(page, 'duckdb_views', viewsBefore + 1)
})
