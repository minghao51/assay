// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { OverlayBase } from '@assay/domain'
import {
  appendOp,
  baseRowId,
  emptyHistory,
  initialState,
  insertRowId,
  stateAtCursor,
} from '@assay/domain'
import type { RepairPlan } from './plan'
import {
  planPairs,
  repairAffectedEnginePlan,
  repairAffectedFilter,
  repairAffectedPredicate,
  repairScannedRows,
  repairedValue,
  REPAIR_ENVELOPE,
} from './preview-sql'
import type { EngineRepairPlan } from '@assay/engine-duckdb'

/**
 * EW-04I — the preview's wire plan, predicate and example text, pinned
 * byte-exactly.
 *
 * The predicate is the *engine's* since B1/ENG-2 (`@assay/engine-duckdb`'s
 * `repairAffectedPredicate`, consumed here for the `overlay-range` examples
 * filter); the pins below keep asserting its exact text from the web side, so
 * a change in the shared builder is visible here as well as in the engine's
 * own suite. Its equivalence with the *applied* effect (for every plan shape
 * the fold accepts, including the trim/mapping cancellation) is pinned against
 * the real engine in the engine package
 * (`repair-preview-query.engine.test.ts`) and end to end by
 * `tests/e2e/repair-journey.spec.ts`; these are the composition's own
 * invariants.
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

const SNAPSHOT = {
  viewName: 'assay_t1',
  base: BASE,
  state: initialState(BASE),
}

function plan(overrides: Partial<RepairPlan> = {}): RepairPlan {
  return {
    column: 'country',
    mapping: new Map([['SG', 'Singapore']]),
    ...overrides,
  }
}

describe('planPairs — the pair set, in a deterministic order', () => {
  it('keeps identity pairs and sorts by key', () => {
    // Identity pairs are PART of the rule (term A cancels them, term B counts
    // the key), so nothing is filtered out here.
    expect(
      planPairs(
        plan({
          mapping: new Map([
            ['US', 'United States'],
            ['SG', 'SG'],
            ['DE', 'Germany'],
          ]),
        }),
      ),
    ).toEqual([
      ['DE', 'Germany'],
      ['SG', 'SG'],
      ['US', 'United States'],
    ])
  })
})

describe('repairAffectedEnginePlan — the one conversion to the engine’s wire plan', () => {
  it('flattens the map to sorted pairs and carries an absent trim as absent', () => {
    const wire = repairAffectedEnginePlan(
      plan({
        mapping: new Map([
          ['US', 'United States'],
          ['SG', 'Singapore'],
        ]),
      }),
    )
    const expected: EngineRepairPlan = {
      column: 'country',
      pairs: [
        ['SG', 'Singapore'],
        ['US', 'United States'],
      ],
    }
    expect(wire).toEqual(expected)
    // The trim is carried verbatim when the plan declares one.
    expect(repairAffectedEnginePlan(plan({ trim: ' \t' }))).toEqual({
      column: 'country',
      trim: ' \t',
      pairs: [['SG', 'Singapore']],
    })
  })
})

describe('repairAffectedPredicate — the exact affected rule as one filter clause', () => {
  const rows: readonly {
    readonly name: string
    readonly subject: RepairPlan
    readonly expected: string
    readonly trimOccurrences?: number
  }[] = [
    {
      name: 'without a trim: the pair set cancels an identity pair, the key list keeps the rest',
      subject: plan(),
      expected:
        'IS NOT NULL AND ("country", "country") NOT IN (VALUES (\'SG\', \'Singapore\')) ' +
        'AND ("country" IN (\'SG\') OR "country" <> "country")',
    },
    {
      name: 'with a trim: one trim() operand, the trim diff AND the mapping both feed the pair set',
      subject: plan({ trim: ' \t', mapping: new Map([['SG', 'Singapore']]) }),
      expected:
        'IS NOT NULL AND ' +
        "(trim(\"country\", ' \t'), \"country\") NOT IN (VALUES ('SG', 'Singapore')) AND " +
        '(trim("country", \' \t\') IN (\'SG\') OR trim("country", \' \t\') <> "country")',
      // Three occurrences of the SAME construct — never a duplicated or nested wrap.
      trimOccurrences: 3,
    },
    {
      name: 'a trim-only plan changes rows only through the trim term',
      subject: plan({ trim: ' ', mapping: new Map() }),
      expected: 'IS NOT NULL AND trim("country", \' \') <> "country"',
    },
    {
      // `M = {SG → SG}`: term A matches `(SG, SG)`, so the row is NOT affected —
      // the fold accepts this plan and it must preview as zero-affected (U1).
      name: 'an identity pair is a real cancellation: no trim, nothing changes',
      subject: plan({ mapping: new Map([['SG', 'SG']]) }),
      expected:
        'IS NOT NULL AND ("country", "country") NOT IN (VALUES (\'SG\', \'SG\')) ' +
        'AND ("country" IN (\'SG\') OR "country" <> "country")',
    },
    {
      // Reviewer's real-engine case: trim ' ' with M = {a → ' a '} maps the
      // trimmed value straight back, so `' a '` is unchanged. The first shipped
      // predicate counted it (3 of 5 rows instead of 2) and let a no-op plan pass
      // the zero-affected refusal.
      name: 'a trim/mapping cancellation is excluded by the pair-set term (fix round 1)',
      subject: plan({ trim: ' ', mapping: new Map([['a', ' a ']]) }),
      expected:
        "IS NOT NULL AND (trim(\"country\", ' '), \"country\") NOT IN (VALUES ('a', ' a ')) " +
        'AND (trim("country", \' \') IN (\'a\') OR trim("country", \' \') <> "country")',
    },
    {
      // `M = {a → a}` with trim ' ': the row `' a '` trims to `a` and maps to
      // `a`, a real change. It is counted by the `t <> v` disjunct, not by a
      // key-set distinction — with term A in place a `liveKeys` subset would be
      // equivalent here, so this case pins the disjunct and the flat key list.
      name: 'an identity pair with a trim still counts the key (term B lists all keys)',
      subject: plan({ trim: ' ', mapping: new Map([['a', 'a']]) }),
      expected:
        "IS NOT NULL AND (trim(\"country\", ' '), \"country\") NOT IN (VALUES ('a', 'a')) " +
        'AND (trim("country", \' \') IN (\'a\') OR trim("country", \' \') <> "country")',
    },
    {
      name: 'escapes a quote by doubling and quotes the identifier (keys AND targets)',
      subject: plan({
        column: 'odd "name"',
        mapping: new Map([
          ["O'Brien", "O'Brien2"],
          ['a', 'b'],
        ]),
      }),
      expected:
        'IS NOT NULL AND ("odd ""name""", "odd ""name""") NOT IN ' +
        "(VALUES ('O''Brien', 'O''Brien2'), ('a', 'b')) AND " +
        '("odd ""name""" IN (\'O\'\'Brien\', \'a\') OR "odd ""name""" <> "odd ""name""")',
    },
  ]

  it.each(rows)('$name', (row) => {
    const predicate = repairAffectedPredicate(row.subject)
    expect(predicate, row.name).toBe(row.expected)
    if (row.trimOccurrences !== undefined) {
      expect(predicate.match(/trim\(/g), row.name).toHaveLength(row.trimOccurrences)
    }
  })

  it('is the same string the filter spec carries (one source, two uses)', () => {
    const subject = plan({ trim: ' ' })
    expect(repairAffectedFilter(subject)).toEqual({
      column: 'country',
      predicate: repairAffectedPredicate(subject),
    })
  })
})

describe('REPAIR_ENVELOPE — the stated preview envelope', () => {
  // The envelope is unchanged by B1/ENG-2 (the count moved engine-side; no cap
  // moved with it), and the surface still states it against the plan cost.
  it('is the published export cell-work envelope', () => {
    expect(REPAIR_ENVELOPE).toBe(1_000_000_000)
  })
})

describe('scanned rows — the pure fold, no engine call', () => {
  it('is base rows minus tombstones plus live inserts', () => {
    expect(repairScannedRows(BASE, SNAPSHOT.state)).toBe(5)

    // A tombstoned base row subtracts and a live insert adds: the count is the
    // effective relation, not the base row count.
    let history = appendOp(BASE, emptyHistory(), {
      kind: 'row-delete',
      rowId: baseRowId(BASE.baseAnchor, 0),
    }).history
    history = appendOp(BASE, history, {
      kind: 'row-delete',
      rowId: baseRowId(BASE.baseAnchor, 1),
    }).history
    history = appendOp(BASE, history, {
      kind: 'row-insert',
      rowId: insertRowId(BASE.overlayAnchor, 0),
      position: { kind: 'end' },
      values: new Map(),
    }).history
    const state = stateAtCursor(BASE, history)
    // 5 base rows − 2 tombstones + 1 live insert = 4.
    expect(repairScannedRows(BASE, state)).toBe(4)
  })
})

describe('repairedValue — the domain’s own trim∘map, never String.prototype.trim()', () => {
  const rows: readonly {
    readonly name: string
    readonly subject: RepairPlan
    readonly value: string
    readonly expected: string
  }[] = [
    {
      name: 'trims with the plan’s set only, then maps exactly',
      subject: plan({ trim: ' ' }),
      value: '  SG  ',
      expected: 'Singapore',
    },
    {
      // A non-matching value's passthrough is its TRIMMED value (EW-04D §1).
      name: 'passes a non-matching trimmed value back as its trimmed form',
      subject: plan({ trim: ' ' }),
      value: '  us  ',
      expected: 'us',
    },
    {
      // NBSP is not in the plan's set, so it survives — the difference from
      // String.prototype.trim(), which would strip it.
      name: 'keeps NBSP because it is not in the plan’s set',
      subject: plan({ trim: ' ' }),
      value: '\u00a0SG\u00a0',
      expected: '\u00a0SG\u00a0',
    },
    {
      name: 'without a trim the mapping matches the raw value exactly',
      subject: plan(),
      value: 'SG',
      expected: 'Singapore',
    },
    {
      name: 'without a trim a leading-space value does not match the key',
      subject: plan(),
      value: ' SG',
      expected: ' SG',
    },
    {
      name: 'without a trim the empty string passes through',
      subject: plan(),
      value: '',
      expected: '',
    },
    {
      // The cancellation plan (fix-round-1 case): trim ' ' with M = {a → ' a '}.
      name: 'the cancellation plan repairs ` a ` back to itself',
      subject: plan({ trim: ' ', mapping: new Map([['a', ' a ']]) }),
      value: ' a ',
      expected: ' a ',
    },
    {
      name: 'the cancellation plan maps a bare `a` to the spaced replacement',
      subject: plan({ trim: ' ', mapping: new Map([['a', ' a ']]) }),
      value: 'a',
      expected: ' a ',
    },
    {
      name: 'the cancellation plan trims an unmatched spaced value',
      subject: plan({ trim: ' ', mapping: new Map([['a', ' a ']]) }),
      value: ' x ',
      expected: 'x',
    },
  ]

  it.each(rows)('$name', (row) => {
    expect(repairedValue(row.value, row.subject), row.name).toBe(row.expected)
  })
})
