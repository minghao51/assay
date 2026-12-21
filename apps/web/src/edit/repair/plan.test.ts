// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { EditOp, TransformationHistory } from '@assay/domain'
import { DEFAULT_REPAIR_TRIM_CODE_POINTS, baseRowId } from '@assay/domain'
import {
  EMPTY_REPAIR_DRAFT,
  MAX_REPAIR_PREVIEW_EXAMPLES,
  parseMappingLine,
  parseRepairPlan,
  draftTrimSet,
  repairPlanFingerprint,
  repairPlanIsActive,
  repairOpFingerprint,
  repairPlanOp,
} from './plan'
import type { RepairPlan, RepairPlanDraft } from './plan'

/**
 * EW-04I plan capture. The literals below are asserted independently of
 * `copy.ts` (never imported) so a sentence change has to be a deliberate
 * two-file change, and the separator is pinned as the five characters the
 * helper copy tells the user to type.
 */

const PLAN: RepairPlan = {
  column: 'country',
  trim: DEFAULT_REPAIR_TRIM_CODE_POINTS,
  mapping: new Map([['SG', 'Singapore']]),
}

describe('parseMappingLine — the one-pair-per-line grammar', () => {
  const rows: readonly {
    readonly name: string
    readonly line: string
    readonly expected: readonly [string, string] | null
  }[] = [
    {
      name: 'splits at the first " => " and never trims either side',
      line: 'SG => Singapore',
      expected: ['SG', 'Singapore'],
    },
    {
      // Spaces are part of the value: the plan captures exact whole values.
      name: 'keeps surrounding spaces as part of the value',
      line: ' SG  =>  Singapore ',
      expected: [' SG ', ' Singapore '],
    },
    {
      // Only the FIRST separator splits, so a replacement may contain one.
      name: 'splits only at the first separator so a replacement may contain one',
      line: 'a => b => c',
      expected: ['a', 'b => c'],
    },
    { name: 'expresses the empty string on the left side', line: ' => x', expected: ['', 'x'] },
    { name: 'expresses the empty string on the right side', line: 'x => ', expected: ['x', ''] },
    { name: 'refuses a line without the separator', line: 'SG', expected: null },
    { name: 'refuses an arrow without spaces', line: 'SG -> Singapore', expected: null },
    {
      name: 'refuses the separator without surrounding spaces',
      line: 'SG=>Singapore',
      expected: null,
    },
  ]

  it.each(rows)('$name', (row) => {
    expect(parseMappingLine(row.line), row.name).toEqual(row.expected)
  })
})

describe('parseRepairPlan — the draft becomes the op payload', () => {
  it('parses one pair per line, skipping blank lines', () => {
    const parsed = parseRepairPlan({
      ...EMPTY_REPAIR_DRAFT,
      column: 'country',
      mappingText: 'SG => Singapore\n\nUS => United States\n',
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.plan.column).toBe('country')
    expect([...parsed.plan.mapping]).toEqual([
      ['SG', 'Singapore'],
      ['US', 'United States'],
    ])
    expect(parsed.plan.trim).toBeUndefined()
  })

  it('carries the domain default trim set verbatim (never String.prototype.trim())', () => {
    const parsed = parseRepairPlan({
      ...EMPTY_REPAIR_DRAFT,
      column: 'country',
      trimMode: 'default',
      mappingText: 'SG => Singapore',
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    // The exact four code points D1 recommends, in the domain's order.
    expect(parsed.plan.trim).toBe('\u0020\u0009\u000A\u000D')
    expect([...(parsed.plan.trim ?? '')]).toHaveLength(4)
    // String.prototype.trim() would also strip NBSP and keep nothing of the
    // default set's intent; the captured set is a value, not a mode.
    expect(draftTrimSet({ ...EMPTY_REPAIR_DRAFT, trimMode: 'default' })).toBe(
      DEFAULT_REPAIR_TRIM_CODE_POINTS,
    )
  })

  it('passes a custom set through untouched so the domain owns the cap', () => {
    const parsed = parseRepairPlan({
      ...EMPTY_REPAIR_DRAFT,
      column: 'country',
      trimMode: 'custom',
      customTrim: ' \u00a0',
      mappingText: 'SG => Singapore',
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    // An intentionally NBSP-including set: the surface never "corrects" it.
    expect(parsed.plan.trim).toBe(' \u00a0')
  })

  const refusalRows: readonly {
    readonly name: string
    readonly draft: RepairPlanDraft
    readonly code: 'column-missing' | 'mapping-line' | 'mapping-duplicate-key'
    readonly message: string
  }[] = [
    {
      name: 'refuses a missing column',
      draft: { ...EMPTY_REPAIR_DRAFT, mappingText: 'SG => Singapore' },
      code: 'column-missing',
      message: 'Choose the column to repair.',
    },
    {
      name: 'refuses a malformed line',
      draft: { ...EMPTY_REPAIR_DRAFT, column: 'country', mappingText: 'SG => Singapore\nnonsense' },
      code: 'mapping-line',
      message: 'Each line must read value => replacement. A line without => is refused.',
    },
    {
      name: 'refuses a repeated left-hand value',
      draft: {
        ...EMPTY_REPAIR_DRAFT,
        column: 'country',
        mappingText: 'SG => Singapore\nSG => Singapura',
      },
      code: 'mapping-duplicate-key',
      message: 'Two lines use the same left-hand value. Each value may appear in the mapping once.',
    },
  ]

  it.each(refusalRows)('$name', (row) => {
    const parsed = parseRepairPlan(row.draft)
    expect(parsed.ok, row.name).toBe(false)
    if (parsed.ok) return
    expect(parsed.refusal.code, row.name).toBe(row.code)
    expect(parsed.refusal.message, row.name).toBe(row.message)
  })

  it('does not refuse an empty pair list — that is the domain identity rule', () => {
    const parsed = parseRepairPlan({ ...EMPTY_REPAIR_DRAFT, column: 'country' })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.plan.mapping.size).toBe(0)
    expect(parsed.plan.trim).toBeUndefined()
  })
})

describe('repairPlanOp / fingerprint / already-active', () => {
  it('builds the domain op with the plan fields only', () => {
    const op = repairPlanOp(PLAN)
    expect(op).toEqual({
      kind: 'column-repair',
      column: 'country',
      trim: '\u0020\u0009\u000A\u000D',
      mapping: PLAN.mapping,
    })
  })

  it('fingerprints the plan by function, not by line order', () => {
    const a: RepairPlan = {
      column: 'country',
      mapping: new Map([
        ['SG', 'Singapore'],
        ['US', 'United'],
      ]),
    }
    const b: RepairPlan = {
      column: 'country',
      mapping: new Map([
        ['US', 'United'],
        ['SG', 'Singapore'],
      ]),
    }
    expect(repairPlanFingerprint(a)).toBe(repairPlanFingerprint(b))
    // Different column, different trim, different target: all distinct.
    expect(repairPlanFingerprint(a)).not.toBe(repairPlanFingerprint({ ...a, column: 'nation' }))
    expect(repairPlanFingerprint(a)).not.toBe(repairPlanFingerprint({ ...a, trim: ' ' }))
    expect(repairPlanFingerprint(a)).not.toBe(
      repairPlanFingerprint({ ...a, mapping: new Map([['SG', 'Singapura']]) }),
    )
  })

  it('identifies a logged repair op and ignores every other kind', () => {
    const op = repairPlanOp(PLAN)
    expect(repairOpFingerprint(op)).toBe(repairPlanFingerprint(PLAN))
    const other: EditOp = { kind: 'row-delete', rowId: baseRowId('fv-1-2', 0) }
    expect(repairOpFingerprint(other)).toBeNull()
  })

  it('counts only the ACTIVE prefix as already applied', () => {
    const op = repairPlanOp(PLAN)
    const fingerprint = repairPlanFingerprint(PLAN)
    const entry = {
      op,
      outcome: { status: 'applied', notes: ['undo-by-refold'] } as const,
      inverse: [],
    }
    const history: TransformationHistory = { entries: [entry], cursor: 1 }
    expect(repairPlanIsActive(history, fingerprint)).toBe(true)
    // Undone (the entry sits in the redo tail): the plan can be applied again.
    expect(repairPlanIsActive({ ...history, cursor: 0 }, fingerprint)).toBe(false)
    // An unrelated repair on the same column is a different plan.
    expect(repairPlanIsActive(history, repairPlanFingerprint({ ...PLAN, column: 'nation' }))).toBe(
      false,
    )
  })

  it('states the 10-example cap the preview applies', () => {
    expect(MAX_REPAIR_PREVIEW_EXAMPLES).toBe(10)
  })
})
