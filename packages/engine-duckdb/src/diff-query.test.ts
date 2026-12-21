// SPDX-License-Identifier: AGPL-3.0-or-later

import { Field, List, Table, Utf8, tableFromArrays, vectorFromArray } from 'apache-arrow'
import { describe, expect, it } from 'vitest'
import {
  buildDiffAspectSamples,
  comparisonRowKey,
  composeDiffAspectQuery,
  composeDiffComparisonViewSql,
  diffEffectiveSampleLimit,
  readDiffAspectRows,
  readDiffTotalsRows,
  rowDiffCountExcess,
} from './diff-query'
import { ROW_DIFF_SAMPLE_HARD_MAX } from './diff-plan-wire'
import type { EngineRowDiffAspect } from './diff-plan-wire'

describe('diff-query composition (m6-2)', () => {
  it('clamps the effective sample limit to the engine hard max (never refuses)', () => {
    expect(diffEffectiveSampleLimit(1)).toBe(1)
    expect(diffEffectiveSampleLimit(50)).toBe(50)
    expect(diffEffectiveSampleLimit(ROW_DIFF_SAMPLE_HARD_MAX)).toBe(ROW_DIFF_SAMPLE_HARD_MAX)
    expect(diffEffectiveSampleLimit(ROW_DIFF_SAMPLE_HARD_MAX + 1)).toBe(ROW_DIFF_SAMPLE_HARD_MAX)
  })

  it('wraps the exact aspect SQL in one outer LIMIT (inner SQL byte-identical)', () => {
    const inner = 'SELECT 1 AS "assay_count"'
    expect(composeDiffAspectQuery(inner, 7)).toBe(`SELECT * FROM (${inner}) LIMIT 7`)
    expect(composeDiffAspectQuery(inner, 7)).toContain(inner)
  })

  it('binds side B as a thin pass-through over the staged view', () => {
    expect(composeDiffComparisonViewSql('ds_b', 'assay_diff_d1')).toBe(
      'CREATE VIEW "ds_b" AS SELECT * FROM "assay_diff_d1"',
    )
  })

  it('renders B-side report keys as b:<ordinal>', () => {
    expect(comparisonRowKey(0)).toBe('b:0')
    expect(comparisonRowKey(42)).toBe('b:42')
  })
})

describe('rowDiffCountExcess (m6-2 result-sanity bounds)', () => {
  // The changed bound is rowCountA × rowCountB: the keys need not be unique,
  // so the old `min(rowCountA, rowCountB)` bound was wrong. The product is
  // compared without overflowing the safe-integer range.
  const side = 2 ** 27
  const big = 2 ** 26
  const product = big * big // 2^52, safely representable
  it.each([
    ['added within the side-B bound', 'added', 3, 5, 3, null],
    ['added past the side-B bound', 'added', 4, 5, 3, /added/],
    ['removed within the side-A bound', 'removed', 5, 5, 9, null],
    ['removed past the side-A bound', 'removed', 6, 5, 9, /removed/],
    ['changed 9 above min(rowCountA, rowCountB) is legal', 'changed', 9, 5, 3, null],
    ['changed at the product bound', 'changed', 15, 5, 3, null],
    ['changed one past the product bound', 'changed', 16, 5, 3, /changed/],
    ['changed 0 with an empty side A', 'changed', 0, 0, 5, null],
    ['changed 1 with an empty side A', 'changed', 1, 0, 5, /changed/],
    ['changed 1 with an empty side B', 'changed', 1, 5, 0, /changed/],
    // 2^27 × 2^27 = 2^54 > MAX_SAFE_INTEGER: every safe count is inside it.
    [
      'changed accepts MAX_SAFE_INTEGER against a 2^54 product',
      'changed',
      Number.MAX_SAFE_INTEGER,
      side,
      side,
      null,
    ],
    // A product that lands exactly on the safe boundary still bounds a count
    // one past it.
    ['changed at the exact 2^52 product bound', 'changed', product, big, big, null],
    ['changed one past the exact 2^52 product bound', 'changed', product + 1, big, big, /changed/],
    // Two NULL-key rows per side group into a 2×2 pair set: changed 4 > min(2,2).
    ['changed 4 accepted for a 2×2 NULL-key group', 'changed', 4, 2, 2, null],
  ] as ReadonlyArray<
    readonly [string, EngineRowDiffAspect, number, number, number, RegExp | null]
  >)('rowDiffCountExcess — %s', (_label, aspect, count, rowCountA, rowCountB, excess) => {
    const result = rowDiffCountExcess(aspect, count, rowCountA, rowCountB)
    if (excess === null) expect(result).toBeNull()
    else expect(result).toMatch(excess)
  })
})

describe('readDiffAspectRows / readDiffTotalsRows (m6-2 readers)', () => {
  it('reads an empty aspect as count 0 with no samples (the plan convention)', () => {
    expect(readDiffAspectRows(tableFromArrays({}), 'added')).toEqual({ count: 0, rows: [] })
  })

  const qualifiedTable = new Table({
    assay_side: vectorFromArray(['A', 'A']),
    assay_row_ordinal: vectorFromArray([1n, 4n]),
    assay_changed: vectorFromArray(
      [['val'], ['val', 'score']],
      new List(new Field('item', new Utf8())),
    ),
    sample_index: vectorFromArray([0n, 1n]),
    assay_count: vectorFromArray([2n, 2n]),
  })
  // The plan emits its sample set in engine-join order; the reader presents
  // it ascending by ordinal. Equal ordinals are legal (non-unique keys and
  // grouped NULL keys) and keep the plan's own relative order.
  const unsortedTable = new Table({
    assay_side: vectorFromArray(['A', 'A', 'A', 'A']),
    assay_row_ordinal: vectorFromArray([1n, 0n, 1n, 0n]),
    assay_changed: vectorFromArray(
      [['a'], ['b'], ['c'], ['d']],
      new List(new Field('item', new Utf8())),
    ),
    sample_index: vectorFromArray([0n, 1n, 2n, 3n]),
    assay_count: vectorFromArray([4n, 4n, 4n, 4n]),
  })
  it.each([
    [
      'side-qualified ordinals and changed-column lists',
      qualifiedTable,
      {
        count: 2,
        rows: [
          { side: 'A', ordinal: 1, changedColumns: ['val'] },
          { side: 'A', ordinal: 4, changedColumns: ['val', 'score'] },
        ],
      },
    ],
    [
      'unsorted ordinals normalized to ascending order, stable on ties',
      unsortedTable,
      {
        count: 4,
        rows: [
          { side: 'A', ordinal: 0, changedColumns: ['b'] },
          { side: 'A', ordinal: 0, changedColumns: ['d'] },
          { side: 'A', ordinal: 1, changedColumns: ['a'] },
          { side: 'A', ordinal: 1, changedColumns: ['c'] },
        ],
      },
    ],
  ] as ReadonlyArray<readonly [string, Table, unknown]>)(
    'reads a changed aspect (%s)',
    (_label, table, expected) => {
      expect(readDiffAspectRows(table, 'changed')).toEqual(expected)
    },
  )

  it('fails loudly on an inconsistent count or a mismatched side', () => {
    const inconsistent = tableFromArrays({
      assay_side: ['B', 'B'],
      assay_row_ordinal: BigInt64Array.from([0n, 1n]),
      sample_index: BigInt64Array.from([0n, 1n]),
      assay_count: BigInt64Array.from([2n, 3n]),
    })
    expect(() => readDiffAspectRows(inconsistent, 'added')).toThrow(/inconsistent/)
    const wrongSide = tableFromArrays({
      assay_side: ['A'],
      assay_row_ordinal: BigInt64Array.from([0n]),
      sample_index: BigInt64Array.from([0n]),
      assay_count: BigInt64Array.from([1n]),
    })
    expect(() => readDiffAspectRows(wrongSide, 'added')).toThrow(/unexpected side/)
  })

  it('reads the three totals arms and rejects duplicates/unknown aspects', () => {
    const totals = tableFromArrays({
      assay_aspect: ['added', 'removed', 'changed'],
      assay_count: BigInt64Array.from([1n, 2n, 3n]),
    })
    expect([...readDiffTotalsRows(totals)]).toEqual([
      ['added', 1],
      ['removed', 2],
      ['changed', 3],
    ])
    const duplicate = tableFromArrays({
      assay_aspect: ['added', 'added', 'changed'],
      assay_count: BigInt64Array.from([1n, 2n, 3n]),
    })
    expect(() => readDiffTotalsRows(duplicate)).toThrow(/more than once/)
    const unknown = tableFromArrays({
      assay_aspect: ['added', 'removed', 'nope'],
      assay_count: BigInt64Array.from([1n, 2n, 3n]),
    })
    expect(() => readDiffTotalsRows(unknown)).toThrow(/unknown aspect/)
  })
})

describe('buildDiffAspectSamples (m6-2 side-qualified keys)', () => {
  it('resolves A-side ordinals to logical row keys and B-side to b:<ordinal>', () => {
    const aKeys = new Map([
      [1, 'base:anchor#1'],
      [4, 'ins:anchor#0'],
    ])
    expect(
      buildDiffAspectSamples(
        [
          { side: 'A', ordinal: 1, changedColumns: null },
          { side: 'A', ordinal: 4, changedColumns: null },
        ],
        'removed',
        aKeys,
      ),
    ).toEqual([
      { side: 'A', rowKey: 'base:anchor#1' },
      { side: 'A', rowKey: 'ins:anchor#0' },
    ])
    expect(
      buildDiffAspectSamples([{ side: 'B', ordinal: 7, changedColumns: null }], 'added', aKeys),
    ).toEqual([{ side: 'B', rowKey: 'b:7' }])
  })

  it('surfaces duplicate A-side ordinals honestly (non-unique / grouped NULL keys)', () => {
    // A 2×2 NULL-key group yields the ordinals 0,0,1,1: each pair names its
    // A row, so two samples share a logical row key but carry their own
    // changed-column lists — a pair set, not a set of distinct A rows.
    const aKeys = new Map([
      [0, 'base:anchor#0'],
      [1, 'base:anchor#1'],
    ])
    expect(
      buildDiffAspectSamples(
        [
          { side: 'A', ordinal: 0, changedColumns: ['val'] },
          { side: 'A', ordinal: 0, changedColumns: ['score'] },
          { side: 'A', ordinal: 1, changedColumns: ['val'] },
          { side: 'A', ordinal: 1, changedColumns: ['score'] },
        ],
        'changed',
        aKeys,
      ),
    ).toEqual([
      { side: 'A', rowKey: 'base:anchor#0', changedColumns: ['val'] },
      { side: 'A', rowKey: 'base:anchor#0', changedColumns: ['score'] },
      { side: 'A', rowKey: 'base:anchor#1', changedColumns: ['val'] },
      { side: 'A', rowKey: 'base:anchor#1', changedColumns: ['score'] },
    ])
  })

  it('fails loudly when an A-side ordinal does not resolve (never a positional fake)', () => {
    expect(() =>
      buildDiffAspectSamples(
        [{ side: 'A', ordinal: 9, changedColumns: null }],
        'removed',
        new Map(),
      ),
    ).toThrow(/did not resolve/)
  })
})
