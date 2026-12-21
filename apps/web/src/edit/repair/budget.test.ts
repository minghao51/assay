// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { MAX_REPAIR_EXPORT_CELL_WORK, OverlayRepairExportBudgetError } from '@assay/engine-duckdb'
import {
  REPAIR_EXPORT_CELL_WORK_ENVELOPE,
  projectedRepairCellWork,
  repairBudgetRefusalFor,
} from './budget'

/**
 * EW-04I — the published export envelope, refused **pre-apply** (post-R1
 * acceptance D4 option (a)).
 *
 * The projection is the engine's own quantity (`rows × pairs`, summed over the
 * whole repair prefix), and the sentence it produces is pinned against the
 * engine's published refusal so the two cannot drift: the same envelope number,
 * the same "undo repairs or export the edits to a new file" remedy, and no
 * interrupt claim anywhere.
 */

describe('repairBudgetRefusalFor — the pre-apply refusal', () => {
  const rows: readonly {
    readonly name: string
    readonly baseRows: number
    readonly prefixPairs: number
    readonly planPairs: number
    readonly work: number
    readonly refused: boolean
  }[] = [
    {
      name: 'multiplies and is silent at or under the envelope',
      baseRows: 5,
      prefixPairs: 0,
      planPairs: 2,
      work: 10,
      refused: false,
    },
    {
      name: 'is silent for a small plan',
      baseRows: 1000,
      prefixPairs: 0,
      planPairs: 1,
      work: 1000,
      refused: false,
    },
    {
      // Exactly at the envelope is allowed: the engine refuses only ABOVE it.
      name: 'allows exactly the envelope corner',
      baseRows: 2_000_000,
      prefixPairs: 0,
      planPairs: 500,
      work: 1_000_000_000,
      refused: false,
    },
    {
      name: 'refuses one row above the envelope',
      baseRows: 2_000_001,
      prefixPairs: 0,
      planPairs: 500,
      work: 1_000_000_500,
      refused: true,
    },
    {
      // 2M rows: 400 existing pairs + 400 new pairs = 1.6e9, over the envelope —
      // a projection that counted only the new plan (8e8) would have passed.
      name: 'refuses above it, counting the whole prefix and not only the new plan',
      baseRows: 2_000_000,
      prefixPairs: 400,
      planPairs: 400,
      work: 1_600_000_000,
      refused: true,
    },
    {
      name: 'is silent when the whole prefix and the plan fit',
      baseRows: 2_000_000,
      prefixPairs: 200,
      planPairs: 300,
      work: 1_000_000_000,
      refused: false,
    },
  ]

  it.each(rows)('$name', (row) => {
    const totalPairs = row.prefixPairs + row.planPairs
    expect(projectedRepairCellWork(row.baseRows, totalPairs), row.name).toBe(row.work)
    const refusal = repairBudgetRefusalFor(row.baseRows, row.prefixPairs, row.planPairs)
    if (row.refused) {
      expect(refusal, row.name).not.toBeNull()
    } else {
      expect(refusal, row.name).toBeNull()
    }
  })
})

describe('repairBudgetRefusalFor — the sentence and the engine agreement', () => {
  it('states the projection, the envelope and the remedy — and agrees with the engine refusal', () => {
    expect(REPAIR_EXPORT_CELL_WORK_ENVELOPE).toBe(MAX_REPAIR_EXPORT_CELL_WORK)
    expect(MAX_REPAIR_EXPORT_CELL_WORK).toBe(1_000_000_000)

    const message = repairBudgetRefusalFor(2_000_000, 400, 400)
    expect(message).toBe(
      'This plan would cost 2000000 rows × 800 mapping pairs = 1,600,000,000 cell rewrites, ' +
        'over the published envelope of 1,000,000,000. Nothing was previewed or applied: export ' +
        'the edits to a new file and re-open it before repairing further.',
    )
    // No interrupt vocabulary anywhere (there is no cancel op).
    for (const word of ['interrupt', 'abort', 'cancel', 'stopped']) {
      expect(message?.toLowerCase()).not.toContain(word)
    }
    // The numbers are configuration, never dataset content.
    expect(message).not.toMatch(/Singapore|Connah/)

    const vendorMessage = repairBudgetRefusalFor(2_000_000, 0, 800) ?? ''
    const engine = new OverlayRepairExportBudgetError().message
    // Same envelope number, rendered the same way.
    expect(engine).toContain('1,000,000,000')
    expect(vendorMessage).toContain('1,000,000,000')
    // Same remedy clause, so a user is never told two different things.
    expect(engine).toContain('export the edits to a new file and re-open it')
    expect(vendorMessage).toContain('export the edits to a new file and re-open it')
    // …and the same "not an interrupt" posture: the engine calls it a budget.
    expect(engine).toContain('exceeds the published budget')
    expect(vendorMessage).toContain('over the published envelope')
  })
})
