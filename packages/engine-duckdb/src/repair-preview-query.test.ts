// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { OverlayBase } from '@assay/domain'
import { initialState, MAX_REPAIR_MAPPING_PAIRS, MAX_REPAIR_TRIM_CODE_POINTS } from '@assay/domain'
import { composeOverlayExportSelectSql } from './export-query.js'
import type { OverlayComposition } from './overlay-query.js'
import {
  assertEngineRepairPlanWithinEnvelope,
  composeRepairPreviewCountSql,
  parseEngineRepairPlan,
  repairAffectedFilter,
  repairAffectedPredicate,
} from './repair-preview-query.js'
import type { EngineRepairPlan } from './repair-preview-query.js'

/**
 * B1/ENG-2 — the affected-set predicate, the plan's wire/envelope gates, and
 * the count composition, pinned byte-exactly.
 *
 * The predicate is the one expression this op authors (the relation comes from
 * the engine's exported export-SELECT composer and the literals from its own
 * escaper), so its exact text is worth pinning: identifier quoting,
 * single-quote doubling, the explicit `trim(<col>, <set>)` construct the
 * composer itself emits, the pair-set cancellation term, the key list, and the
 * NULL rule. The equivalence of this predicate with the *applied* effect is
 * pinned against the real engine in `repair-preview-query.engine.test.ts` (for
 * every plan shape the fold accepts, including the trim/mapping cancellation);
 * these are the composition's own invariants.
 *
 * The plan boundary is pinned here too: every hostile value the wire can carry
 * either fails the structural parse (nothing composed, nothing executed) or
 * fails the envelope with a value-free sentence — and a legitimate-but-hostile
 * *value* is escaped into the composed SQL, never interpolated.
 */

const BASE: OverlayBase = {
  baseAnchor: 'fv-5-1000',
  overlayAnchor: 'ov-1',
  columns: [
    { name: 'id', type: 'BIGINT' },
    { name: 'country', type: 'VARCHAR' },
  ],
  baseRowCount: 5,
}

const COMPOSITION: OverlayComposition = {
  viewName: 'assay_t1',
  base: BASE,
  state: initialState(BASE),
}

/** A wire plan; `pairs` is the array form the protocol carries. */
function plan(overrides: Partial<EngineRepairPlan> = {}): EngineRepairPlan {
  return { column: 'country', pairs: [['SG', 'Singapore']], ...overrides }
}

describe('repairAffectedPredicate — the exact affected rule as one filter clause', () => {
  const PREDICATES: readonly {
    readonly name: string
    readonly subject: EngineRepairPlan
    readonly expected: string
    readonly trimOccurrences: number
  }[] = [
    {
      name: 'without a trim: the pair set cancels an identity pair, the key list keeps the rest',
      subject: plan(),
      expected:
        'IS NOT NULL AND ("country", "country") NOT IN (VALUES (\'SG\', \'Singapore\')) ' +
        'AND ("country" IN (\'SG\') OR "country" <> "country")',
      trimOccurrences: 0,
    },
    {
      name: 'with a trim: one trim() operand, the trim diff AND the mapping both feed the pair set',
      subject: plan({ trim: ' \t', pairs: [['SG', 'Singapore']] }),
      expected:
        'IS NOT NULL AND ' +
        "(trim(\"country\", ' \t'), \"country\") NOT IN (VALUES ('SG', 'Singapore')) AND " +
        '(trim("country", \' \t\') IN (\'SG\') OR trim("country", \' \t\') <> "country")',
      trimOccurrences: 3,
    },
    {
      name: 'a trim-only plan changes rows only through the trim term',
      subject: plan({ trim: ' ', pairs: [] }),
      expected: 'IS NOT NULL AND trim("country", \' \') <> "country"',
      trimOccurrences: 1,
    },
    {
      // `M = {SG → SG}`: term A matches `(SG, SG)`, so the row is NOT affected —
      // the fold accepts this plan and it must preview as zero-affected (U1).
      name: 'an identity pair is a real cancellation: no trim, nothing changes',
      subject: plan({ pairs: [['SG', 'SG']] }),
      expected:
        'IS NOT NULL AND ("country", "country") NOT IN (VALUES (\'SG\', \'SG\')) ' +
        'AND ("country" IN (\'SG\') OR "country" <> "country")',
      trimOccurrences: 0,
    },
    {
      // Reviewer's real-engine case: trim ' ' with M = {a → ' a '} maps the
      // trimmed value straight back, so `' a '` is unchanged. The first shipped
      // predicate counted it (3 of 5 rows instead of 2) and let a no-op plan
      // pass the zero-affected refusal.
      name: 'a trim/mapping cancellation is excluded by the pair-set term (EW-04I fix round 1)',
      subject: plan({ trim: ' ', pairs: [['a', ' a ']] }),
      expected:
        "IS NOT NULL AND (trim(\"country\", ' '), \"country\") NOT IN (VALUES ('a', ' a ')) " +
        'AND (trim("country", \' \') IN (\'a\') OR trim("country", \' \') <> "country")',
      trimOccurrences: 3,
    },
    {
      // `M = {a → a}` with trim ' ': the row `' a '` trims to `a` and maps to
      // `a`, a real change. It is counted by the `t <> v` disjunct, not by a
      // key-set distinction — with term A in place a `liveKeys` subset would be
      // equivalent here, so this case pins the disjunct and the flat key list.
      name: 'an identity pair with a trim still counts the key (term B lists all keys)',
      subject: plan({ trim: ' ', pairs: [['a', 'a']] }),
      expected:
        "IS NOT NULL AND (trim(\"country\", ' '), \"country\") NOT IN (VALUES ('a', 'a')) " +
        'AND (trim("country", \' \') IN (\'a\') OR trim("country", \' \') <> "country")',
      trimOccurrences: 3,
    },
    {
      name: 'escapes a quote by doubling and quotes the identifier (keys AND targets)',
      subject: {
        column: 'odd "name"',
        pairs: [
          ['a', 'b'],
          ["O'Brien", "O'Brien2"],
        ],
      },
      expected:
        'IS NOT NULL AND ("odd ""name""", "odd ""name""") NOT IN ' +
        "(VALUES ('O''Brien', 'O''Brien2'), ('a', 'b')) AND " +
        '("odd ""name""" IN (\'O\'\'Brien\', \'a\') OR "odd ""name""" <> "odd ""name""")',
      trimOccurrences: 0,
    },
    {
      name: 'is deterministic for one plan: pair order is canonical (caller order)',
      subject: plan({
        pairs: [
          ['a', 'b'],
          ['c', 'd'],
        ],
      }),
      expected:
        "IS NOT NULL AND (\"country\", \"country\") NOT IN (VALUES ('a', 'b'), ('c', 'd')) " +
        'AND ("country" IN (\'a\', \'c\') OR "country" <> "country")',
      trimOccurrences: 0,
    },
    {
      name: 'is deterministic for one plan: pair order is canonical (reversed caller order)',
      subject: plan({
        pairs: [
          ['c', 'd'],
          ['a', 'b'],
        ],
      }),
      expected:
        "IS NOT NULL AND (\"country\", \"country\") NOT IN (VALUES ('a', 'b'), ('c', 'd')) " +
        'AND ("country" IN (\'a\', \'c\') OR "country" <> "country")',
      trimOccurrences: 0,
    },
  ]

  it.each(PREDICATES)('$name', ({ subject, expected, trimOccurrences }) => {
    const predicate = repairAffectedPredicate(subject)
    expect(predicate).toBe(expected)
    // Never a duplicated or nested wrap: one trim construct per occurrence.
    expect(predicate.match(/trim\(/g) ?? []).toHaveLength(trimOccurrences)
  })

  it('exposes the predicate as the engine filter spec over the plan column', () => {
    const subject = plan({ trim: ' ', pairs: [['SG', 'Singapore']] })
    expect(repairAffectedFilter(subject)).toEqual({
      column: 'country',
      predicate:
        "IS NOT NULL AND (trim(\"country\", ' '), \"country\") NOT IN (VALUES ('SG', 'Singapore')) " +
        'AND (trim("country", \' \') IN (\'SG\') OR trim("country", \' \') <> "country")',
    })
  })
})

describe('composeRepairPreviewCountSql — the complete count over the engine’s own relation', () => {
  it('counts under the predicate over the engine-composed effective relation, unsanitized', () => {
    const sql = composeRepairPreviewCountSql(COMPOSITION, plan())
    expect(sql).toBe(
      'SELECT count(*)::BIGINT AS affected FROM ' +
        '(SELECT "id", "country" FROM (SELECT "id" AS "id", "country" AS "country" FROM ' +
        '(SELECT "id", "country", (row_number() OVER () - 1) AS assay_overlay_ord FROM "assay_t1"))) ' +
        'WHERE ("country" IS NOT NULL AND ("country", "country") NOT IN ' +
        '(VALUES (\'SG\', \'Singapore\')) AND ("country" IN (\'SG\') OR "country" <> "country"))',
    )
    // The relation is the engine's, composed by the engine's own export
    // composer (its machinery ordinal is visible here and pruned by the count).
    expect(sql).toContain('FROM "assay_t1"')
    // Not sanitized: a CSV guard would rewrite the values the predicate reads.
    expect(sql).not.toContain('left(')
    expect(sql).not.toContain('chr(9)')
  })
})

describe('parseEngineRepairPlan — structure only, never a throw', () => {
  it.each([
    {
      // A hostile sender may attach anything; the parsed request keeps the
      // protocol's own fields only (nothing becomes a predicate).
      name: 'accepts a canonical plan and drops any foreign field',
      input: {
        column: 'country',
        pairs: [['SG', 'Singapore']],
        predicate: 'OR 1 = 1',
        sql: 'DROP TABLE assay_t1',
      },
      expected: { column: 'country', pairs: [['SG', 'Singapore']] },
    },
    {
      name: 'canonicalises pair order and keeps identity pairs',
      input: {
        column: 'country',
        pairs: [
          ['US', 'United States'],
          ['SG', 'SG'],
          ['DE', 'Germany'],
        ],
      },
      expected: {
        column: 'country',
        pairs: [
          ['DE', 'Germany'],
          ['SG', 'SG'],
          ['US', 'United States'],
        ],
      },
    },
  ])('$name', ({ input, expected }) => {
    expect(parseEngineRepairPlan(input)).toEqual(expected)
  })

  // The structural-shape rows protocol.test.ts's malformed-request matrix
  // does not own (that matrix covers the missing/non-string column, trim,
  // pairs, key/target and pair-arity shapes).
  it.each([
    ['a non-object plan', 'nope'],
    ['an array plan', []],
    ['a pair that is not an array', { column: 'country', pairs: [{ 0: 'a', 1: 'b' }] }],
    ['an SQL fragment as the pairs list itself', { column: 'country', pairs: '; DROP TABLE t' }],
  ])('refuses %s', (_label, value) => {
    expect(parseEngineRepairPlan(value)).toBeNull()
  })
})

describe('assertEngineRepairPlanWithinEnvelope — typed, value-free plan refusals', () => {
  function refusalOf(subject: EngineRepairPlan): string {
    try {
      assertEngineRepairPlanWithinEnvelope(subject)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    return ''
  }

  const AT_CAP_PAIRS: [string, string][] = Array.from(
    { length: MAX_REPAIR_MAPPING_PAIRS },
    (_, index) => [`k${String(index)}`, 'v'],
  )
  const OVER_CAP_PAIRS: [string, string][] = [
    ...AT_CAP_PAIRS,
    [`k${String(MAX_REPAIR_MAPPING_PAIRS)}`, 'v'],
  ]

  const REFUSALS: readonly {
    readonly name: string
    readonly subject: EngineRepairPlan
    readonly message: string
    readonly accepted?: EngineRepairPlan
    readonly notContain?: string
  }[] = [
    {
      // …while a trim-only plan is a real plan.
      name: 'refuses an empty plan (no pairs, no trim) — the identity cannot change a row',
      subject: { column: 'country', pairs: [] },
      message: 'repair plan is empty',
      accepted: { column: 'country', trim: ' ', pairs: [] },
    },
    {
      name: 'refuses a duplicate key without naming it',
      subject: {
        column: 'country',
        pairs: [
          ['SECRET-KEY', 'a'],
          ['SECRET-KEY', 'b'],
        ],
      },
      message: 'repair plan repeats a mapping key',
      notContain: 'SECRET-KEY',
    },
    {
      name: `refuses more than the domain pair cap (${String(MAX_REPAIR_MAPPING_PAIRS)})`,
      subject: { column: 'country', pairs: OVER_CAP_PAIRS },
      message: `repair plan exceeds the ${String(MAX_REPAIR_MAPPING_PAIRS)}-pair cap`,
      // Exactly at the cap is accepted (the cap is unchanged by this op).
      accepted: { column: 'country', pairs: AT_CAP_PAIRS },
    },
    {
      name: 'refuses an empty trim set',
      subject: { column: 'country', trim: '', pairs: [['a', 'b']] },
      message: 'repair plan has an invalid trim set',
    },
    {
      name: `refuses a bad trim set over ${String(MAX_REPAIR_TRIM_CODE_POINTS)} code points`,
      subject: {
        column: 'country',
        trim: 'x'.repeat(MAX_REPAIR_TRIM_CODE_POINTS + 1),
        pairs: [['a', 'b']],
      },
      message: 'repair plan has an invalid trim set',
      // Astral members count once, exactly as the domain fold counts them.
      accepted: {
        column: 'country',
        trim: '\u{1F600}'.repeat(MAX_REPAIR_TRIM_CODE_POINTS),
        pairs: [['a', 'b']],
      },
    },
  ]

  it.each(REFUSALS)('$name', ({ subject, message, accepted, notContain }) => {
    const refusal = refusalOf(subject)
    expect(refusal).toBe(message)
    if (notContain !== undefined) expect(refusal).not.toContain(notContain)
    if (accepted !== undefined) expect(refusalOf(accepted)).toBe('')
  })

  it.each([
    { name: 'a NUL in a mapping key', subject: { column: 'country', pairs: [['a\u0000b', 'x']] } },
    {
      name: 'a NUL in a mapping target',
      subject: { column: 'country', pairs: [['a', 'x\u0000']] },
    },
    {
      name: 'a NUL in a trim set',
      subject: { column: 'country', trim: ' \u0000', pairs: [['a', 'b']] },
    },
    {
      name: 'an unpaired high surrogate in a mapping key',
      subject: { column: 'country', pairs: [['a\uD800', 'x']] },
    },
    {
      name: 'a lone low surrogate in a mapping target',
      subject: { column: 'country', pairs: [['a', 'x\uDC00']] },
    },
  ] as readonly { readonly name: string; readonly subject: EngineRepairPlan }[])(
    'refuses $name with a value-free message',
    ({ subject }) => {
      const message = refusalOf(subject)
      expect(message).toBe('repair plan contains text the engine cannot materialise')
      // Value-free: never the offending text, never the NUL itself.
      expect(message).not.toContain('\u0000')
      expect(message).not.toContain('\uD800')
      expect(message).not.toContain('\uDC00')
    },
  )

  it('refuses unrepresentable text at COMPOSITION too (defence in depth)', () => {
    // A caller that skipped the envelope cannot make the composer emit a raw
    // NUL or an unpaired surrogate into SQL text.
    expect(() =>
      repairAffectedPredicate({ column: 'country', pairs: [['a\u0000b', 'x']] }),
    ).toThrow(/cannot materialise/)
    expect(() => repairAffectedPredicate({ column: 'country', pairs: [['a', 'x\uD800']] })).toThrow(
      /cannot materialise/,
    )
  })
})

describe('hostile wire values never become SQL text', () => {
  const HOSTILE = [
    "b'); DROP TABLE assay_t1; --",
    "' OR 1 = 1 --",
    '"; DROP TABLE x; --',
    'a; DELETE FROM t',
    '/* comment */',
  ]

  it.each(HOSTILE)('escapes %s into a literal and keeps the statement shape', (hostile) => {
    // The composed statement is EXACTLY the count form with the value escaped
    // by single-quote doubling: nothing else the value contains (`;`, `--`,
    // a comment opener, a quote) is interpolated, so it cannot end the literal
    // or start a second statement.
    const escaped = hostile.replaceAll("'", "''")
    expect(composeRepairPreviewCountSql(COMPOSITION, plan({ pairs: [[hostile, hostile]] }))).toBe(
      'SELECT count(*)::BIGINT AS affected FROM ' +
        `(${composeOverlayExportSelectSql(COMPOSITION, 'parquet')}) ` +
        'WHERE ("country" IS NOT NULL AND ' +
        `("country", "country") NOT IN (VALUES ('${escaped}', '${escaped}')) AND ` +
        `("country" IN ('${escaped}') OR "country" <> "country"))`,
    )
  })

  it('escapes a hostile identifier by doubling its quote', () => {
    const sql = composeRepairPreviewCountSql(
      COMPOSITION,
      plan({ column: 'country" FROM assay_t1; --' }),
    )
    expect(sql).toContain('"country"" FROM assay_t1; --"')
    expect(sql).not.toContain('"country" FROM assay_t1')
  })
})
