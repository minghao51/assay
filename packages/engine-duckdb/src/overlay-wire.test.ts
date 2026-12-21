// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Unit tests for the overlay payload boundary validation
 * (`overlay-wire.ts`, m4-2). The worker re-validates everything crossing
 * the postMessage boundary, so these tests pin:
 *
 * - the five cell-value kinds parse round-trip-shape (including `text`, the
 *   engine-parseable literal cast, and `{ kind: 'null' }` as data);
 * - every op kind of the closed 9-kind union parses; unknown kinds, missing
 *   fields, wrong payload types, and non-Map insert values are rejected
 *   (the request is then refused — never silently coerced);
 * - base metadata checks: unique column names (host contract), safe
 *   non-negative baseRowCount, string anchors;
 * - semantic problems (malformed row ids, foreign anchors, unknown columns)
 *   are deliberately NOT the parser's job — they are the fold's typed
 *   outcomes — so a payload carrying them still parses.
 */
import { describe, expect, it } from 'vitest'
import { assertValidOverlayTypes, parseOverlayPayload } from './overlay-wire'
import { EngineTypeError } from './type-expr'
import type { EditOp, OverlayBase, RowId } from '@assay/domain'

/** Test-side branded-id constructor for canonical literal ids. */
const rid = (text: string): RowId => text as RowId

/** The exact payload from the m4-2 review finding 1. */
const REVIEWER_PAYLOAD =
  'VARCHAR) AS "c" FROM (...) ); CREATE TABLE assay_injected AS SELECT 31337; --'

const BASE: OverlayBase = {
  baseAnchor: 'b1',
  overlayAnchor: 'o1',
  columns: [
    { name: 'id', type: 'BIGINT' },
    { name: 'label', type: 'VARCHAR' },
  ],
  baseRowCount: 3,
}

function payload(ops: EditOp[], base: OverlayBase = BASE): unknown {
  return { base, ops }
}

describe('parseOverlayPayload — structure', () => {
  it('parses a valid payload into the domain types', () => {
    const ops: EditOp[] = [
      {
        kind: 'cell-set',
        rowId: rid('base:b1#0'),
        column: 'label',
        value: { kind: 'string', value: 'x' },
      },
      {
        kind: 'row-insert',
        rowId: rid('ins:o1#0'),
        position: { kind: 'start' },
        values: new Map([['id', { kind: 'number', value: 1 }]]),
      },
      { kind: 'row-delete', rowId: rid('base:b1#1') },
      { kind: 'row-restore', rowId: rid('base:b1#1') },
      { kind: 'row-uninsert', rowId: rid('ins:o1#0') },
      { kind: 'cell-revert', rowId: rid('base:b1#0'), column: 'label' },
      { kind: 'column-rename', from: 'label', to: 'label2' },
      { kind: 'column-cast', column: 'id', targetType: 'VARCHAR' },
    ]
    const parsed = parseOverlayPayload(payload(ops))
    expect(parsed).not.toBeNull()
    expect(parsed!.base).toEqual(BASE)
    expect(parsed!.ops).toEqual(ops)
  })

  it('defaults absent ops to an empty list', () => {
    const parsed = parseOverlayPayload({ base: BASE })
    expect(parsed).not.toBeNull()
    expect(parsed!.ops).toEqual([])
  })

  it('rejects non-objects, bad base metadata, and duplicate column names', () => {
    expect(parseOverlayPayload(null)).toBeNull()
    expect(parseOverlayPayload('nope')).toBeNull()
    expect(parseOverlayPayload({ base: { ...BASE, baseRowCount: -1 } })).toBeNull()
    expect(parseOverlayPayload({ base: { ...BASE, baseRowCount: 1.5 } })).toBeNull()
    expect(parseOverlayPayload({ base: { ...BASE, baseAnchor: 42 } })).toBeNull()
    expect(
      parseOverlayPayload({
        base: {
          ...BASE,
          columns: [
            { name: 'a', type: 'BIGINT' },
            { name: 'a', type: 'BIGINT' },
          ],
        },
      }),
    ).toBeNull()
    expect(parseOverlayPayload({ base: { ...BASE, columns: 'nope' } })).toBeNull()
    expect(parseOverlayPayload({ base: { ...BASE, columns: [{ name: 'a' }] } })).toBeNull()
    expect(parseOverlayPayload({ base: BASE, ops: 'nope' })).toBeNull()
  })
})

describe('parseOverlayPayload — cell values and ops', () => {
  it('parses all five cell-value kinds including text and null-as-data', () => {
    const ops: EditOp[] = [
      { kind: 'cell-set', rowId: rid('base:b1#0'), column: 'c', value: { kind: 'null' } },
      {
        kind: 'cell-set',
        rowId: rid('base:b1#0'),
        column: 'c',
        value: { kind: 'boolean', value: true },
      },
      {
        kind: 'cell-set',
        rowId: rid('base:b1#0'),
        column: 'c',
        value: { kind: 'number', value: -1.5 },
      },
      {
        kind: 'cell-set',
        rowId: rid('base:b1#0'),
        column: 'c',
        value: { kind: 'string', value: 's' },
      },
      {
        kind: 'cell-set',
        rowId: rid('base:b1#0'),
        column: 'c',
        value: { kind: 'text', text: '2025-06-30' },
      },
    ]
    const parsed = parseOverlayPayload(payload(ops))
    expect(parsed!.ops).toEqual(ops)
  })

  it('rejects malformed cell values and unknown op kinds', () => {
    const bad: unknown[] = [
      [{ kind: 'cell-set', rowId: rid('base:b1#0'), column: 'c', value: { kind: 'wat' } }],
      [
        {
          kind: 'cell-set',
          rowId: rid('base:b1#0'),
          column: 'c',
          value: { kind: 'number', value: 'x' },
        },
      ],
      [
        {
          kind: 'cell-set',
          rowId: rid('base:b1#0'),
          column: 'c',
          value: { kind: 'text', text: 3 },
        },
      ],
      [{ kind: 'cell-set', rowId: rid('base:b1#0'), value: { kind: 'null' } }],
      [{ kind: 'cell-set', column: 'c', value: { kind: 'null' } }],
      [{ kind: 'wat' }],
      [
        {
          kind: 'row-insert',
          rowId: rid('ins:o1#0'),
          position: { kind: 'start' },
          values: { id: { kind: 'null' } },
        },
      ],
      [
        {
          kind: 'row-insert',
          rowId: rid('ins:o1#0'),
          position: { kind: 'sideways' },
          values: new Map(),
        },
      ],
      [
        {
          kind: 'row-insert',
          rowId: rid('ins:o1#0'),
          position: { kind: 'before' },
          values: new Map(),
        },
      ],
      [{ kind: 'row-delete' }],
      [{ kind: 'column-rename', from: 'a' }],
      [{ kind: 'column-cast', column: 'a', targetType: 3 }],
    ]
    for (const ops of bad) {
      expect(parseOverlayPayload({ base: BASE, ops })).toBeNull()
    }
  })

  it('parses column-repair: bounded shape, Map mapping, optional trim; rejects malformed', () => {
    const repair: EditOp = {
      kind: 'column-repair',
      column: 'label',
      trim: ' \t\n\r',
      mapping: new Map([
        ['alpha', 'ALPHA'],
        ['beta', 'BETA'],
      ]),
    }
    const parsed = parseOverlayPayload(payload([repair]))
    expect(parsed).not.toBeNull()
    expect(parsed?.ops[0]).toEqual(repair)
    // Trim-less form round-trips without the key.
    const trimLess: EditOp = { kind: 'column-repair', column: 'label', mapping: new Map() }
    expect(parseOverlayPayload(payload([trimLess]))?.ops[0]).toEqual(trimLess)

    const bad: unknown[] = [
      { kind: 'column-repair', mapping: new Map([['a', 'b']]) }, // no column
      { kind: 'column-repair', column: 3, mapping: new Map([['a', 'b']]) }, // non-string column
      { kind: 'column-repair', column: 'label', mapping: { a: 'b' } }, // plain object mapping
      { kind: 'column-repair', column: 'label', mapping: new Map([['a', 1]]) }, // non-string value
      { kind: 'column-repair', column: 'label', mapping: new Map([[1, 'b']]) }, // non-string key
      { kind: 'column-repair', column: 'label', trim: 5, mapping: new Map() }, // non-string trim
    ]
    for (const op of bad) {
      expect(parseOverlayPayload({ base: BASE, ops: [op] })).toBeNull()
    }
    // Unknown/foreign kinds stay rejected.
    expect(
      parseOverlayPayload({ base: BASE, ops: [{ kind: 'column-repair-revert', column: 'x' }] }),
    ).toBeNull()
    // Semantic bounds are the FOLD's refusals: an over-cap mapping and a
    // dead key still parse (structure is valid); the fold refuses them with
    // typed conflicts and appendOp never logs them.
    const oversized = new Map<string, string>()
    for (let i = 0; i < 501; i++) oversized.set(`k${String(i)}`, 'v')
    expect(
      parseOverlayPayload(
        payload([{ kind: 'column-repair', column: 'label', mapping: oversized }]),
      ),
    ).not.toBeNull()
  })

  it('leaves semantic problems to the fold (typed outcomes, not rejection)', () => {
    // A malformed row id and a foreign anchor parse fine: the fold reports
    // 'malformed-row-id' / 'row-anchor-mismatch' conflicts and the composed
    // view simply never shows them.
    const parsed = parseOverlayPayload({
      base: BASE,
      ops: [
        { kind: 'cell-set', rowId: 'not-a-row-id', column: 'c', value: { kind: 'null' } },
        { kind: 'cell-set', rowId: rid('base:other#0'), column: 'c', value: { kind: 'null' } },
      ],
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.ops).toHaveLength(2)
  })
})

describe('parseOverlayPayload — hostile engine type expressions (m4-2 fix round)', () => {
  const HOSTILE_TYPES: ReadonlyArray<readonly [string, string]> = [
    ["the reviewer's exact injection payload", REVIEWER_PAYLOAD],
    ["VARCHAR' OR '1'='1", "VARCHAR' OR '1'='1"],
    ['BIGINT; DROP TABLE t', 'BIGINT; DROP TABLE t'],
    ['BIGINT -- comment', 'BIGINT -- comment'],
    ['BIGINT /* comment */', 'BIGINT /* comment */'],
    ['VARCHAR) ', 'VARCHAR) '], // unbalanced closer
    ['VARCHAR extra', 'VARCHAR extra'], // trailing token
    ['', ''], // empty
  ]
  it.each(HOSTILE_TYPES)(
    'rejects separator/comment/malformed type shape in either position (%s)',
    (_label, type) => {
      // Rejected at the boundary (the payload parser's drop contract) in the
      // column-cast target position …
      expect(
        parseOverlayPayload(payload([{ kind: 'column-cast', column: 'id', targetType: type }])),
        `cast target ${JSON.stringify(type)}`,
      ).toBeNull()
      // … and smuggled through a base column type.
      expect(
        parseOverlayPayload(
          payload([], {
            ...BASE,
            columns: [
              { name: 'id', type: 'BIGINT' },
              { name: 'label', type },
            ],
          }),
        ),
        `base type ${JSON.stringify(type)}`,
      ).toBeNull()
    },
  )

  it('still accepts the benign battery so the validator is not over-restrictive', () => {
    const parsed = parseOverlayPayload(
      payload(
        [
          { kind: 'column-cast', column: 'id', targetType: 'TEXT' },
          { kind: 'column-cast', column: 'label', targetType: 'VARCHAR(20)' },
        ],
        {
          ...BASE,
          columns: [
            { name: 'id', type: 'DECIMAL(10,2)' },
            { name: 'label', type: "ENUM('a','b')" },
          ],
        },
      ),
    )
    expect(parsed).not.toBeNull()
    expect(parsed!.base.columns[0]!.type).toBe('DECIMAL(10,2)')
  })

  type CheckedOverlay = {
    readonly base: OverlayBase
    readonly ops?: readonly EditOp[]
  }
  const OVERLAY_TYPE_CASES: ReadonlyArray<readonly [string, CheckedOverlay, boolean]> = [
    [
      'throws the typed EngineTypeError for a hostile base column type',
      { base: { ...BASE, columns: [{ name: 'id', type: REVIEWER_PAYLOAD }] } },
      true,
    ],
    [
      'throws the typed EngineTypeError for a hostile column-cast target',
      {
        base: BASE,
        ops: [{ kind: 'column-cast', column: 'id', targetType: REVIEWER_PAYLOAD }],
      },
      true,
    ],
    ['accepts a benign overlay', { base: BASE }, false],
  ]
  it.each(OVERLAY_TYPE_CASES)('assertValidOverlayTypes %s', (_label, candidate, throws) => {
    // The same validator produces the typed error the client surfaces; the
    // payload parser above only reports its structural drop.
    if (throws) expect(() => assertValidOverlayTypes(candidate)).toThrow(EngineTypeError)
    else expect(() => assertValidOverlayTypes(candidate)).not.toThrow()
  })
})
