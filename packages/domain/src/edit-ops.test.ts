// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, expectTypeOf, it } from 'vitest'
import { DEFAULT_REPAIR_TRIM_CODE_POINTS, NULL_VALUE, cellValueEqual, describeOp } from './edit-ops'
import type { CellValue, EditOp } from './edit-ops'
import { baseRowId, insertRowId } from './row-identity'
import type { RowId } from './row-identity'

const row = (ordinal: number): RowId => baseRowId('file-v1', ordinal)
const ins = (seq: number): RowId => insertRowId('session-1', seq)

interface EqualityCase {
  readonly name: string
  readonly a: CellValue
  readonly b: CellValue
  readonly expected: boolean
}

const EQUALITY_CASES: readonly EqualityCase[] = [
  {
    name: 'NULL equals NULL (tagged data, not absence)',
    a: NULL_VALUE,
    b: { kind: 'null' },
    expected: true,
  },
  {
    name: 'NULL differs from string "null"',
    a: NULL_VALUE,
    b: { kind: 'string', value: 'null' },
    expected: false,
  },
  {
    name: 'NaN equals NaN',
    a: { kind: 'number', value: Number.NaN },
    b: { kind: 'number', value: Number.NaN },
    expected: true,
  },
  {
    name: '0 differs from -0',
    a: { kind: 'number', value: 0 },
    b: { kind: 'number', value: -0 },
    expected: false,
  },
  {
    name: 'numbers equal',
    a: { kind: 'number', value: 1 },
    b: { kind: 'number', value: 1 },
    expected: true,
  },
  {
    name: 'strings equal',
    a: { kind: 'string', value: 'a' },
    b: { kind: 'string', value: 'a' },
    expected: true,
  },
  {
    name: 'strings differ',
    a: { kind: 'string', value: 'a' },
    b: { kind: 'string', value: 'b' },
    expected: false,
  },
  {
    name: 'booleans equal',
    a: { kind: 'boolean', value: true },
    b: { kind: 'boolean', value: true },
    expected: true,
  },
  {
    name: "'text' never equals a JS string value",
    a: { kind: 'text', text: 'a' },
    b: { kind: 'string', value: 'a' },
    expected: false,
  },
  {
    name: 'text values equal',
    a: { kind: 'text', text: 'a' },
    b: { kind: 'text', text: 'a' },
    expected: true,
  },
  {
    name: 'NULL differs from false',
    a: { kind: 'null' },
    b: { kind: 'boolean', value: false },
    expected: false,
  },
]

describe('cell values — honest null', () => {
  it.each(EQUALITY_CASES)('cellValueEqual: $name', ({ a, b, expected }) => {
    expect(cellValueEqual(a, b)).toBe(expected)
  })
})

interface DescribeCase {
  readonly name: string
  readonly op: EditOp
  readonly exact?: string
  readonly contains?: readonly string[]
  readonly notMatch?: RegExp
  readonly notContain?: readonly string[]
  readonly deterministic?: boolean
}

const editRowId = baseRowId('f', 2)
const repair = (column: string, mapping: ReadonlyMap<string, string>, trim?: string): EditOp => ({
  kind: 'column-repair',
  column,
  mapping,
  ...(trim !== undefined ? { trim } : {}),
})

const DESCRIBE_CASES: readonly DescribeCase[] = [
  {
    name: 'cell-set NULL renders NULL, never empty/clear',
    op: { kind: 'cell-set', rowId: editRowId, column: 'c', value: NULL_VALUE },
    contains: ['NULL'],
    notMatch: /empty|clear/i,
  },
  {
    name: 'cell-set text quotes the value',
    op: {
      kind: 'cell-set',
      rowId: baseRowId('file-v1', 1),
      column: 'label',
      value: { kind: 'string', value: 'a"b' },
    },
    exact: 'set "label" on row base:file-v1#1 to "a\\"b"',
  },
  {
    name: 'cell-set text literal',
    op: {
      kind: 'cell-set',
      rowId: editRowId,
      column: 'c',
      value: { kind: 'text', text: '2026-09-18' },
    },
    contains: ['text "2026-09-18"'],
  },
  {
    name: 'cell-set number full description and determinism',
    op: {
      kind: 'cell-set',
      rowId: row(0),
      column: 'id',
      value: { kind: 'number', value: 5 },
    },
    exact: 'set "id" on row base:file-v1#0 to 5',
    deterministic: true,
  },
  {
    name: 'cell-set NULL full description',
    op: { kind: 'cell-set', rowId: baseRowId('file-v1', 1), column: 'label', value: NULL_VALUE },
    exact: 'set "label" on row base:file-v1#1 to NULL',
  },
  {
    name: 'row-insert at start',
    op: {
      kind: 'row-insert',
      rowId: editRowId,
      position: { kind: 'start' },
      values: new Map(),
    },
    contains: ['at start'],
  },
  {
    name: 'row-insert at end',
    op: {
      kind: 'row-insert',
      rowId: editRowId,
      position: { kind: 'end' },
      values: new Map(),
    },
    contains: ['at end'],
  },
  {
    name: 'row-insert before row',
    op: {
      kind: 'row-insert',
      rowId: editRowId,
      position: { kind: 'before', rowId: editRowId },
      values: new Map(),
    },
    contains: ['before row'],
  },
  {
    name: 'row-insert after row',
    op: {
      kind: 'row-insert',
      rowId: ins(3),
      position: { kind: 'after', rowId: row(2) },
      values: new Map(),
    },
    exact: 'insert row ins:session-1#3 after row base:file-v1#2',
  },
  {
    name: 'cell-revert names the base value',
    op: { kind: 'cell-revert', rowId: row(0), column: 'amount' },
    exact: 'revert "amount" on row base:file-v1#0 to base value',
  },
  {
    name: 'row-delete',
    op: { kind: 'row-delete', rowId: row(4) },
    exact: 'delete row base:file-v1#4',
  },
  {
    name: 'column-rename escapes quoted names',
    op: { kind: 'column-rename', from: 'a b', to: 'c"d' },
    contains: ['rename column "a b" to "c\\"d"'],
  },
  {
    name: 'column-rename exact',
    op: { kind: 'column-rename', from: 'a', to: 'b' },
    exact: 'rename column "a" to "b"',
  },
  {
    name: 'column-cast',
    op: { kind: 'column-cast', column: 'amount', targetType: 'BIGINT' },
    exact: 'cast column "amount" to BIGINT',
  },
  {
    name: 'column-repair plan shape only (no mapping or trim leak)',
    op: repair(
      'label',
      new Map([
        ['alpha', 'ALPHA'],
        ['beta', 'BETA'],
      ]),
      DEFAULT_REPAIR_TRIM_CODE_POINTS,
    ),
    exact: 'repair column "label" (2 mapping pairs, edge trim)',
    notContain: ['alpha', 'ALPHA', '\u0020\u0009'],
  },
  {
    name: 'column-repair mapping shape only',
    op: { kind: 'column-repair', column: 'tag', mapping: new Map([['k', 'v']]) },
    exact: 'repair column "tag" (1 mapping pairs)',
  },
  {
    name: 'column-repair mapping-only label value-free',
    op: repair('label', new Map([['k', 'v']])),
    exact: 'repair column "label" (1 mapping pairs)',
    notContain: ['alpha', '\u0020\u0009'],
  },
  {
    name: 'column-repair trim-only shape',
    op: repair('tag', new Map(), DEFAULT_REPAIR_TRIM_CODE_POINTS),
    exact: 'repair column "tag" (0 mapping pairs, edge trim)',
    notContain: ['alpha', '\u0020\u0009'],
  },
  {
    name: 'column-repair mapping-only value-free',
    op: repair(
      'label',
      new Map([
        ['alpha', 'A'],
        ['beta', 'B'],
      ]),
    ),
    exact: 'repair column "label" (2 mapping pairs)',
    notContain: ['alpha', 'A'],
  },
]

describe('op descriptions — deterministic, honest, panel-ready (m4-4)', () => {
  it.each(DESCRIBE_CASES)(
    'describeOp: $name',
    ({ op, exact, contains, notMatch, notContain, deterministic }) => {
      const text = describeOp(op)
      if (exact !== undefined) expect(text).toBe(exact)
      for (const fragment of contains ?? []) expect(text).toContain(fragment)
      if (notMatch !== undefined) expect(text).not.toMatch(notMatch)
      for (const fragment of notContain ?? []) expect(text).not.toContain(fragment)
      if (deterministic === true) expect(describeOp(op)).toBe(text)
    },
  )
})

describe('op union — closed, transportable shapes', () => {
  it('every op variant carries logical row ids and honest value records (type-level)', () => {
    // RowId is a branded string — JSON/structured-clone transportable, not arbitrary text.
    type CellSet = Extract<EditOp, { kind: 'cell-set' }>
    expectTypeOf<CellSet['rowId']>().toEqualTypeOf<ReturnType<typeof baseRowId>>()
    expectTypeOf<CellSet['column']>().toEqualTypeOf<string>()
    expectTypeOf<CellSet['value']>().toEqualTypeOf<CellValue>()
    type Insert = Extract<EditOp, { kind: 'row-insert' }>
    expectTypeOf<Insert['rowId']>().toEqualTypeOf<ReturnType<typeof baseRowId>>()
    // The union is closed over the op kinds (compile-checked by the
    // exhaustive describeOp switch and the OP_UNDO_MODE table).
    // No `any` anywhere in the public op surface.
    expectTypeOf<EditOp>().not.toBeAny()
    expectTypeOf<CellValue>().not.toBeAny()
  })
})
