// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { parseDuckDbType } from '../schema/parseType'
import {
  cellEditDraft,
  cellEditorKind,
  type CellEditorKind,
  validateCellInput,
} from './typed-input'

const type = (raw: string) => parseDuckDbType(raw)

describe('cellEditorKind — total classification from the parsed type', () => {
  const rows: readonly {
    readonly name: string
    readonly raw: string
    readonly expected: CellEditorKind
  }[] = [
    { name: 'BIGINT is numeric', raw: 'BIGINT', expected: 'number' },
    { name: 'INTEGER is numeric', raw: 'INTEGER', expected: 'number' },
    { name: 'DOUBLE is numeric', raw: 'DOUBLE', expected: 'number' },
    { name: 'DECIMAL(21,1) is numeric', raw: 'DECIMAL(21,1)', expected: 'number' },
    { name: 'BOOLEAN is boolean', raw: 'BOOLEAN', expected: 'boolean' },
    { name: 'VARCHAR is text', raw: 'VARCHAR', expected: 'text' },
    { name: 'TEXT is text', raw: 'TEXT', expected: 'text' },
    { name: 'DATE is temporal', raw: 'DATE', expected: 'temporal' },
    {
      name: 'TIMESTAMP WITH TIME ZONE is temporal',
      raw: 'TIMESTAMP WITH TIME ZONE',
      expected: 'temporal',
    },
    { name: 'STRUCT(a INTEGER) is unsupported', raw: 'STRUCT(a INTEGER)', expected: 'unsupported' },
    { name: 'VARCHAR[] is unsupported', raw: 'VARCHAR[]', expected: 'unsupported' },
    {
      name: 'MAP(VARCHAR, INTEGER) is unsupported',
      raw: 'MAP(VARCHAR, INTEGER)',
      expected: 'unsupported',
    },
    { name: 'an unknown type degrades to text', raw: 'WEIRD_TYPE', expected: 'text' },
  ]

  it.each(rows)('$name', ({ raw, expected }) => {
    expect(cellEditorKind(type(raw))).toBe(expected)
  })
})

describe('validateCellInput — numeric constraints', () => {
  type ValueExpectation =
    | { readonly kind: 'number'; readonly value: number }
    | { readonly kind: 'text'; readonly text: string }
    | { readonly kind: 'boolean'; readonly value: boolean }
    | { readonly kind: 'string'; readonly value: string }

  const rows: readonly {
    readonly name: string
    readonly raw: string
    readonly input: string
    readonly expected?: ValueExpectation
    readonly rejection?: { readonly reasonContains?: string }
  }[] = [
    {
      name: 'accepts a safe numeric INTEGER as a JS number',
      raw: 'INTEGER',
      input: '42',
      expected: { kind: 'number', value: 42 },
    },
    {
      name: 'accepts a safe numeric DOUBLE exponent as a JS number',
      raw: 'DOUBLE',
      input: '-1.5e3',
      expected: { kind: 'number', value: -1500 },
    },
    {
      name: 'keeps BIGINT as engine-parseable text (no precision loss)',
      raw: 'BIGINT',
      input: '9007199254740993',
      expected: { kind: 'text', text: '9007199254740993' },
    },
    {
      name: 'keeps DECIMAL as engine-parseable text (no precision loss)',
      raw: 'DECIMAL(38,2)',
      input: '1.25',
      expected: { kind: 'text', text: '1.25' },
    },
    {
      name: 'rejects non-numeric input with a readable reason',
      raw: 'INTEGER',
      input: 'abc',
      rejection: { reasonContains: 'not a number' },
    },
    {
      name: 'rejects empty numeric input with a readable reason',
      raw: 'BIGINT',
      input: '',
      rejection: { reasonContains: 'NULL' },
    },
    {
      name: 'rejects a number that overflows the double space',
      raw: 'DOUBLE',
      input: '1e400',
      rejection: { reasonContains: 'too large' },
    },
    {
      name: 'accepts a trimmed true boolean',
      raw: 'BOOLEAN',
      input: ' TRUE ',
      expected: { kind: 'boolean', value: true },
    },
    {
      name: 'accepts false',
      raw: 'BOOLEAN',
      input: 'false',
      expected: { kind: 'boolean', value: false },
    },
    {
      name: 'rejects a non-boolean word with a readable reason',
      raw: 'BOOLEAN',
      input: 'yes',
      rejection: { reasonContains: 'true or false' },
    },
    {
      name: 'passes a DATE value through as engine-parseable text',
      raw: 'DATE',
      input: '2026-01-02',
      expected: { kind: 'text', text: '2026-01-02' },
    },
    { name: 'rejects an empty DATE value', raw: 'DATE', input: '   ', rejection: {} },
    {
      name: 'treats an empty string as a real empty string for textual columns',
      raw: 'VARCHAR',
      input: '',
      expected: { kind: 'string', value: '' },
    },
    {
      name: 'keeps textual input as a string',
      raw: 'VARCHAR',
      input: 'hello',
      expected: { kind: 'string', value: 'hello' },
    },
    {
      name: 'rejects an unsupported (nested) type with a readable reason',
      raw: 'STRUCT(a INTEGER)',
      input: 'x',
      rejection: { reasonContains: 'Nested columns' },
    },
  ]

  it.each(rows)('$name', (row) => {
    const result = validateCellInput(type(row.raw), row.input)
    if (row.expected !== undefined) {
      expect(result, row.name).toEqual({ ok: true, value: row.expected })
      return
    }
    expect(result.ok, row.name).toBe(false)
    if (!result.ok && row.rejection?.reasonContains !== undefined) {
      expect(result.reason, row.name).toContain(row.rejection.reasonContains)
    }
  })
})

describe('cellEditDraft — the honest starting text of an editor', () => {
  // m4-3 fix round: temporal cells arrive from the engine as epoch numbers
  // (DATE/TIMESTAMP ms, TIME µs). A raw epoch draft makes Enter-unchanged an
  // engine cast failure; the type-aware draft is human-readable and the
  // engine parses it under the column type (the domain `text` kind).
  const EPOCH_MS = 1735948800000 // 2025-01-04T00:00:00.000Z

  const rows: readonly {
    readonly name: string
    readonly value: unknown
    readonly rawType?: string
    readonly expected: string
    readonly roundTrip?: { readonly raw: string; readonly value: string }
  }[] = [
    { name: 'renders NULL as empty', value: null, expected: '' },
    { name: 'renders undefined as empty', value: undefined, expected: '' },
    { name: 'renders binary as empty', value: new Uint8Array([1]), expected: '' },
    { name: 'renders a nested value as empty', value: { a: 1 }, expected: '' },
    {
      name: 'renders a Date as its ISO string',
      value: new Date('2026-01-02T03:04:05.000Z'),
      expected: '2026-01-02T03:04:05.000Z',
    },
    { name: 'renders a bigint through String', value: 123n, expected: '123' },
    { name: 'renders a string as itself', value: 'x', expected: 'x' },
    {
      name: 'formats DATE epoch-ms as YYYY-MM-DD (UTC)',
      value: EPOCH_MS,
      rawType: 'DATE',
      expected: '2025-01-04',
    },
    {
      name: 'formats TIMESTAMP epoch-ms as a UTC ISO-8601 instant',
      value: 1735994096789,
      rawType: 'TIMESTAMP',
      expected: '2025-01-04T12:34:56.789Z',
    },
    {
      name: 'formats TIMESTAMP WITH TIME ZONE epoch-ms as a UTC ISO-8601 instant',
      value: 1735994096789,
      rawType: 'TIMESTAMP WITH TIME ZONE',
      expected: '2025-01-04T12:34:56.789Z',
    },
    {
      name: 'formats TIME microseconds-since-midnight as HH:MM:SS',
      value: 45296000000n,
      rawType: 'TIME',
      expected: '12:34:56',
    },
    {
      name: 'formats TIME microseconds with fractional seconds',
      value: 45296789000n,
      rawType: 'TIME',
      expected: '12:34:56.789000',
    },
    {
      name: 'round-trips the temporal draft through validateCellInput as engine-parseable text',
      value: EPOCH_MS,
      rawType: 'DATE',
      expected: '2025-01-04',
      roundTrip: { raw: 'DATE', value: '2025-01-04' },
    },
    // A temporal type with a non-temporal value falls back rather than lying.
    {
      name: 'keeps the generic draft for a non-temporal column',
      value: EPOCH_MS,
      rawType: 'BIGINT',
      expected: '1735948800000',
    },
    {
      name: 'keeps the generic draft for a non-temporal DATE value',
      value: 'already text',
      rawType: 'DATE',
      expected: 'already text',
    },
    // Out of the representable Date range → generic String, never a fabricated date.
    {
      name: 'keeps the generic draft for an unformattable DATE value',
      value: 1e21,
      rawType: 'DATE',
      expected: '1e+21',
    },
  ]

  it.each(rows)('$name', (row) => {
    const draft = cellEditDraft(
      row.value,
      row.rawType === undefined ? undefined : type(row.rawType),
    )
    expect(draft, row.name).toBe(row.expected)
    if (row.roundTrip !== undefined) {
      expect(validateCellInput(type(row.roundTrip.raw), draft), row.name).toEqual({
        ok: true,
        value: { kind: 'text', text: row.roundTrip.value },
      })
    }
  })
})
