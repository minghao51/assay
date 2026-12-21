// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `column-repair` composer tests — the U5 slice's engine-side surface
 * (EW-04D §11; the D16/D17 composition probe record §5).
 *
 * What is pinned here, in order of authority:
 *
 * - **Composer byte pins** — the §1 emitted shape (exception arms, `m + x + 1`
 *   arms once, explicit-set trim), **stacked projection layers** for
 *   multi-repair prefixes (earliest innermost, never one-expression nesting —
 *   the emitted SQL must not duplicate the inner wrap), the wrapped `DESCRIBE`
 *   (D16a), and the split-form cast check scoped to repair-composed columns
 *   (D16b) with repair-free columns byte-identical (their pins live unchanged
 *   in `overlay-query.test.ts`).
 * - **D17 conformance** — the production composer's two literal paths (the
 *   base-row SQL wrap and the insert-row compose-time rewrite) executed
 *   against the pinned CLI and compared by md5 with the TS model across the
 *   hostile literal table: NULL, empty, quotes, astral, binary equality, the
 *   anti-`String.prototype.trim()` set (NBSP/VT/FF/NEL/EM SPACE/BOM). The
 *   exactly-once application is pinned by the insert-rewrite unit tests.
 * - **U5 differential** — the load-bearing deliverable: seeded,
 *   domain-faithful histories replayed over the **real** domain fold and the
 *   **real** composer, executed against the pinned DuckDB CLI, compared
 *   cell-by-cell with an independent model of EW-04D §6.2 forward
 *   position-order composition (non-commuting multi-repair, intervening
 *   applied sets/inserts/reverts, delete/restore, logged no-ops that do not
 *   mask, applied reverts that do, the round-3 counterexample). This is the
 *   test that closes verdict condition (vii).
 * - **Caps/refusals** — the D15 exception-arm cap, the export-budget pre-apply
 *   refusal, the D17 non-text insert-value refusal, and the schema op's
 *   insert-branch budget (a pinned D16 behavioural change).
 * - **D16 conformance** — schema type preservation against the engine
 *   (DECIMAL/ENUM/BLOB/… not misdescribed; the repaired textual column
 *   reports its wrap type).
 *
 * CLI-executed sections follow the repo's pinned-CLI agreement pattern
 * (`overlay-query.test.ts` R1-C probes; skipped when the CLI is absent).
 */
import { foldOverlay, trimWithCodePoints } from '@assay/domain'
import type { CellValue, EditOp, OverlayBase, RowId } from '@assay/domain'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  composeOverlayCastCheckSql,
  composeOverlayCountSql,
  composeOverlaySchemaSql,
  composeOverlayWindowSql,
  MAX_OVERLAY_LIVE_INSERT_BRANCHES,
  MAX_REPAIR_EXCEPTION_ARMS,
  MAX_REPAIR_EXPORT_CELL_WORK,
  OverlayLiveInsertLimitError,
  OverlayRepairExceptionLimitError,
  OverlayRepairExportBudgetError,
  OverlayRepairInsertValueError,
} from './overlay-query'
import { composeOverlayExportSelectSql, composeOverlayExportSql } from './export-query'
import * as engineBarrel from './index'

/** Test-side branded-id constructor for canonical literal ids. */
const rid = (text: string): RowId => text as RowId

/** The pinned DuckDB CLI for the behavioural probes (skipped when absent). */
const DUCKDB_CLI = process.env['DUCKDB'] ?? '/tmp/duckdb'
const hasDuckDbCli = existsSync(DUCKDB_CLI)

/** D1's recommended default trim set — the explicit code-point set under test. */
const TRIM = ' \t\n\r'

const BASE: OverlayBase = {
  baseAnchor: 'b1',
  overlayAnchor: 'o1',
  columns: [
    { name: 'id', type: 'BIGINT' },
    { name: 'label', type: 'VARCHAR' },
  ],
  baseRowCount: 3,
}

function stateFor(ops: EditOp[]): ReturnType<typeof foldOverlay>['state'] {
  return foldOverlay(BASE, ops).state
}

function compositionFor(ops: EditOp[]): {
  viewName: string
  base: OverlayBase
  state: ReturnType<typeof stateFor>
} {
  return { viewName: 'assay_t1', base: BASE, state: stateFor(ops) }
}

const REPAIR = (
  mapping: ReadonlyMap<string, string>,
  column = 'label',
  trim: string | undefined = TRIM,
): EditOp => ({
  kind: 'column-repair',
  column,
  ...(trim !== undefined ? { trim } : {}),
  mapping,
})

/** A synthetic m-pair mapping for the size/additivity pins. */
const pairMap = (
  count: number,
  keyPrefix: string,
  valueOf: (index: number) => string,
): Map<string, string> =>
  new Map<string, string>(
    Array.from({ length: count }, (_, i): [string, string] => [
      `${keyPrefix}${String(i)}`,
      valueOf(i),
    ]),
  )

const SET = (ordinal: number, value: string | null): EditOp => ({
  kind: 'cell-set',
  rowId: rid(`base:b1#${String(ordinal)}`),
  column: 'label',
  value: value === null ? { kind: 'null' } : { kind: 'string', value },
})

/** The wrap bytes for one trim∘map layer, as the composer emits them. */
const wrapOperand = (ref: string): string => `trim(${ref}, '${TRIM}')`

// ---------------------------------------------------------------------------
// Composer byte pins — the §1 wrap and the stacked layers
// ---------------------------------------------------------------------------

describe('repair wrap — emitted-SQL shape (EW-04D §4.2/§1)', () => {
  it('composes the wrap with m + 1 arms once over the cursor underlying value', () => {
    const sql = composeOverlayWindowSql({
      ...compositionFor([
        REPAIR(
          new Map([
            ['alpha', 'ALPHA'],
            ['gamma', 'GAMMA'],
          ]),
        ),
      ]),
      limit: 5,
      offset: 0,
    })
    // One stacked layer over the composed source; the ordinal machinery stays
    // inside and the outer projection never carries it.
    expect(sql).toBe(
      `SELECT "id", "label" FROM (SELECT "id", ` +
        `CASE ${wrapOperand('"label"')} WHEN 'alpha' THEN CAST('ALPHA' AS VARCHAR) ` +
        `WHEN 'gamma' THEN CAST('GAMMA' AS VARCHAR) ELSE ${wrapOperand('"label"')} END AS "label", ` +
        `"assay_overlay_ord" FROM (SELECT "id" AS "id", "label" AS "label", assay_overlay_ord ` +
        `FROM (SELECT "id", "label", (row_number() OVER () - 1) AS assay_overlay_ord FROM "assay_t1"))) ` +
        `LIMIT 5 OFFSET 0`,
    )
    // The §1 shape: the trim set is the explicit one, twice (operand + ELSE).
    expect(sql.match(/trim\(/g)).toHaveLength(2)
    expect(sql).not.toContain('assay_row_id')
    expect(sql).not.toContain('assay_key')
  })

  it('wraps the folded edit arms: the wrap reads the cursor underlying value', () => {
    const sql = composeOverlayWindowSql({
      ...compositionFor([SET(0, 'old'), REPAIR(new Map([['old', 'new']]))]),
      limit: 5,
      offset: 0,
    })
    // The base branch's edit arm (the cursor underlying value u) is the wrap
    // input; prior renames/casts would rewrite the alias/CAST it reads.
    expect(sql).toContain(
      `CASE WHEN assay_overlay_ord = 0 THEN CAST('old' AS VARCHAR) ELSE "label" END AS "label"`,
    )
    expect(sql).toContain(
      `CASE ${wrapOperand('"label"')} WHEN 'old' THEN CAST('new' AS VARCHAR) ELSE ${wrapOperand('"label"')} END`,
    )
  })

  it('carries per-row exception arms for masked rows and not-live-at-p rows, never tombstoned ones', () => {
    // deleted before the repair, restored after → exception (not live at p);
    // applied suffix value-op on the repair column → exception (masker);
    // applied value-op BEFORE the repair → no exception (the wrap applies to
    // the edited value); its arm stays inside the wrap input.
    // Order matters: place the pre-repair set before the repair op.
    const ordered: EditOp[] = [
      { kind: 'row-delete', rowId: rid('base:b1#1') },
      SET(0, 'old'),
      REPAIR(new Map([['old', 'new']])),
      { kind: 'row-restore', rowId: rid('base:b1#1') },
      SET(2, 'old'),
    ]
    const sql = composeOverlayWindowSql({ ...compositionFor(ordered), limit: 5, offset: 0 })
    // Exception arms are sorted ascending by ordinal.
    expect(sql).toContain('WHEN assay_overlay_ord = 2 THEN "label"')
    expect(sql).toContain('WHEN assay_overlay_ord = 1 THEN "label"')
    expect(sql).not.toContain('WHEN assay_overlay_ord = 0 THEN "label"')
    // The tombstone is gone (restored): no tombstone filter, and the restored
    // row's exception arm reads its underlying cursor value untransformed.
    expect(sql).not.toContain('NOT IN (1)')
    expect(sql.indexOf('WHEN assay_overlay_ord = 2')).toBeGreaterThan(-1)
    // The whole wrap is one outer CASE with the mapping CASE as its ELSE.
    expect(sql).toContain(
      `CASE WHEN assay_overlay_ord = 1 THEN "label" WHEN assay_overlay_ord = 2 THEN "label" ` +
        `ELSE CASE ${wrapOperand('"label"')} WHEN 'old' THEN CAST('new' AS VARCHAR) ` +
        `ELSE ${wrapOperand('"label"')} END END`,
    )
  })

  it('composes multi-repair prefixes as stacked projection layers, earliest innermost', () => {
    const sql = composeOverlayWindowSql({
      ...compositionFor([
        REPAIR(new Map([['old', 'middle']])),
        REPAIR(new Map([['middle', 'final']])),
      ]),
      limit: 5,
      offset: 0,
    })
    // Two nested SELECT layers; the OUTER layer maps 'middle'→'final' and the
    // INNER maps 'old'→'middle' (forward position order — the round-3 rule).
    const outerStart = sql.indexOf(
      `CASE ${wrapOperand('"label"')} WHEN 'middle' THEN CAST('final' AS VARCHAR)`,
    )
    const innerStart = sql.indexOf(
      `CASE ${wrapOperand('"label"')} WHEN 'old' THEN CAST('middle' AS VARCHAR)`,
    )
    expect(outerStart).toBeGreaterThan(-1)
    expect(innerStart).toBeGreaterThan(-1)
    expect(outerStart).toBeLessThan(innerStart)
    expect(sql.match(/FROM \(/g)).toHaveLength(4) // source inner + 2 layers + window FROM
  })

  it('never duplicates the inner wrap: trim count is exactly 2 per layer, size additive', () => {
    const single = composeOverlayWindowSql({
      ...compositionFor([REPAIR(pairMap(250, 'k', (i) => `v${String(i)}`))]),
      limit: 5,
      offset: 0,
    })
    const stacked = composeOverlayWindowSql({
      ...compositionFor([
        REPAIR(pairMap(250, 'k', (i) => `v${String(i)}`)),
        REPAIR(pairMap(250, 'j', (i) => `w${String(i)}`)),
      ]),
      limit: 5,
      offset: 0,
    })
    // U4/probe §4.2: one-expression nesting would duplicate the inner wrap
    // into every outer arm (O(∏ mₖ) bytes — 2.4 MB at two repairs, OOM at
    // three). The stacked shape is O(Σₖ (mₖ + 1)): each layer states its own
    // operand and ELSE exactly once.
    expect(stacked.match(/trim\(/g)).toHaveLength(4) // 2 per layer
    expect(single.match(/trim\(/g)).toHaveLength(2)
    // Additive bytes: two layers ≈ the two single layers plus overhead,
    // nowhere near the multiplicative 2.4 MB shape.
    const oneLayer = composeOverlayWindowSql({
      ...compositionFor([REPAIR(pairMap(250, 'j', (i) => `w${String(i)}`))]),
      limit: 5,
      offset: 0,
    })
    expect(stacked.length).toBeLessThan(single.length + oneLayer.length + 1000)
  })

  it('keeps the count path over the raw composed relation (values never affect counts)', () => {
    const sql = composeOverlayCountSql(compositionFor([REPAIR(new Map([['a', 'b']]))]))
    expect(sql).not.toContain('trim(')
    expect(sql).toContain('count(*)::BIGINT')
  })

  it('applies post-repair casts outside the wrap (per-segment cast-chain collapse)', () => {
    const base: OverlayBase = {
      ...BASE,
      columns: [
        { name: 'id', type: 'BIGINT' },
        { name: 'label', type: 'VARCHAR' },
      ],
    }
    const ops: EditOp[] = [
      REPAIR(new Map([['a', 'b']]), 'label', TRIM),
      { kind: 'column-cast', column: 'label', targetType: 'BIGINT' },
    ]
    const state = foldOverlay(base, ops).state
    const sql = composeOverlayWindowSql({
      viewName: 'assay_t1',
      base,
      state,
      limit: 5,
      offset: 0,
    })
    // The wrap input stays textual (the type at the repair); the committed
    // BIGINT cast applies OUTSIDE the wrap — trimming an INTEGER is a Binder
    // Error (probe §7.1 constraint 2).
    expect(sql).toContain(
      `CAST(CASE ${wrapOperand('"label"')} WHEN 'a' THEN CAST('b' AS VARCHAR) ELSE ${wrapOperand('"label"')} END AS BIGINT)`,
    )
  })
})

describe('repair wrap — the wrapped DESCRIBE (D16a)', () => {
  it('describes the layered relation; the ordinal is created inside and never projected', () => {
    const sql = composeOverlaySchemaSql(compositionFor([REPAIR(new Map([['a', 'b']]))]))
    expect(sql).toBe(
      `DESCRIBE SELECT "id" AS "id", "label" AS "label" FROM (SELECT "id", ` +
        `CASE ${wrapOperand('"label"')} WHEN 'a' THEN CAST('b' AS VARCHAR) ELSE ${wrapOperand('"label"')} END AS "label", ` +
        `"assay_overlay_ord" FROM (SELECT "id" AS "id", "label" AS "label", assay_overlay_ord ` +
        `FROM (SELECT "id", "label", (row_number() OVER () - 1) AS assay_overlay_ord FROM "assay_t1")))`,
    )
    // The DESCRIBED relation's top-level projection carries no machinery.
    const head = sql.slice(0, sql.indexOf(' FROM ('))
    expect(head).not.toContain('assay_overlay_ord')
    expect(head).not.toContain('assay_row_id')
  })
})

// ---------------------------------------------------------------------------
// D17 — the compose-time literal rewrite (insert branches)
// ---------------------------------------------------------------------------

describe('repair literal rewrite (D17) — insert branches get 0 added arms', () => {
  it('rewrites a live insert literal once, replacing the wrap for that row', () => {
    const sql = composeOverlayWindowSql({
      ...compositionFor([
        {
          kind: 'row-insert',
          rowId: rid('ins:o1#0'),
          position: { kind: 'end' },
          values: new Map([['label', { kind: 'string', value: ' alpha ' }]]),
        },
        REPAIR(new Map([['alpha', 'ALPHA']])),
      ]),
      limit: 5,
      offset: 0,
    })
    // The branch literal is the rewritten value — never wrapped again.
    expect(sql).toContain(`CAST('ALPHA' AS VARCHAR) AS "label"`)
    expect(sql).not.toContain(`CAST(' alpha ' AS VARCHAR)`)
    // The insert pass-through arm exists (inserted rows bypass the layers).
    expect(sql).toContain('WHEN assay_overlay_ord IS NULL THEN "label"')
    // Zero added arms: exactly one mapping CASE (the base layer's), two trims.
    expect(sql.match(/trim\(/g)).toHaveLength(2)
    expect(sql.match(/WHEN 'alpha' THEN/g)).toHaveLength(1)
  })

  it('applies surviving repairs forward and exactly once across the stack', () => {
    // r2 survivor only (inserted before p2, after p1): 'b' → 'c', not 'b'→…→'c' cascaded.
    const survivorSecond = compositionFor([
      REPAIR(new Map([['a', 'b']])),
      {
        kind: 'row-insert',
        rowId: rid('ins:o1#0'),
        position: { kind: 'end' },
        values: new Map([['label', { kind: 'string', value: 'b' }]]),
      },
      REPAIR(new Map([['b', 'c']])),
    ])
    const sql2 = composeOverlayWindowSql({ ...survivorSecond, limit: 5, offset: 0 })
    expect(sql2).toContain(`CAST('c' AS VARCHAR) AS "label"`)
    // Both repairs survive (inserted first): a→b then b→c = 'c' — the probe's
    // exactly-once case: two layers, applied once each, never re-applied.
    const bothSurvive = compositionFor([
      {
        kind: 'row-insert',
        rowId: rid('ins:o1#0'),
        position: { kind: 'end' },
        values: new Map([['label', { kind: 'string', value: 'a' }]]),
      },
      REPAIR(new Map([['a', 'b']])),
      REPAIR(new Map([['b', 'c']])),
    ])
    const sqlBoth = composeOverlayWindowSql({ ...bothSurvive, limit: 5, offset: 0 })
    expect(sqlBoth).toContain(`CAST('c' AS VARCHAR) AS "label"`)
    expect(sqlBoth).not.toContain(`CAST('b' AS VARCHAR) AS "label"`)
    // One repair {a→b, b→c} applied ONCE to 'a' yields 'b' — double
    // application would cascade to 'c' (probe7's double-apply case).
    const once = compositionFor([
      {
        kind: 'row-insert',
        rowId: rid('ins:o1#0'),
        position: { kind: 'end' },
        values: new Map([['label', { kind: 'string', value: 'a' }]]),
      },
      REPAIR(
        new Map([
          ['a', 'b'],
          ['b', 'c'],
        ]),
      ),
    ])
    const sqlOnce = composeOverlayWindowSql({ ...once, limit: 5, offset: 0 })
    expect(sqlOnce).toContain(`CAST('b' AS VARCHAR) AS "label"`)
  })

  it('rewrites only string/text kinds; a non-text merged value on a surviving repair refuses', () => {
    const numberValue = compositionFor([
      {
        kind: 'row-insert',
        rowId: rid('ins:o1#0'),
        position: { kind: 'end' },
        values: new Map([['label', { kind: 'number', value: 1e-7 }]]),
      },
      REPAIR(new Map([['alpha', 'ALPHA']])),
    ])
    // The engine renders 1e-7::VARCHAR as '1e-07' while String() gives
    // '1e-7' (probe §2.4) — the rewrite cannot claim that value.
    for (const compose of [
      () => composeOverlayWindowSql({ ...numberValue, limit: 5, offset: 0 }),
      () => composeOverlaySchemaSql(numberValue),
      () => composeOverlayExportSelectSql(numberValue, 'jsonl'),
    ]) {
      expect(compose).toThrow(OverlayRepairInsertValueError)
    }
    // NULL values rewrite as NULL (r(null) = null), never to ''.
    const nullValue = compositionFor([
      {
        kind: 'row-insert',
        rowId: rid('ins:o1#0'),
        position: { kind: 'end' },
        values: new Map([]),
      },
      REPAIR(new Map([['alpha', 'ALPHA']])),
    ])
    const sql = composeOverlayWindowSql({ ...nullValue, limit: 5, offset: 0 })
    expect(sql).toContain('CAST(NULL AS VARCHAR) AS "label"')
    // A masked (suffix value-op) insert row keeps its raw literal.
    const masked = compositionFor([
      {
        kind: 'row-insert',
        rowId: rid('ins:o1#0'),
        position: { kind: 'end' },
        values: new Map([['label', { kind: 'string', value: 'alpha' }]]),
      },
      REPAIR(new Map([['alpha', 'ALPHA']])),
      {
        kind: 'cell-set',
        rowId: rid('ins:o1#0'),
        column: 'label',
        value: { kind: 'number', value: 9 },
      },
    ])
    const sqlMasked = composeOverlayWindowSql({ ...masked, limit: 5, offset: 0 })
    expect(sqlMasked).toContain('CAST(9 AS VARCHAR) AS "label"')
  })

  it('runs the surrogate guard on the rewritten output, not only the input', () => {
    // A VALID input whose mapping TARGET is an unpaired surrogate: the input
    // passes every entry guard, the rewrite produces the hostile text, and
    // the rewritten-output guard must refuse it with the repair-specific
    // value-free message. The specific message is what makes this guard's
    // execution observable (cellLiteralSql re-guards string kinds beneath it
    // with the generic message — defence in depth, pinned at both layers).
    const rewrite = compositionFor([
      {
        kind: 'row-insert',
        rowId: rid('ins:o1#0'),
        position: { kind: 'end' },
        values: new Map([['label', { kind: 'string', value: 'ok' }]]),
      },
      REPAIR(new Map([['ok', '\uD800']])),
    ])
    expect(() => composeOverlayWindowSql({ ...rewrite, limit: 5, offset: 0 })).toThrow(
      /repaired value contains an unpaired surrogate/,
    )
  })

  it('guards the wrap mapping target even when no row matches the key', () => {
    // The base-row wrap renders mapping targets as CASE-arm literals
    // regardless of data, through sqlStringLiteral — which does NOT guard
    // surrogates and has no second layer beneath it. This is the
    // mutation-killable guard: removing it composes silently (the corruption
    // would only surface as U+FFFD at execution).
    const hostileTarget = compositionFor([REPAIR(new Map([['ok', '\uDBFF']]))])
    expect(() => composeOverlayWindowSql({ ...hostileTarget, limit: 5, offset: 0 })).toThrow(
      /unpaired surrogate/,
    )
    expect(() => composeOverlaySchemaSql(hostileTarget)).toThrow(/unpaired surrogate/)
  })
})

// ---------------------------------------------------------------------------
// Caps and budget refusals (D15; export envelope; insert-value)
// ---------------------------------------------------------------------------

describe('repair caps and refusals — typed, value-free, before any engine call', () => {
  /**
   * W8 pin: settle the public error surface before any host consumes it — the
   * barrel must re-export exactly these classes/caps (constructor identity
   * too, review round 2 suggestion a) so a host can catch them by identity
   * rather than message matching. Shared tail of the cap and budget tests.
   */
  function expectRepairErrorSurfaceOnBarrel(): void {
    for (const name of [
      'OverlayRepairExceptionLimitError',
      'OverlayRepairExportBudgetError',
      'OverlayRepairInsertValueError',
      'MAX_REPAIR_EXCEPTION_ARMS',
      'MAX_REPAIR_EXPORT_CELL_WORK',
    ] as const) {
      expect(engineBarrel, name).toHaveProperty(name)
    }
    expect(engineBarrel.MAX_REPAIR_EXCEPTION_ARMS).toBe(500)
    expect(engineBarrel.MAX_REPAIR_EXPORT_CELL_WORK).toBe(1_000_000_000)
    expect(new engineBarrel.OverlayRepairExportBudgetError().name).toBe(
      'OverlayRepairExportBudgetError',
    )
    expect(new engineBarrel.OverlayRepairExceptionLimitError().name).toBe(
      'OverlayRepairExceptionLimitError',
    )
    expect(new engineBarrel.OverlayRepairInsertValueError().name).toBe(
      'OverlayRepairInsertValueError',
    )
    // Constructor identity: the barrel re-exports the SAME classes, not
    // impostors — a host catching by imported identity must match what the
    // composer throws.
    expect(engineBarrel.OverlayRepairExceptionLimitError).toBe(OverlayRepairExceptionLimitError)
    expect(engineBarrel.OverlayRepairExportBudgetError).toBe(OverlayRepairExportBudgetError)
    expect(engineBarrel.OverlayRepairInsertValueError).toBe(OverlayRepairInsertValueError)
  }

  it('refuses more than MAX_REPAIR_EXCEPTION_ARMS exception arms per repair (D15)', () => {
    expect(MAX_REPAIR_EXCEPTION_ARMS).toBe(500)
    const big: OverlayBase = {
      ...BASE,
      baseRowCount: MAX_REPAIR_EXCEPTION_ARMS + 1,
    }
    const deletes: EditOp[] = Array.from({ length: MAX_REPAIR_EXCEPTION_ARMS + 1 }, (_, i) => ({
      kind: 'row-delete',
      rowId: rid(`base:b1#${String(i)}`),
    }))
    const state = foldOverlay(big, deletes).state
    expect(() =>
      composeOverlayWindowSql({
        viewName: 'assay_t1',
        base: big,
        state: foldOverlay(big, [...deletes, REPAIR(new Map([['a', 'b']]))]).state,
        limit: 5,
        offset: 0,
      }),
    ).toThrow(OverlayRepairExceptionLimitError)
    expect(() =>
      composeOverlayWindowSql({
        viewName: 'assay_t1',
        base: big,
        state,
        limit: 5,
        offset: 0,
      }),
    ).not.toThrow()
    expectRepairErrorSurfaceOnBarrel()
  })

  it('refuses exports whose projected rows × pairs exceed the published envelope — pre-apply', () => {
    expect(MAX_REPAIR_EXPORT_CELL_WORK).toBe(1_000_000_000)
    const huge: OverlayBase = { ...BASE, baseRowCount: 2_000_001 }
    const over = {
      viewName: 'assay_t1',
      base: huge,
      state: foldOverlay(huge, [REPAIR(pairMap(500, 'k', () => 'v'))]).state,
    }
    // 2 000 001 × 500 = 1 000 000 500 > 1e9 → refuse before composing.
    expect(() => composeOverlayExportSql(over, 'csv', 'e1')).toThrow(OverlayRepairExportBudgetError)
    expect(() => composeOverlayExportSelectSql(over, 'arrow')).toThrow(
      OverlayRepairExportBudgetError,
    )
    // Exactly on the envelope is allowed (2 000 000 × 500 = 1e9, the
    // U4-measured ~4 s corner on the shipped eh bundle).
    const atEnvelope: OverlayBase = { ...BASE, baseRowCount: 2_000_000 }
    expect(() =>
      composeOverlayExportSql(
        {
          viewName: 'assay_t1',
          base: atEnvelope,
          state: foldOverlay(atEnvelope, [REPAIR(pairMap(500, 'k', () => 'v'))]).state,
        },
        'csv',
        'e2',
      ),
    ).not.toThrow()
    // Repair-free exports never pay the check.
    expect(() =>
      composeOverlayExportSql({ ...compositionFor([]), base: huge }, 'csv', 'e3'),
    ).not.toThrow()
    expectRepairErrorSurfaceOnBarrel()
  })

  it('counts projected rows, never tombstoned ones: the tombstone boundary sits on the envelope', () => {
    // 2 000 001 base rows with ONE tombstone project 2 000 000 rows:
    // 2 000 000 × 500 = 1e9 — exactly the envelope, allowed. Without the
    // tombstone the same session projects 2 000 001 rows and refuses.
    const huge: OverlayBase = { ...BASE, baseRowCount: 2_000_001 }
    const tombstoned = foldOverlay(huge, [
      { kind: 'row-delete', rowId: rid('base:b1#0') },
      REPAIR(pairMap(500, 'k', () => 'v')),
    ]).state
    expect(() =>
      composeOverlayExportSql({ viewName: 'assay_t1', base: huge, state: tombstoned }, 'csv', 'e4'),
    ).not.toThrow()
    // Live inserts project too: one live insert over the tombstoned base
    // pushes projected rows back to 2 000 001 → refuse.
    const withInsert = foldOverlay(huge, [
      { kind: 'row-delete', rowId: rid('base:b1#0') },
      {
        kind: 'row-insert',
        rowId: rid('ins:o1#0'),
        position: { kind: 'end' },
        values: new Map([['id', { kind: 'number', value: 1 }]]),
      },
      REPAIR(pairMap(500, 'k', () => 'v')),
    ]).state
    expect(() =>
      composeOverlayExportSql({ viewName: 'assay_t1', base: huge, state: withInsert }, 'csv', 'e5'),
    ).toThrow(OverlayRepairExportBudgetError)
  })

  it('makes the schema op pay the live-insert branch budget (the pinned D16 behavioural change)', () => {
    const inserts = (count: number): EditOp[] =>
      Array.from({ length: count }, (_, i) => ({
        kind: 'row-insert',
        rowId: rid(`ins:o1#${String(i)}`),
        position: { kind: 'end' },
        values: new Map([['id', { kind: 'number', value: i }]]),
      }))
    expect(() =>
      composeOverlaySchemaSql(compositionFor(inserts(MAX_OVERLAY_LIVE_INSERT_BRANCHES + 1))),
    ).toThrow(OverlayLiveInsertLimitError)
    expect(() =>
      composeOverlaySchemaSql(compositionFor(inserts(MAX_OVERLAY_LIVE_INSERT_BRANCHES))),
    ).not.toThrow()
  })

  it('sanitizes CSV above the wrap layers (the guard must see the post-repair value)', () => {
    const sql = composeOverlayExportSelectSql(
      compositionFor([REPAIR(new Map([['=cmd', 'safe']]))]),
      'csv',
    )
    const guardAt = sql.indexOf('CASE WHEN "label" IS NULL')
    const wrapAt = sql.indexOf('trim(')
    expect(guardAt).toBeGreaterThan(-1)
    expect(wrapAt).toBeGreaterThan(guardAt)
  })
})

// ---------------------------------------------------------------------------
// D16b — the split-form cast check, scoped to repair-composed columns
// ---------------------------------------------------------------------------

describe('repair cast check (D16b) — split form, scoped to repair columns', () => {
  it('composes the split form for a repair column: per-row trim+TRY_CAST+IN-membership, targets conditional', () => {
    const sql = composeOverlayCastCheckSql(
      compositionFor([
        REPAIR(
          new Map([
            ['alpha', 'ALPHA'],
            ['gamma', 'GAMMA'],
          ]),
        ),
      ]),
      'label',
      'BIGINT',
    )
    expect(sql).toBe(
      `SELECT 1 FROM (SELECT "label", assay_overlay_ord FROM ` +
        `(SELECT "id", "label", (row_number() OVER () - 1) AS assay_overlay_ord FROM "assay_t1")) ` +
        `WHERE ((${wrapOperand('"label"')} IS NOT NULL AND TRY_CAST(${wrapOperand('"label"')} AS BIGINT) IS NULL ` +
        `AND ${wrapOperand('"label"')} NOT IN ('alpha', 'gamma') ` +
        `OR ${wrapOperand('"label"')} IN (SELECT k FROM (VALUES ('alpha', 'ALPHA'), ('gamma', 'GAMMA')) AS p(k, t) ` +
        `WHERE TRY_CAST(t AS BIGINT) IS NULL))) LIMIT 1`,
    )
    // Predicate sites use set membership, never CASE chains — and there is
    // no unconditional per-target branch: a target is tested only inside the
    // engine-selected semi-join that a matching key reaches.
    expect(sql).not.toContain('CASE')
    expect(sql).not.toContain('UNION ALL SELECT 1 WHERE TRY_CAST(')
    // 1 per-row operand + 1 inside the engine-selected semi-join (the
    // semi-join's TRY_CAST is stated once for the pair relation, not per key).
    expect(sql.match(/TRY_CAST\(/g)).toHaveLength(2)
  })

  it('keeps edited non-exception rows on per-edit split arms and masked edited rows on raw arms', () => {
    const sql = composeOverlayCastCheckSql(
      compositionFor([
        SET(0, '5.5'), // applied before the repair: the wrap applies → split arm
        REPAIR(new Map([['alpha', 'ALPHA']])),
        SET(2, 'not-a-number'), // applied after the repair: masked → raw arm
      ]),
      'label',
      'BIGINT',
    )
    // The masked edit's surviving sub-chain is empty (its layer excepted):
    // the raw literal is tested directly — the pre-repair arm shape.
    expect(sql).toContain(
      `(assay_overlay_ord = 2 AND ('not-a-number' IS NOT NULL AND TRY_CAST('not-a-number' AS BIGINT) IS NULL))`,
    )
    // The un-masked edit keeps its per-row split arm (passthrough + the
    // mapped-target semi-join), and the full-chain conjunct skips both.
    expect(sql).toContain(
      `(assay_overlay_ord = 0 AND (${wrapOperand("'5.5'")} IS NOT NULL AND TRY_CAST(${wrapOperand("'5.5'")} AS BIGINT) IS NULL AND ${wrapOperand("'5.5'")} NOT IN ('alpha') ` +
        `OR ${wrapOperand("'5.5'")} IN (SELECT k FROM (VALUES ('alpha', 'ALPHA')) AS p(k, t) WHERE TRY_CAST(t AS BIGINT) IS NULL)))`,
    )
    expect(sql).toContain('assay_overlay_ord NOT IN (0, 2)')
    expect(sql).not.toContain('UNION ALL SELECT 1 WHERE TRY_CAST(')
  })

  it('omits the key test when m = 0 and the exception arms when x = 0', () => {
    const m0 = composeOverlayCastCheckSql(
      compositionFor([REPAIR(new Map(), 'label', TRIM)]),
      'label',
      'BIGINT',
    )
    expect(m0).not.toContain('NOT IN')
    expect(m0).toContain(`TRY_CAST(${wrapOperand('"label"')} AS BIGINT) IS NULL)`)
    const x0 = composeOverlayCastCheckSql(
      compositionFor([REPAIR(new Map([['alpha', 'ALPHA']]))]),
      'label',
      'BIGINT',
    )
    // x = 0 ⇒ no exception arms; the key-set membership tests stay (m = 1).
    expect(x0).not.toContain('assay_overlay_ord =')
    expect(x0).toContain(`AND ${wrapOperand('"label"')} NOT IN ('alpha')`)
    expect(x0).toContain(
      `OR ${wrapOperand('"label"')} IN (SELECT k FROM (VALUES ('alpha', 'ALPHA')) AS p(k, t) WHERE TRY_CAST(t AS BIGINT) IS NULL)`,
    )
  })

  it('emits the provably-empty check for a textual target (R1-C generalized, probe §3.4)', () => {
    const sql = composeOverlayCastCheckSql(
      compositionFor([
        REPAIR(
          new Map([
            ['alpha', 'ALPHA'],
            ['beta', 'BETA'],
          ]),
        ),
      ]),
      'label',
      'VARCHAR',
    )
    expect(sql).toBe('SELECT 1 WHERE FALSE LIMIT 1')
    // The wrap's declared type is text; TRY_CAST(text AS text) cannot fail and
    // every constant is a string — the whole statement is provably empty.
    expect(sql.match(/TRY_CAST\(/g) ?? []).toHaveLength(0)
  })

  it('collapses a non-commuting multi-repair chain into one finite map (probe §3.5/probe18)', () => {
    const sql = composeOverlayCastCheckSql(
      compositionFor([
        REPAIR(
          new Map([
            ['alpha', 'ALPHA'],
            ['x', 'y'],
          ]),
        ),
        REPAIR(
          new Map([
            ['ALPHA', 'alpha2'],
            ['b', 'c'],
          ]),
        ),
      ]),
      'label',
      'BIGINT',
    )
    // Collapsed keys (chain-insertion order): alpha→alpha2 (via ALPHA),
    // x→y, b→c; 'ALPHA' is r1-passthrough that r2 maps — chain-evaluated as
    // ALPHA→alpha2. The failing subset is the engine's semi-join decision,
    // never an unconditional host-side branch.
    expect(sql).toContain(`NOT IN ('alpha', 'x', 'ALPHA', 'b')`)
    expect(sql).toContain(
      `IN (SELECT k FROM (VALUES ('alpha', 'alpha2'), ('x', 'y'), ('ALPHA', 'alpha2'), ('b', 'c')) AS p(k, t) WHERE TRY_CAST(t AS BIGINT) IS NULL)`,
    )
    expect(sql).not.toContain('UNION ALL SELECT 1 WHERE TRY_CAST(')
    // No CASE chains at predicate sites, and one per-row conjunct only.
    expect(sql).not.toContain('CASE')
    // The operand is stated four times in the row conjunct (IS NOT NULL,
    // TRY_CAST, NOT-IN-keys, IN-semi-join) — the probe's measured shape.
    expect(sql.match(/trim\(/g)).toHaveLength(4)
  })

  it('never fails a mapped target whose key no projected row holds (reviewer C1 repro)', () => {
    // Base '5'; the repair maps a key NOTHING matches to a value that cannot
    // convert. The committed window returns '5' (converts); the check must
    // answer false — the old unconditional per-target branch failed here.
    const ops: EditOp[] = [REPAIR(new Map([['absent', 'not-a-number']]))]
    const sql = composeOverlayCastCheckSql(compositionFor(ops), 'label', 'BIGINT')
    // The failing target lives ONLY inside the engine-selected semi-join.
    expect(sql).toContain(
      `IN (SELECT k FROM (VALUES ('absent', 'not-a-number')) AS p(k, t) WHERE TRY_CAST(t AS BIGINT) IS NULL)`,
    )
    expect(sql).not.toContain('UNION ALL SELECT 1 WHERE TRY_CAST(')
  })

  it('keeps per-layer masking in the check: masked at one layer, repaired by the next (reviewer C2 repro)', () => {
    // r₁ x→2; an APPLIED set writes 'bad' (masks r₁ for row 0); r₂ bad→5.
    // The committed value for row 0 is r₂('bad') = '5' — convertible — so the
    // check must pass even though the RAW value 'bad' would fail. Unioning
    // exception layers (the old shape) tested raw 'bad' and falsely failed.
    const ops: EditOp[] = [
      SET(0, 'x'),
      REPAIR(new Map([['x', '2']])),
      SET(0, 'bad'),
      REPAIR(new Map([['bad', '5']])),
    ]
    const sql = composeOverlayCastCheckSql(compositionFor(ops), 'label', 'BIGINT')
    // Row 0's arm tests its SURVIVING sub-chain (r₂) over the raw literal:
    // the mapped semi-join carries ('bad', '5'), and '5' converts.
    expect(sql).toContain(
      `(assay_overlay_ord = 0 AND (${wrapOperand("'bad'")} IS NOT NULL AND TRY_CAST(${wrapOperand("'bad'")} AS BIGINT) IS NULL AND ${wrapOperand("'bad'")} NOT IN ('bad') ` +
        `OR ${wrapOperand("'bad'")} IN (SELECT k FROM (VALUES ('bad', '5')) AS p(k, t) WHERE TRY_CAST(t AS BIGINT) IS NULL)))`,
    )
  })

  it('applies the wrap-input cast to the check operand (review round-2 critical)', () => {
    // Base DECIMAL(3,1) = 1.0 → column-cast VARCHAR → repair '01.0' →
    // 'not-a-number' → pending DOUBLE. The value entering the repair is
    // CAST(raw AS VARCHAR) = '1.0'; the key never matches, so the committed
    // window yields '1.0' and the check must answer false — predicating on
    // the RAW column trimmed a DECIMAL and was a DuckDB Binder Error.
    const numericBase: OverlayBase = {
      baseAnchor: 'b1',
      overlayAnchor: 'o1',
      columns: [{ name: 'label', type: 'DECIMAL(3,1)' }],
      baseRowCount: 1,
    }
    const ops: EditOp[] = [
      { kind: 'column-cast', column: 'label', targetType: 'VARCHAR' },
      REPAIR(new Map([['01.0', 'not-a-number']])),
    ]
    const composition = {
      viewName: 'assay_t1' as const,
      base: numericBase,
      state: foldOverlay(numericBase, ops).state,
    }
    const sql = composeOverlayCastCheckSql(composition, 'label', 'DOUBLE')
    // The operand is the wrap-input expression: the raw column under the
    // pre-repair cast, inside the trim — the identical expression the wrap
    // layer reads.
    expect(sql).toContain(`trim(CAST("label" AS VARCHAR), '${TRIM}')`)
  })

  it('tests a pending cast over the repair output even when a post-repair cast changed the declared type', () => {
    const ops: EditOp[] = [
      REPAIR(new Map([['a', 'b']])),
      { kind: 'column-cast', column: 'label', targetType: 'BIGINT' },
    ]
    const state = foldOverlay(BASE, ops).state
    const sql = composeOverlayCastCheckSql(
      { viewName: 'assay_t1', base: BASE, state },
      'label',
      'VARCHAR',
    )
    // The per-segment collapse: the post-repair chain [BIGINT, VARCHAR]
    // collapses to one conversion of the wrap output; a textual target cannot
    // fail on it, so the check is provably empty.
    expect(sql).toBe('SELECT 1 WHERE FALSE LIMIT 1')
  })
})

describe.skipIf(!hasDuckDbCli)(
  'repair cast check (D16b) — real-engine agreement against the pinned CLI',
  () => {
    const numericBase: OverlayBase = {
      baseAnchor: 'b1',
      overlayAnchor: 'o1',
      columns: [{ name: 'label', type: 'DECIMAL(3,1)' }],
      baseRowCount: 1,
    }
    const CLI_CASES: readonly {
      readonly name: string
      readonly setup: readonly string[]
      readonly base: OverlayBase
      readonly ops: EditOp[]
      readonly column: string
      readonly target: string
      readonly expectedCheck: readonly string[]
      readonly expectedWindow: readonly string[]
      readonly firingOps?: EditOp[]
      readonly expectedFiring?: readonly string[]
    }[] = [
      {
        // Real-engine agreement: the window materializes '5'; the check is empty.
        name: 'never fails a mapped target whose key no projected row holds (reviewer C1 repro)',
        setup: [
          'CREATE TABLE assay_t1 (id BIGINT, label VARCHAR);',
          "INSERT INTO assay_t1 VALUES (0, '5');",
        ],
        base: BASE,
        ops: [REPAIR(new Map([['absent', 'not-a-number']]))],
        column: 'label',
        target: 'BIGINT',
        expectedCheck: [],
        expectedWindow: ['5'],
      },
      {
        // Convertible chain output ('5'): check agrees with the committed window.
        // A failing mapped target through the SAME surviving sub-chain fires —
        // the check still catches genuine committed-cast failures.
        name: 'keeps per-layer masking in the check: masked at one layer, repaired by the next (reviewer C2 repro)',
        setup: [
          'CREATE TABLE assay_t1 (id BIGINT, label VARCHAR);',
          "INSERT INTO assay_t1 VALUES (0, 'x'), (1, '2');",
        ],
        base: BASE,
        ops: [
          SET(0, 'x'),
          REPAIR(new Map([['x', '2']])),
          SET(0, 'bad'),
          REPAIR(new Map([['bad', '5']])),
        ],
        column: 'label',
        target: 'BIGINT',
        expectedCheck: [],
        expectedWindow: ['5', '2'],
        firingOps: [
          SET(0, 'x'),
          REPAIR(new Map([['x', '2']])),
          SET(0, 'bad'),
          REPAIR(new Map([['bad', 'oops']])),
        ],
        expectedFiring: ['1'],
      },
      {
        // No failure and no Binder Error: '1.0' converts and the key never matches.
        // The firing direction: a key that DOES match maps to a failing target.
        name: 'applies the wrap-input cast to the check operand (review round-2 critical)',
        setup: [
          'CREATE TABLE assay_t1 (label DECIMAL(3,1));',
          'INSERT INTO assay_t1 VALUES (1.0);',
        ],
        base: numericBase,
        ops: [
          { kind: 'column-cast', column: 'label', targetType: 'VARCHAR' },
          REPAIR(new Map([['01.0', 'not-a-number']])),
        ],
        column: 'label',
        target: 'DOUBLE',
        expectedCheck: [],
        expectedWindow: ['1.0'],
        firingOps: [
          { kind: 'column-cast', column: 'label', targetType: 'VARCHAR' },
          REPAIR(new Map([['1.0', 'not-a-number']])),
        ],
        expectedFiring: ['1'],
      },
    ]

    it.each(CLI_CASES)(
      '$name',
      ({
        setup,
        base,
        ops,
        column,
        target,
        expectedCheck,
        expectedWindow,
        firingOps,
        expectedFiring,
      }) => {
        const composition = {
          viewName: 'assay_t1',
          base,
          state: foldOverlay(base, ops).state,
        }
        const sql = composeOverlayCastCheckSql(composition, column, target)
        expect(runCli(setup, sql + ';')).toEqual(expectedCheck)
        const windowSql = composeOverlayWindowSql({ ...composition, limit: 5, offset: 0 })
        expect(runCli(setup, `SELECT label FROM (${windowSql});`)).toEqual(expectedWindow)
        if (firingOps !== undefined) {
          const firing = composeOverlayCastCheckSql(
            {
              viewName: 'assay_t1',
              base,
              state: foldOverlay(base, firingOps).state,
            },
            column,
            target,
          )
          expect(runCli(setup, firing + ';')).toEqual(expectedFiring)
        }
      },
    )
  },
)

// ---------------------------------------------------------------------------
// CLI-executed conformance — D17 table, U5 differential, D16 schema types
// ---------------------------------------------------------------------------

/**
 * Cumulative count of DuckDB CLI process spawns made by {@link runCli} in this
 * worker. tb-2 (2026-11-18): every spawn — the plain path and the batched
 * path alike — funnels through {@link runCli}, so a test can read this as a
 * **delta** around itself to pin its own process cost (see the seeded-corpus
 * spawn pin below).
 */
let cliSpawnCount = 0

/** Run SQL against the pinned CLI and return non-empty `-list` lines. */
function runCli(setup: readonly string[], sql: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'assay-u5-repair-'))
  try {
    const script = join(dir, 'probe.sql')
    // The CLI normalizes CRLF to LF when reading a script file, which would
    // silently corrupt values that legitimately contain CR (a trim-set
    // member — the differential below seeds them). Every CR in composed SQL
    // sits inside a string literal (`sqlStringLiteral` only escapes single
    // quotes), so splicing `' || chr(13) || '` at each CR is byte-safe and
    // semantically identical; the composed bytes themselves are pinned
    // untransformed in the non-CLI sections above.
    const cliSql = sql.replaceAll('\r', "' || chr(13) || '")
    const cliSetup = setup.map((line) => line.replaceAll('\r', "' || chr(13) || '"))
    writeFileSync(script, `${[...cliSetup, cliSql].join('\n')}\n`, 'utf8')
    cliSpawnCount += 1
    const stdout = execFileSync(
      DUCKDB_CLI,
      ['-list', '-noheader', join(dir, 'u5.duckdb'), '-f', script],
      { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    return String(stdout)
      .split('\n')
      .filter((line) => line.length > 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Delimiter opening the output block of one batched query. */
const CLI_BATCH_MARK = '#tb-1-batch-end#'

/**
 * Run many independent queries in **one** CLI process and split their output
 * back into per-query blocks, in input order.
 *
 * tb-1 (2026-11-18): the U5 seeded-history corpus used to spawn the CLI twice
 * per history — once for the window dump, once for the committed-window /
 * check-agreement probe — i.e. ≈640 `execFileSync` calls for 320 histories,
 * each paying `mkdtempSync` + script write + DuckDB start-up + recursive
 * `rmSync`. A bare spawn of this shape measured ≈25 ms on this host (n=40,
 * load average ≈8), so process overhead — not the fold or composer work — was
 * ≈88% of the test's ≈18.4 s solo runtime; under scheduler contention (load
 * average ≈33 observed from an unrelated workload) that pushed the test past
 * its explicit 45 s ceiling (48.8 s / 53.2 s recorded). Batching removes
 * *processes only*: every query still runs, in the same order, against the
 * same pinned CLI, and every assertion stays exactly as strict.
 *
 * Each query is preceded by a marker `SELECT` whose single output line opens
 * its block; the markers must arrive in input order and exactly one per query,
 * so a query that never ran (or a CLI that exited early) fails loudly instead
 * of silently shrinking the corpus.
 */
function runCliBatched(setup: readonly string[], queries: readonly string[]): string[][] {
  const script = queries
    .map((query, index) => `SELECT '${CLI_BATCH_MARK}${String(index)}';\n${query}`)
    .join('\n')
  const blocks: string[][] = []
  let current: string[] | null = null
  for (const line of runCli(setup, script)) {
    if (line.startsWith(CLI_BATCH_MARK)) {
      expect(Number(line.slice(CLI_BATCH_MARK.length)), 'batched CLI block order').toBe(
        blocks.length,
      )
      current = []
      blocks.push(current)
      continue
    }
    if (current === null) {
      throw new Error(`batched CLI output before its first delimiter: ${line}`)
    }
    current.push(line)
  }
  expect(blocks.length, 'batched CLI blocks executed').toBe(queries.length)
  return blocks
}

const md5 = (value: string): string => createHash('md5').update(value, 'utf8').digest('hex')

describe.skipIf(!hasDuckDbCli)(
  'D17 conformance — the composed rewrite agrees with the wrap (probe §2.3)',
  () => {
    // The mapping used by every case below (binary equality is pinned by 'OLD').
    const MAPPING = new Map<string, string>([
      ['alpha', 'ALPHA'],
      ['bs', 'back\\slash'],
    ])
    /** The expected rewrite under test: the exact TypeScript half of the conformance claim. */
    const tsRewrite = (input: string | null): string | null => {
      if (input === null) return null
      const trimmed = trimWithCodePoints(input, TRIM)
      return MAPPING.get(trimmed) ?? trimmed
    }

    /** Each case: [name, the SQL literal spelling, the TS input (null = NULL cell)]. */
    const CASES: readonly (readonly [string, string, string | null])[] = [
      ['plain hit', `'alpha'`, 'alpha'],
      ['edge-trimmed hit', `' alpha '`, ' alpha '],
      ['miss unchanged', `'beta'`, 'beta'],
      ['passthrough is the trimmed value', `'  alpha  x '`, '  alpha  x '],
      ['CRLF edge pair', `'x\r\n'`, 'x\r\n'],
      ['all four set chars', `' \t\n\r'`, ' \t\n\r'],
      ['all-set → empty, never NULL', `'   '`, '   '],
      ['empty is data', `''`, ''],
      ['NBSP not trimmed', `'\u00A0x\u00A0'`, '\u00A0x\u00A0'],
      ['VT not trimmed', `'\u000Bx\u000C'`, '\u000Bx\u000C'],
      ['NEL + EM SPACE not trimmed', `'\u0085x\u2003'`, '\u0085x\u2003'],
      ['BOM not trimmed', `'\uFEFFx'`, '\uFEFFx'],
      ['binary equality: uppercase source misses', `'OLD'`, 'OLD'],
      ['quotes survive', `'quote''d'`, `quote'd`],
      ['astral passthrough', `'😀 alpha'`, '😀 alpha'],
      ['astral edge trimmed, interior kept', `' alpha 😀 '`, ' alpha 😀 '],
      ['non-ASCII BMP', `'héllo'`, 'héllo'],
      ['NULL never matches, never produced', `CAST(NULL AS VARCHAR)`, null],
      ['backslash key hit', `'bs'`, 'bs'],
    ]

    it('agrees with the composed wrap on every hostile literal, compared by md5', () => {
      // The production composer's two D17 paths: the base row runs through the
      // wrap's SQL `CASE trim(…)` and the live insert's literal is rewritten at
      // compose time. Both execute against the pinned CLI and must equal the
      // once-applied TS chain for every CASE, including NULL.
      const base: OverlayBase = {
        baseAnchor: 'b1',
        overlayAnchor: 'o1',
        columns: [
          { name: 'id', type: 'BIGINT' },
          { name: 'label', type: 'VARCHAR' },
        ],
        baseRowCount: 1,
      }
      const statements: string[] = ['CREATE TABLE assay_t1 (id BIGINT, label VARCHAR);']
      for (const [name, literalSql, tsInput] of CASES) {
        const ops: EditOp[] = [
          {
            kind: 'row-insert',
            rowId: rid('ins:o1#0'),
            position: { kind: 'end' },
            values: new Map<string, CellValue>([
              ['id', { kind: 'number', value: 1 }],
              ['label', tsInput === null ? { kind: 'null' } : { kind: 'string', value: tsInput }],
            ]),
          },
          REPAIR(MAPPING),
        ]
        const windowSql = composeOverlayWindowSql({
          viewName: 'assay_t1',
          base,
          state: foldOverlay(base, ops).state,
          limit: 5,
          offset: 0,
        })
        statements.push(
          'DELETE FROM assay_t1;',
          `INSERT INTO assay_t1 VALUES (0, ${literalSql});`,
          `SELECT '${name.replaceAll("'", "''")}', id, md5(label) IS NULL AS is_null, ` +
            `COALESCE(md5(label), '-') AS value_md5 FROM (${windowSql}) ORDER BY id;`,
        )
      }
      const out = runCli([], statements.join('\n'))
      const expected: string[] = []
      for (const [name, , tsInput] of CASES) {
        const tsValue = tsRewrite(tsInput)
        const tsIsNull = tsValue === null
        for (const id of [0, 1]) {
          expected.push(
            [name, String(id), tsIsNull ? 'true' : 'false', tsIsNull ? '-' : md5(tsValue)].join(
              '|',
            ),
          )
        }
      }
      expect(out).toEqual(expected)
    })
  },
)

// ---------------------------------------------------------------------------
// U5 — the differential: real fold + real composer vs the §6.2 model (P8)
// ---------------------------------------------------------------------------

/** mulberry32 — deterministic across platforms (repo convention: no Math.random). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79a5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Rng {
  int(min: number, max: number): number
  pick<T>(items: readonly T[]): T
  bool(p?: number): boolean
}

function makeRng(seed: number): Rng {
  const next = mulberry32(seed)
  return {
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => items[Math.floor(next() * items.length)] as (typeof items)[number],
    bool: (p = 0.5) => next() < p,
  }
}

/** The non-commuting P8 mapping pool plus edge-whitespace/dead-key-free keys. */
const MAPPING_POOL: ReadonlyArray<readonly (readonly [string, string])[]> = [
  [['old', 'middle']],
  [['middle', 'final']],
  [['old', 'new']],
  [['a', 'b']],
  [
    ['old', 'middle'],
    ['a', 'b'],
  ],
  [
    ['middle', 'final'],
    ['x', 'y'],
  ],
]
/** Base cell values the generator draws from (NULL and '' are data). */
const VALUE_POOL: ReadonlyArray<string | null> = [
  'old',
  'middle',
  'a',
  'x',
  'b',
  ' alpha ',
  'x\r\n',
  '',
  null,
  'beta',
]

const DIFF_BASE: OverlayBase = {
  baseAnchor: 'b1',
  overlayAnchor: 'o1',
  columns: [
    { name: 'id', type: 'BIGINT' },
    { name: 'label', type: 'VARCHAR' },
  ],
  baseRowCount: 6,
}

const DIFF_SETUP = [
  'CREATE TABLE assay_t1 (id BIGINT, label VARCHAR);',
  `INSERT INTO assay_t1 VALUES ` +
    Array.from(
      { length: DIFF_BASE.baseRowCount },
      (_, i) => `(${String(i)}, ${i % 2 === 1 ? 'NULL' : `'row${String(i)}'`})`,
    ).join(', ') +
    ';',
]

interface DiffRow {
  readonly key: string
  readonly baseLabel: string | null
  readonly isInsert: boolean
  readonly seq: number
  live: boolean
  edit: { value: string | null; exists: boolean }
  /** Positions of applied value-ops on (row, label) — for masking. */
  readonly appliedValueOps: number[]
  /** Repair positions whose liveness snapshot included this row. */
  readonly liveAtRepair: number[]
}

/**
 * The independent §6.2 model: replay the log materialized (values in TS),
 * driven by the REAL fold's outcomes (premise: only applied ops change
 * values; logged no-ops never mask). Returns the expected label per live row.
 */
function modelExpectedLabels(ops: readonly EditOp[]): Map<string, string | null> {
  const rows = new Map<string, DiffRow>()
  for (let i = 0; i < DIFF_BASE.baseRowCount; i++) {
    rows.set(`base:b1#${String(i)}`, {
      key: `base:b1#${String(i)}`,
      baseLabel: i % 2 === 1 ? null : `row${String(i)}`,
      isInsert: false,
      seq: -1,
      live: true,
      edit: { value: null, exists: false },
      appliedValueOps: [],
      liveAtRepair: [],
    })
  }
  const { applications } = foldOverlay(DIFF_BASE, ops)
  let nextSeq = 0
  ops.forEach((op, position) => {
    const outcome = (applications[position] as { outcome: { status: string } }).outcome.status
    switch (op.kind) {
      case 'cell-set':
      case 'cell-revert': {
        const target = rows.get(op.rowId)
        if (target === undefined || outcome !== 'applied') return
        target.appliedValueOps.push(position)
        if (op.kind === 'cell-set') {
          const value = op.value.kind === 'null' ? null : (op.value as { value: string }).value
          target.edit = { value, exists: true }
        } else {
          target.edit = { value: null, exists: false }
        }
        return
      }
      case 'row-insert': {
        if (outcome !== 'applied') return
        rows.set(op.rowId, {
          key: op.rowId,
          baseLabel: op.values.has('label')
            ? (op.values.get('label') as { kind: string; value?: string; text?: string }).kind ===
              'null'
              ? null
              : ((op.values.get('label') as { value?: string }).value ?? null)
            : null,
          isInsert: true,
          seq: nextSeq++,
          live: true,
          edit: { value: null, exists: false },
          appliedValueOps: [],
          liveAtRepair: [],
        })
        return
      }
      case 'row-delete': {
        const target = rows.get(op.rowId)
        if (target !== undefined && outcome === 'applied') target.live = false
        return
      }
      case 'row-restore': {
        const target = rows.get(op.rowId)
        if (target !== undefined && outcome === 'applied') target.live = true
        return
      }
      case 'row-uninsert': {
        if (outcome === 'applied') rows.delete(op.rowId)
        return
      }
      case 'column-repair': {
        if (outcome !== 'applied') return
        // Liveness snapshot at p: which rows were live just before this op.
        for (const row of rows.values()) if (row.live) row.liveAtRepair.push(position)
        return
      }
      default:
        return // renames/casts: not generated in the single-column corpus
    }
  })

  const expected = new Map<string, string | null>()
  for (const row of rows.values()) {
    if (!row.live) continue
    // The cursor underlying value u.
    let value = row.edit.exists ? row.edit.value : row.baseLabel
    // Forward position-order composition: repair k applies iff the row was
    // live at p_k AND no applied value-op on the row sits after p_k.
    ops.forEach((op, position) => {
      if (op.kind !== 'column-repair') return
      const liveAtP = row.liveAtRepair.includes(position)
      const masked = row.appliedValueOps.some((appliedAt) => appliedAt > position)
      if (!liveAtP || masked) return
      const mapping = (op as { mapping: ReadonlyMap<string, string> }).mapping
      const trim = (op as { trim?: string }).trim
      if (value !== null) {
        const trimmed = trim !== undefined ? trimWithCodePoints(value, trim) : value
        value = mapping.get(trimmed) ?? trimmed
      }
    })
    expected.set(row.key, value)
  }
  return expected
}

/** Seeded, liveness-mirroring generator over the single-column corpus (P8 discipline). */
function genDiffOps(rng: Rng, length: number): EditOp[] {
  const ops: EditOp[] = []
  const liveBase = new Set<number>(Array.from({ length: DIFF_BASE.baseRowCount }, (_, i) => i))
  const liveInserts = new Set<number>()
  const deadInserts = new Set<number>()
  const edits = new Map<string, string | null>()
  let seq = 0
  for (let i = 0; i < length; i++) {
    const roll = rng.int(0, 9)
    if (roll <= 2) {
      // cell-set on a live row (sometimes repeating the current edit → no-op)
      const useInsert = liveInserts.size > 0 && rng.bool()
      const key = useInsert
        ? `ins:o1#${String(rng.pick([...liveInserts]))}`
        : `base:b1#${String(rng.pick([...liveBase]))}`
      const current = edits.get(key)
      const value = current !== undefined && rng.bool(0.25) ? current : rng.pick(VALUE_POOL)
      edits.set(key, value)
      ops.push({
        kind: 'cell-set',
        rowId: rid(key),
        column: 'label',
        value: value === null ? { kind: 'null' } : { kind: 'string', value },
      })
    } else if (roll === 3) {
      // cell-revert on a row that has an edit (occasionally without → no-op)
      const edited = [...edits.keys()]
      const key =
        edited.length > 0 && rng.bool(0.85)
          ? (rng.pick(edited) as string)
          : `base:b1#${String(rng.pick([...liveBase]))}`
      edits.delete(key)
      ops.push({ kind: 'cell-revert', rowId: rid(key), column: 'label' })
    } else if (roll === 4) {
      // row-insert with the next seq
      const values = new Map<string, CellValue>([['id', { kind: 'number', value: 100 + seq }]])
      if (rng.bool(0.8)) {
        const value = rng.pick(VALUE_POOL)
        values.set('label', value === null ? { kind: 'null' } : { kind: 'string', value })
        edits.set(`ins:o1#${String(seq)}`, value)
      }
      ops.push({
        kind: 'row-insert',
        rowId: rid(`ins:o1#${String(seq)}`),
        position: rng.bool(0.5) ? { kind: 'end' } : { kind: 'start' },
        values,
      })
      liveInserts.add(seq)
      seq += 1
    } else if (roll === 5) {
      // row-delete on a live row
      const useInsert = liveInserts.size > 0 && rng.bool(0.4)
      if (useInsert) {
        const target = rng.pick([...liveInserts])
        liveInserts.delete(target)
        deadInserts.add(target)
        ops.push({ kind: 'row-delete', rowId: rid(`ins:o1#${String(target)}`) })
      } else if (liveBase.size > 0) {
        const target = rng.pick([...liveBase])
        liveBase.delete(target)
        ops.push({ kind: 'row-delete', rowId: rid(`base:b1#${String(target)}`) })
      }
    } else if (roll === 6) {
      // row-restore on a dead row
      const deadBase: number[] = []
      for (let o = 0; o < DIFF_BASE.baseRowCount; o++) if (!liveBase.has(o)) deadBase.push(o)
      if (deadInserts.size > 0 && rng.bool(0.4)) {
        const target = rng.pick([...deadInserts])
        deadInserts.delete(target)
        liveInserts.add(target)
        ops.push({ kind: 'row-restore', rowId: rid(`ins:o1#${String(target)}`) })
      } else if (deadBase.length > 0) {
        const target = rng.pick(deadBase)
        liveBase.add(target)
        ops.push({ kind: 'row-restore', rowId: rid(`base:b1#${String(target)}`) })
      }
    } else if (roll <= 8) {
      // column-repair (sometimes repeating a mapping → no-op-adjacent replay)
      const pairs = rng.pick(MAPPING_POOL)
      ops.push({
        kind: 'column-repair',
        column: 'label',
        ...(rng.bool(0.7) ? { trim: TRIM } : {}),
        mapping: new Map(pairs),
      })
    } else {
      // a value-op on a DEAD row: the real fold conflicts it, the model
      // ignores it — the corpus stays honest because outcomes drive both.
      ops.push({
        kind: 'cell-revert',
        rowId: rid(`base:b1#${String(rng.int(0, DIFF_BASE.baseRowCount - 1))}`),
        column: 'label',
      })
    }
  }
  return ops
}

describe.skipIf(!hasDuckDbCli)('U5 differential — real fold + composer vs the §6.2 model', () => {
  /** The composed window SQL (row ids included) for one history. */
  function diffWindowSql(ops: readonly EditOp[]): string {
    return composeOverlayWindowSql({
      viewName: 'assay_t1',
      base: DIFF_BASE,
      state: foldOverlay(DIFF_BASE, ops).state,
      includeRowIds: true,
      limit: DIFF_BASE.baseRowCount + ops.length + 5,
      offset: 0,
    })
  }

  /** The window dump query: one `rowId|null-flag|label-md5` line per projected row. */
  function windowDumpSql(ops: readonly EditOp[]): string {
    return (
      `SELECT assay_row_id, md5(label) IS NULL AS null_label, ` +
      `COALESCE(md5(label), '-') AS label_md5 FROM (${diffWindowSql(ops)});`
    )
  }

  /** Parse a window dump block into rowId → md5-or-NULL rows. */
  function parseWindowRows(lines: readonly string[]): Map<string, string> {
    const result = new Map<string, string>()
    for (const line of lines) {
      const [rowId, nullFlag, labelMd5] = line.split('|')
      if (rowId === undefined) continue
      result.set(rowId, nullFlag === 'true' ? 'NULL' : (labelMd5 as string))
    }
    return result
  }

  /** Execute the composed window (with row ids) and return rowId → md5-or-NULL rows. */
  function executeWindow(ops: readonly EditOp[]): Map<string, string> {
    return parseWindowRows(runCli(DIFF_SETUP, windowDumpSql(ops)))
  }

  function expectDifferential(ops: readonly EditOp[], label: string): void {
    const expected = modelExpectedLabels(ops)
    const actual = executeWindow(ops)
    expect([...actual.keys()].sort(), `${label}: projected rows`).toEqual(
      [...expected.keys()].sort(),
    )
    for (const [rowId, value] of expected) {
      const actualValue = actual.get(rowId) as string
      const expectedEncoding = value === null ? 'NULL' : md5(value)
      expect(actualValue, `${label}: row ${rowId}`).toBe(expectedEncoding)
    }
  }

  const DIFFERENTIAL_CASES: readonly (readonly [label: string, ops: EditOp[]])[] = [
    [
      'the round-3 counterexample: forward composition of non-commuting repairs',
      [SET(0, 'old'), REPAIR(new Map([['old', 'middle']])), REPAIR(new Map([['middle', 'final']]))],
    ],
    [
      'an applied set between repairs masks the earlier repair only',
      [
        SET(0, 'old'),
        REPAIR(new Map([['old', 'middle']])),
        SET(0, 'old'), // applied AFTER r1 → masks r1; r2 still applies
        REPAIR(new Map([['old', 'final']])),
      ],
    ],
    [
      'a logged NO-OP set between repairs never masks (round-4 correction)',
      [
        SET(0, 'old'),
        REPAIR(new Map([['old', 'middle']])),
        SET(0, 'old'), // identical to the edit already present → no-op
        REPAIR(new Map([['middle', 'final']])),
      ],
    ],
    [
      'a logged NO-OP revert between repairs never masks',
      [
        REPAIR(new Map([['old', 'middle']])),
        { kind: 'cell-revert', rowId: rid('base:b1#0'), column: 'label' }, // no edit → no-op
        REPAIR(new Map([['middle', 'final']])),
      ],
    ],
    [
      'an APPLIED revert between repairs masks the earlier repair',
      [
        SET(0, 'x'),
        REPAIR(new Map([['x', 'middle']])),
        { kind: 'cell-revert', rowId: rid('base:b1#0'), column: 'label' }, // applied → masks r1
        REPAIR(new Map([['row0', 'from-base']])),
      ],
    ],
    [
      'delete/restore: a restored row shows its pre-repair effective value (P3)',
      [
        SET(1, 'edited'), // edit before deletion, survives under the tombstone
        { kind: 'row-delete', rowId: rid('base:b1#1') },
        REPAIR(
          new Map([
            ['edited', 'REPAIRED'],
            ['row1', 'ROW1'],
          ]),
        ),
        { kind: 'row-restore', rowId: rid('base:b1#1') },
      ],
    ],
    [
      'a later absolute write wins even when it writes a mapping-source value (P2)',
      [
        REPAIR(new Map([['old', 'new']])),
        SET(0, 'old'), // writes the SOURCE value after the repair
      ],
    ],
    [
      'inserts between and after repairs: the D17 rewrite meets the layered wrap',
      [
        {
          kind: 'row-insert',
          rowId: rid('ins:o1#0'),
          position: { kind: 'end' },
          values: new Map([['label', { kind: 'string', value: 'old' }]]),
        },
        REPAIR(new Map([['old', 'middle']])),
        {
          kind: 'row-insert',
          rowId: rid('ins:o1#1'),
          position: { kind: 'end' },
          values: new Map([['label', { kind: 'string', value: 'old' }]]),
        },
        REPAIR(new Map([['middle', 'final']])),
      ],
    ],
  ]

  it.each(DIFFERENTIAL_CASES)('%s', (label, ops) => {
    expectDifferential(ops, label)
  })

  /**
   * The two probes behind the pending-cast agreement assertion for one
   * history, composed so they can run **next to** the window dump in one CLI
   * call: (1) the committed window holds a value that fails
   * `TRY_CAST(label AS BIGINT)`, and (2) the composed cast check fires. Both
   * read the same composed relation, so they must agree — the check fires
   * exactly when some committed window value fails the cast. The window's cell
   * values themselves are compared against the §6.2 model by
   * {@link executeWindow} in the same loop iteration.
   */
  function checkAgreementProbes(ops: readonly EditOp[]): [string, string] {
    const committedFailure =
      `SELECT 'w' AS src, 1 AS hit FROM (${diffWindowSql(ops)}) ` +
      `WHERE label IS NOT NULL AND TRY_CAST(label AS BIGINT) IS NULL LIMIT 1;`
    const composition = {
      viewName: 'assay_t1',
      base: DIFF_BASE,
      state: foldOverlay(DIFF_BASE, ops).state,
    }
    const checkSql = composeOverlayCastCheckSql(composition, 'label', 'BIGINT')
    const checkFires = `SELECT 'c' AS src, 1 AS hit FROM (${checkSql}) LIMIT 1;`
    return [committedFailure, checkFires]
  }

  /** The agreement assertion over the two probes' `w|1` / `c|1` output lines. */
  function expectCheckAgreement(lines: readonly string[], label: string): void {
    const committed = lines.some((line) => line === 'w|1')
    const fired = lines.some((line) => line === 'c|1')
    expect(fired, label).toBe(committed)
  }

  /** Queries enqueued per history by the batched seeded corpus below. */
  const QUERIES_PER_HISTORY = 3

  /**
   * The corpus seeds, in order. tb-2: named (values unchanged) so the spawn
   * pin below can bind its expectation to {@link CORPUS_SEEDS.length} and
   * stay self-maintaining if the seed list ever grows.
   */
  const CORPUS_SEEDS: readonly number[] = [20261115, 7, 199, 404, 271828, 88, 31337, 5150]

  it('seeded randomized histories over the real fold and composer: 0 mismatches', () => {
    let cellChecks = 0
    let multiRepairCases = 0
    let histories = 0
    let checkAgreements = 0
    const spawnsBeforeCorpus = cliSpawnCount
    for (const seed of CORPUS_SEEDS) {
      const rng = makeRng(seed)
      // tb-1: the RNG stream is consumed in exactly the same order as the
      // per-history loop did (generate, then execute), but the seed's 40
      // histories are *executed* in one CLI process: 3 queries each (window
      // dump, committed-window probe, cast-check probe) batched into a single
      // spawn — 8 spawns for the whole 320-history corpus instead of ≈640. No
      // history, cell check or check agreement is dropped or reordered.
      const sessions: EditOp[][] = []
      for (let session = 0; session < 40; session++) {
        sessions.push(genDiffOps(rng, rng.int(4, 14)))
      }
      const blocks = runCliBatched(
        DIFF_SETUP,
        sessions.flatMap((ops) => [windowDumpSql(ops), ...checkAgreementProbes(ops)]),
      )
      for (let session = 0; session < sessions.length; session++) {
        const ops = sessions[session] as EditOp[]
        const first = session * QUERIES_PER_HISTORY
        histories += 1
        const repairCount = ops.filter((op) => op.kind === 'column-repair').length
        if (repairCount >= 2) multiRepairCases += 1
        const expected = modelExpectedLabels(ops)
        const actual = parseWindowRows(blocks[first] as string[])
        expect(
          [...actual.keys()].sort(),
          `seed ${String(seed)} session ${String(session)}: projected rows`,
        ).toEqual([...expected.keys()].sort())
        for (const [rowId, value] of expected) {
          const actualValue = actual.get(rowId) as string
          expect(actualValue, `seed ${String(seed)} session ${String(session)} row ${rowId}`).toBe(
            value === null ? 'NULL' : md5(value),
          )
          cellChecks += 1
        }
        // The pending-cast check must agree with the committed window on
        // every history (fires iff some committed value fails TRY_CAST).
        expectCheckAgreement(
          [...(blocks[first + 1] as string[]), ...(blocks[first + 2] as string[])],
          `check vs committed window (seed ${String(seed)} session ${String(session)})`,
        )
        checkAgreements += 1
      }
    }
    // The corpus must actually exercise the rule (guard against a vacuous pass).
    expect(histories).toBe(320)
    expect(cellChecks).toBeGreaterThan(1500)
    expect(multiRepairCases).toBeGreaterThan(60)
    expect(checkAgreements).toBe(320)
    // tb-2 (2026-11-18): pin the batching itself, not only its wall clock.
    // The 45 s ceiling below is now ≈24–36x the solo cost, so it no longer
    // detects a regression: re-introducing the pre-TB-1 per-history `runCli`
    // pattern (≈640 spawns = 2 per history) re-measures ≈17.7 s solo against
    // that ceiling — a pass on a quiet host, and the TB-1 flake returns under
    // load (48.8 s / 53.2 s were recorded at load average ≈33). This delta is
    // the contract: exactly **one CLI process per seed** — each seed batches
    // its 40 histories × 3 queries into a single marker-delimited spawn via
    // `runCliBatched` — so 8 seeds ⇒ 8 spawns (measured 8 before and after
    // this pin; seeded test 1.26–1.27 s solo, n=2, load average 1.2–2.0, and
    // 1.52 s under coverage instrumentation, n=1, load average ≈19.9). The
    // revert drill — `runCliBatched` forced to spawn per query (960 spawns;
    // the historical per-history revert is ≈640) — passed every assertion and
    // counter above and failed ONLY this pin, at 26.5 s (n=1, load average
    // 2.3–3.0): still under the 45 s ceiling, i.e. exactly the silent
    // regression this delta exists to catch. Binding to `CORPUS_SEEDS.length`
    // keeps it exact yet self-maintaining. It relaxes nothing: no assertion,
    // counter, ceiling or query above changes — the pin only adds a failure
    // mode (spawn count ≠ seed count) that is silent today.
    expect(
      cliSpawnCount - spawnsBeforeCorpus,
      'seeded-corpus CLI spawns: one DuckDB process per seed ' +
        '(8 seeds ⇒ 8 spawns, each batching its 40 histories × 3 queries); ' +
        'more spawns means the TB-1 batching was reverted and the spawn storm ' +
        '(≈640) — and with it the timeout flake — is back',
    ).toBe(CORPUS_SEEDS.length)
    // tb-1: the 45 s ceiling is deliberately unchanged — it was never the
    // defect (48.8 s / 53.2 s were observed against it while the host carried
    // load average ≈33 from an unrelated workload). The fix is the ≈640 → 8
    // spawns above (see `runCliBatched`): the same 320 histories, the same
    // ≥1500 cell checks and the same 320 check agreements now measure
    // 1.25–1.87 s solo (n=8, load average 8.6–23.7; 3.2 s once at load average
    // 97.5) and 4.7–7.0 s under the coverage leg's instrumentation (n=10: six
    // worker coverage legs at 5.2–7.0 s, load average 17.6–33, plus four
    // reviewer verbose legs at 4.7–5.7 s, load average 0.4–21), so the ceiling
    // is ≈24–36x the solitary cost and ≈6.4–9.7x the instrumented one — even
    // the ≈2.8x spawn inflation measured at load average ≈33 leaves an order
    // of magnitude of headroom. A budget, never 0/Infinity (gd-1 register,
    // `vitest.config.ts`), and it relaxes nothing: the corpus counters above
    // are what proves the batched run executed every history.
  }, 45_000)

  it('check-agreement corpus fires in both directions (non-vacuous)', () => {
    // A numeric-corpus fixture where BOTH directions are reachable: every
    // committed value converts (all-silent) only when the repair maps the
    // non-numeric seeds away; any surviving non-numeric value fires both.
    const numericBase: OverlayBase = {
      baseAnchor: 'b1',
      overlayAnchor: 'o1',
      columns: [
        { name: 'id', type: 'BIGINT' },
        { name: 'label', type: 'VARCHAR' },
      ],
      baseRowCount: 4,
    }
    const numericSetup = [
      'CREATE TABLE assay_t1 (id BIGINT, label VARCHAR);',
      "INSERT INTO assay_t1 VALUES (0, '5'), (1, 'x'), (2, '7'), (3, 'y');",
    ]
    const pool: ReadonlyArray<readonly (readonly [string, string])[]> = [
      [['x', '9']],
      [['x', 'oops']],
      [
        ['x', '9'],
        ['y', '11'],
      ],
      [
        ['x', '9'],
        ['y', 'nope'],
      ],
    ]
    let fired = 0
    let silent = 0
    for (const seed of [20261115, 7]) {
      const rng = makeRng(seed)
      for (let session = 0; session < 20; session++) {
        const ops: EditOp[] = []
        const live = [0, 1, 2, 3]
        const dead: number[] = []
        for (let step = 0, n = rng.int(2, 8); step < n; step++) {
          const roll = rng.int(0, 4)
          if (roll <= 1) {
            const ordinal = rng.pick(live)
            const value = rng.pick(['5', 'x', '7', 'y', '9', '11'])
            ops.push({
              kind: 'cell-set',
              rowId: rid(`base:b1#${String(ordinal)}`),
              column: 'label',
              value: { kind: 'string', value },
            })
          } else if (roll === 2) {
            ops.push({
              kind: 'cell-revert',
              rowId: rid(`base:b1#${String(rng.pick(live))}`),
              column: 'label',
            })
          } else if (roll === 3 && live.length > 1) {
            const ordinal = rng.pick(live)
            dead.push(ordinal)
            live.splice(live.indexOf(ordinal), 1)
            ops.push({ kind: 'row-delete', rowId: rid(`base:b1#${String(ordinal)}`) })
          } else if (dead.length > 0) {
            const ordinal = rng.pick(dead)
            dead.splice(dead.indexOf(ordinal), 1)
            live.push(ordinal)
            ops.push({ kind: 'row-restore', rowId: rid(`base:b1#${String(ordinal)}`) })
          }
        }
        ops.push({
          kind: 'column-repair',
          column: 'label',
          ...(rng.bool(0.7) ? { trim: TRIM } : {}),
          mapping: new Map(rng.pick(pool)),
        })
        const composition = {
          viewName: 'assay_t1' as const,
          base: numericBase,
          state: foldOverlay(numericBase, ops).state,
        }
        const windowSql = composeOverlayWindowSql({
          ...composition,
          limit: numericBase.baseRowCount + 5,
          offset: 0,
        })
        const committedFailure =
          `SELECT 'w' AS src, 1 AS hit FROM (${windowSql}) ` +
          `WHERE label IS NOT NULL AND TRY_CAST(label AS BIGINT) IS NULL LIMIT 1;`
        const checkSql = composeOverlayCastCheckSql(composition, 'label', 'BIGINT')
        const checkFires = `SELECT 'c' AS src, 1 AS hit FROM (${checkSql}) LIMIT 1;`
        const out = runCli(numericSetup, [committedFailure, checkFires].join('\n'))
        expect(out.some((line) => line === 'c|1')).toBe(out.some((line) => line === 'w|1'))
        if (out.some((line) => line === 'c|1')) fired += 1
        else silent += 1
      }
    }
    // Both directions must occur — an always-firing or always-silent
    // agreement would be vacuous.
    expect(fired).toBeGreaterThan(0)
    expect(silent).toBeGreaterThan(0)
  }, 30_000)
  // The 45 s budget above is per-test, never a weakened assertion: one CLI
  // spawn per history (the repo's pinned-CLI agreement pattern) costs ~16 s
  // wall for 320 histories once each spawn also carries the check-agreement
  // statement, against the node project's 5000 ms default — the same
  // harness-ceiling class gd-1 documented for the CLI integration suite.
})

// ---------------------------------------------------------------------------
// D16 conformance — schema type preservation against the engine
// ---------------------------------------------------------------------------

describe.skipIf(!hasDuckDbCli)('D16 conformance — schema types against the pinned CLI', () => {
  const TYPED_SETUP = [
    `CREATE TABLE assay_t1 (
      id BIGINT,
      label VARCHAR,
      amount DECIMAL(10,2),
      ratio DOUBLE,
      tags INTEGER[],
      rec STRUCT(a INTEGER),
      blob BLOB,
      day DATE,
      flag BOOLEAN,
      status ENUM('a','b')
    );`,
    `INSERT INTO assay_t1 VALUES (1, 'x', 1.5, 2.5, [1], {'a': 1}, '\u0001\x02', DATE '2020-01-01', true, 'a');`,
  ]

  function describedTypes(ops: readonly EditOp[]): Map<string, string> {
    const schemaSql = composeOverlaySchemaSql({
      viewName: 'assay_t1',
      base: {
        baseAnchor: 'b1',
        overlayAnchor: 'o1',
        columns: [
          { name: 'id', type: 'BIGINT' },
          { name: 'label', type: 'VARCHAR' },
          { name: 'amount', type: 'DECIMAL(10,2)' },
          { name: 'ratio', type: 'DOUBLE' },
          { name: 'tags', type: 'INTEGER[]' },
          { name: 'rec', type: 'STRUCT(a INTEGER)' },
          { name: 'blob', type: 'BLOB' },
          { name: 'day', type: 'DATE' },
          { name: 'flag', type: 'BOOLEAN' },
          { name: 'status', type: "ENUM('a','b')" },
        ],
        baseRowCount: 1,
      },
      state: foldOverlay(
        {
          baseAnchor: 'b1',
          overlayAnchor: 'o1',
          columns: [
            { name: 'id', type: 'BIGINT' },
            { name: 'label', type: 'VARCHAR' },
            { name: 'amount', type: 'DECIMAL(10,2)' },
            { name: 'ratio', type: 'DOUBLE' },
            { name: 'tags', type: 'INTEGER[]' },
            { name: 'rec', type: 'STRUCT(a INTEGER)' },
            { name: 'blob', type: 'BLOB' },
            { name: 'day', type: 'DATE' },
            { name: 'flag', type: 'BOOLEAN' },
            { name: 'status', type: "ENUM('a','b')" },
          ],
          baseRowCount: 1,
        },
        ops,
      ).state,
    })
    const out = runCli(TYPED_SETUP, schemaSql + ';')
    const types = new Map<string, string>()
    for (const line of out) {
      const fields = line.split('|')
      if (fields[0] !== undefined && fields[1] !== undefined) types.set(fields[0], fields[1])
    }
    return types
  }

  const ALL_TYPES: Readonly<Record<string, string>> = {
    id: 'BIGINT',
    label: 'VARCHAR',
    amount: 'DECIMAL(10,2)',
    ratio: 'DOUBLE',
    tags: 'INTEGER[]',
    rec: 'STRUCT(a INTEGER)',
    blob: 'BLOB',
    day: 'DATE',
    flag: 'BOOLEAN',
    status: "ENUM('a', 'b')",
  }

  it.each([
    {
      name: 'preserves DECIMAL/ENUM/BLOB/array/struct types on repair-free columns; the repaired column reports its wrap type',
      ops: [
        REPAIR(new Map([['x', 'y']])),
        {
          kind: 'row-insert',
          rowId: rid('ins:o1#0'),
          position: { kind: 'end' },
          values: new Map([['label', { kind: 'string', value: 'ins' }]]),
        },
        {
          kind: 'cell-set',
          rowId: rid('base:b1#0'),
          column: 'amount',
          value: { kind: 'text', text: '9.99' },
        },
      ] as EditOp[],
      expected: ALL_TYPES,
    },
    {
      name: 'reports the post-repair cast outside the wrap as the declared type',
      ops: [
        REPAIR(new Map([['x', 'y']])),
        { kind: 'column-cast', column: 'label', targetType: 'BIGINT' },
      ] as EditOp[],
      expected: { ...ALL_TYPES, label: 'BIGINT' },
    },
  ])('$name', ({ ops, expected }) => {
    const types = describedTypes(ops)
    for (const [column, type] of Object.entries(expected)) {
      expect(types.get(column), column).toBe(type)
    }
  })

  it('keeps the composed cast check runnable end-to-end: convertible values pass and a passthrough fires', () => {
    // The composed cast check for a repair column answers the same question
    // the committed window would: a mapping target hoisted as a constant
    // ('1' converts), '5.5' converts by rounding (probe17 T2 — pin whatever
    // the engine does), and a passthrough that cannot convert fires it.
    const checkSql = composeOverlayCastCheckSql(
      compositionFor([REPAIR(new Map([['alpha', '1']]))]),
      'label',
      'BIGINT',
    )
    const clean = runCli(
      [
        'CREATE TABLE assay_t1 (id BIGINT, label VARCHAR);',
        `INSERT INTO assay_t1 VALUES (0, 'alpha'), (1, '5.5');`,
      ],
      checkSql + ';',
    )
    expect(clean).toEqual([]) // mapped constant converts; '5.5' rounds to 6
    const failing = runCli(
      [
        'CREATE TABLE assay_t1 (id BIGINT, label VARCHAR);',
        `INSERT INTO assay_t1 VALUES (0, 'not-a-number');`,
      ],
      checkSql + ';',
    )
    expect(failing).toEqual(['1']) // the existence probe fires on the passthrough
  })
})
