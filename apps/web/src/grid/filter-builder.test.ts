// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  classifyColumnType,
  compileFilterInput,
  defaultOperatorForKind,
  escapeLikePattern,
  filterOperators,
  findOperator,
  sqlStringLiteral,
} from './filter-builder'
import type { FilterColumnKind, FilterInputResult, FilterOperatorId } from './filter-builder'

/**
 * ux-4 — pure filter-builder pins. The component (FilterBar.test.tsx) drives
 * these functions through the real UI; these tests pin the classification,
 * operator catalogs, and the operator+value → `FilterSpec` predicate
 * compilation (quoting/escaping, numeric/date validation, the `other`-kind
 * fallback). They are the load-bearing owners for those rules after the
 * component-level dedupe.
 */

describe('classifyColumnType (parseType adapter)', () => {
  it.each<{
    name: string
    type: string
    kind: FilterColumnKind
    temporalKeyword?: 'DATE' | 'TIME' | 'TIMESTAMP'
  }>([
    { name: 'numeric BIGINT', type: 'BIGINT', kind: 'numeric' },
    { name: 'numeric INTEGER', type: 'INTEGER', kind: 'numeric' },
    { name: 'numeric DOUBLE', type: 'DOUBLE', kind: 'numeric' },
    { name: 'parameterized numeric DECIMAL(21,1)', type: 'DECIMAL(21,1)', kind: 'numeric' },
    { name: 'wide numeric HUGEINT', type: 'HUGEINT', kind: 'numeric' },
    { name: 'numeric FLOAT', type: 'FLOAT', kind: 'numeric' },
    { name: 'string VARCHAR', type: 'VARCHAR', kind: 'string' },
    { name: 'string TEXT', type: 'TEXT', kind: 'string' },
    { name: 'string STRING', type: 'STRING', kind: 'string' },
    { name: 'string CHAR', type: 'CHAR', kind: 'string' },
    { name: 'string UUID', type: 'UUID', kind: 'string' },
    { name: 'temporal DATE keyword', type: 'DATE', kind: 'temporal', temporalKeyword: 'DATE' },
    { name: 'temporal TIME keyword', type: 'TIME', kind: 'temporal', temporalKeyword: 'TIME' },
    {
      name: 'temporal TIMESTAMP WITH TIME ZONE keyword',
      type: 'TIMESTAMP WITH TIME ZONE',
      kind: 'temporal',
      temporalKeyword: 'TIMESTAMP',
    },
    { name: 'boolean BOOLEAN', type: 'BOOLEAN', kind: 'boolean' },
    { name: 'boolean BOOL', type: 'BOOL', kind: 'boolean' },
    { name: 'composite STRUCT', type: 'STRUCT(x INTEGER)', kind: 'other' },
    { name: 'composite list', type: 'VARCHAR[]', kind: 'other' },
    { name: 'composite MAP', type: 'MAP(VARCHAR, INTEGER)', kind: 'other' },
    { name: 'unrecognized primitive BLOB', type: 'BLOB', kind: 'other' },
    { name: 'unrecognized primitive nonsense', type: 'nonsense', kind: 'other' },
  ])(
    'classifies raw DuckDB types into builder families — $name',
    ({ type, kind: expectedKind, temporalKeyword }) => {
      const profile = classifyColumnType(type)
      if (temporalKeyword !== undefined) {
        expect(profile, type).toEqual({ kind: expectedKind, temporalKeyword })
      } else {
        expect(profile.kind, type).toBe(expectedKind)
      }
    },
  )
})

describe('operator catalogs', () => {
  it.each<{ name: string; kind: FilterColumnKind; ids: string[] }>([
    {
      name: 'numeric comparison set plus null checks',
      kind: 'numeric',
      ids: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is-null', 'is-not-null'],
    },
    {
      name: 'string equality, contains, and null checks',
      kind: 'string',
      ids: ['eq', 'neq', 'contains', 'is-null', 'is-not-null'],
    },
    {
      name: 'temporal comparison set plus null checks',
      kind: 'temporal',
      ids: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is-null', 'is-not-null'],
    },
    {
      name: 'boolean literals and null checks',
      kind: 'boolean',
      ids: ['is-true', 'is-false', 'is-null', 'is-not-null'],
    },
    { name: 'other null checks only', kind: 'other', ids: ['is-null', 'is-not-null'] },
  ])('offers the exact operator catalog — $name', ({ kind: columnKind, ids }) => {
    expect(filterOperators(columnKind).map((operator) => operator.id)).toEqual(ids)
  })

  it('defaults to the first catalog operator', () => {
    expect(defaultOperatorForKind('numeric')).toBe('eq')
    expect(defaultOperatorForKind('string')).toBe('eq')
    expect(defaultOperatorForKind('boolean')).toBe('is-true')
    expect(defaultOperatorForKind('other')).toBe('is-null')
  })

  it('rejects an operator that is not in the kind catalog', () => {
    expect(findOperator('numeric', 'contains')).toBeUndefined()
  })
})

describe('compilation — numeric, string quoting, temporal, boolean, and rejections', () => {
  it.each<{
    name: string
    operator: FilterOperatorId
    value: string
    expected: FilterInputResult
  }>([
    {
      name: 'numeric eq',
      operator: 'eq',
      value: '50000',
      expected: { ok: true, predicate: '= 50000' },
    },
    {
      name: 'numeric neq',
      operator: 'neq',
      value: '50000',
      expected: { ok: true, predicate: '<> 50000' },
    },
    {
      name: 'numeric gt',
      operator: 'gt',
      value: '50000',
      expected: { ok: true, predicate: '> 50000' },
    },
    {
      name: 'numeric gte',
      operator: 'gte',
      value: '50000',
      expected: { ok: true, predicate: '>= 50000' },
    },
    {
      name: 'numeric lt',
      operator: 'lt',
      value: '50000',
      expected: { ok: true, predicate: '< 50000' },
    },
    {
      name: 'numeric lte',
      operator: 'lte',
      value: '50000',
      expected: { ok: true, predicate: '<= 50000' },
    },
    {
      name: 'numeric decimal/scientific signs accepted',
      operator: 'eq',
      value: '-1.5e3',
      expected: { ok: true, predicate: '= -1.5e3' },
    },
    {
      name: 'numeric non-number rejected',
      operator: 'eq',
      value: 'abc',
      expected: { ok: false, message: 'That is not a number.' },
    },
    {
      name: 'numeric hex rejected',
      operator: 'eq',
      value: '0x10',
      expected: { ok: false, message: 'That is not a number.' },
    },
  ])(
    'compiles numeric comparisons and rejects non-numbers — $name',
    ({ operator, value, expected }) => {
      expect(compileFilterInput(classifyColumnType('DOUBLE'), operator, value)).toEqual(expected)
    },
  )

  it.each<{
    name: string
    type: string
    operator: FilterOperatorId
    value: string
    expected: FilterInputResult
  }>([
    {
      name: 'string eq single-quoted',
      type: 'VARCHAR',
      operator: 'eq',
      value: 'US',
      expected: { ok: true, predicate: "= 'US'" },
    },
    {
      name: 'string neq doubles embedded quotes',
      type: 'VARCHAR',
      operator: 'neq',
      value: "O'Brien",
      expected: { ok: true, predicate: "<> 'O''Brien'" },
    },
    {
      name: 'string untrusted markup stays literal text',
      type: 'VARCHAR',
      operator: 'eq',
      value: '<b>x</b>',
      expected: { ok: true, predicate: "= '<b>x</b>'" },
    },
    {
      name: 'contains plain value',
      type: 'VARCHAR',
      operator: 'contains',
      value: 'US',
      expected: { ok: true, predicate: "LIKE '%US%' ESCAPE '\\'" },
    },
    {
      name: 'contains escapes percent',
      type: 'VARCHAR',
      operator: 'contains',
      value: '50%',
      expected: { ok: true, predicate: "LIKE '%50\\%%' ESCAPE '\\'" },
    },
    {
      name: 'contains escapes underscore',
      type: 'VARCHAR',
      operator: 'contains',
      value: 'a_b',
      expected: { ok: true, predicate: "LIKE '%a\\_b%' ESCAPE '\\'" },
    },
    {
      name: 'contains doubles embedded quote',
      type: 'VARCHAR',
      operator: 'contains',
      value: "O'Brien",
      expected: { ok: true, predicate: "LIKE '%O''Brien%' ESCAPE '\\'" },
    },
  ])('compiles string quoting and LIKE escaping — $name', ({ type, operator, value, expected }) => {
    expect(compileFilterInput(classifyColumnType(type), operator, value)).toEqual(expected)
  })

  it.each<{
    name: string
    type: string
    operator: FilterOperatorId
    value: string
    expected: FilterInputResult
  }>([
    {
      name: 'DATE eq literal',
      type: 'DATE',
      operator: 'eq',
      value: '2025-01-04',
      expected: { ok: true, predicate: "= DATE '2025-01-04'" },
    },
    {
      name: 'DATE gte literal',
      type: 'DATE',
      operator: 'gte',
      value: '2025-01-04',
      expected: { ok: true, predicate: ">= DATE '2025-01-04'" },
    },
    {
      name: 'DATE lte literal',
      type: 'DATE',
      operator: 'lte',
      value: '2025-01-04',
      expected: { ok: true, predicate: "<= DATE '2025-01-04'" },
    },
    {
      name: 'malformed DATE rejected',
      type: 'DATE',
      operator: 'eq',
      value: '2025-1-4',
      expected: { ok: false, message: 'Enter a date as YYYY-MM-DD.' },
    },
    {
      name: 'impossible DATE rejected',
      type: 'DATE',
      operator: 'eq',
      value: '2025-02-30',
      expected: { ok: false, message: 'Enter a date as YYYY-MM-DD.' },
    },
    {
      name: 'non-date text rejected',
      type: 'DATE',
      operator: 'eq',
      value: 'not-a-date',
      expected: { ok: false, message: 'Enter a date as YYYY-MM-DD.' },
    },
    {
      name: 'DATE with timestamp suffix rejected',
      type: 'DATE',
      operator: 'eq',
      value: '2025-01-04T00:00',
      expected: { ok: false, message: 'Enter a date as YYYY-MM-DD.' },
    },
    {
      name: 'TIMESTAMP literal',
      type: 'TIMESTAMP',
      operator: 'eq',
      value: '2025-01-04 12:00:00',
      expected: { ok: true, predicate: "= TIMESTAMP '2025-01-04 12:00:00'" },
    },
    {
      name: 'TIME literal',
      type: 'TIME',
      operator: 'eq',
      value: '12:00',
      expected: { ok: true, predicate: "= TIME '12:00'" },
    },
    {
      name: 'TIME outside the day rejected',
      type: 'TIME',
      operator: 'eq',
      value: '25:00',
      expected: { ok: false, message: 'Enter a time as HH:MM[:SS].' },
    },
  ])(
    'compiles typed temporal literals and rejects invalid dates/times — $name',
    ({ type, operator, value, expected }) => {
      expect(compileFilterInput(classifyColumnType(type), operator, value)).toEqual(expected)
    },
  )

  it.each<{
    name: string
    type: string
    operator: FilterOperatorId
    value: string
    expected: FilterInputResult
  }>([
    {
      name: 'BOOLEAN is-true',
      type: 'BOOLEAN',
      operator: 'is-true',
      value: '',
      expected: { ok: true, predicate: '= TRUE' },
    },
    {
      name: 'BOOLEAN is-false',
      type: 'BOOLEAN',
      operator: 'is-false',
      value: '',
      expected: { ok: true, predicate: '= FALSE' },
    },
    {
      name: 'DOUBLE is-null',
      type: 'DOUBLE',
      operator: 'is-null',
      value: '',
      expected: { ok: true, predicate: 'IS NULL' },
    },
    {
      name: 'DOUBLE is-not-null',
      type: 'DOUBLE',
      operator: 'is-not-null',
      value: '',
      expected: { ok: true, predicate: 'IS NOT NULL' },
    },
    {
      name: 'VARCHAR is-null',
      type: 'VARCHAR',
      operator: 'is-null',
      value: '',
      expected: { ok: true, predicate: 'IS NULL' },
    },
    {
      name: 'VARCHAR is-not-null',
      type: 'VARCHAR',
      operator: 'is-not-null',
      value: '',
      expected: { ok: true, predicate: 'IS NOT NULL' },
    },
    {
      name: 'DATE is-null',
      type: 'DATE',
      operator: 'is-null',
      value: '',
      expected: { ok: true, predicate: 'IS NULL' },
    },
    {
      name: 'DATE is-not-null',
      type: 'DATE',
      operator: 'is-not-null',
      value: '',
      expected: { ok: true, predicate: 'IS NOT NULL' },
    },
    {
      name: 'BOOLEAN is-null',
      type: 'BOOLEAN',
      operator: 'is-null',
      value: '',
      expected: { ok: true, predicate: 'IS NULL' },
    },
    {
      name: 'BOOLEAN is-not-null',
      type: 'BOOLEAN',
      operator: 'is-not-null',
      value: '',
      expected: { ok: true, predicate: 'IS NOT NULL' },
    },
    {
      name: 'STRUCT is-null',
      type: 'STRUCT(x INTEGER)',
      operator: 'is-null',
      value: '',
      expected: { ok: true, predicate: 'IS NULL' },
    },
    {
      name: 'STRUCT is-not-null',
      type: 'STRUCT(x INTEGER)',
      operator: 'is-not-null',
      value: '',
      expected: { ok: true, predicate: 'IS NOT NULL' },
    },
  ])(
    'compiles boolean literals and null checks without a value — $name',
    ({ type, operator, value, expected }) => {
      expect(compileFilterInput(classifyColumnType(type), operator, value)).toEqual(expected)
    },
  )

  it.each<{
    name: string
    type: string
    operator: FilterOperatorId
    value: string
    expected: FilterInputResult
  }>([
    {
      name: 'blank value for a value-requiring operator',
      type: 'VARCHAR',
      operator: 'eq',
      value: '   ',
      expected: { ok: false, message: 'Enter a value for this operator.' },
    },
    {
      name: 'operator outside the numeric catalog',
      type: 'DOUBLE',
      operator: 'contains',
      value: 'x',
      expected: { ok: false, message: 'Choose an operator for this column.' },
    },
    {
      name: 'operator outside the other catalog',
      type: 'STRUCT(x INTEGER)',
      operator: 'eq',
      value: 'x',
      expected: { ok: false, message: 'Choose an operator for this column.' },
    },
  ])('rejects client-side invalid inputs — $name', ({ type, operator, value, expected }) => {
    expect(compileFilterInput(classifyColumnType(type), operator, value)).toEqual(expected)
  })

  it('escapes LIKE metacharacters in order (backslash first)', () => {
    expect(escapeLikePattern('a\\b')).toBe('a\\\\b')
    expect(sqlStringLiteral("it's")).toBe("'it''s'")
  })
})
