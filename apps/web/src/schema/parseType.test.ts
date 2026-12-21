// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { DuckDbType } from './parseType'
import { formatDuckDbType, parseDuckDbType } from './parseType'

/**
 * The exact string DuckDB's DESCRIBE produces for fixtures/parquet/
 * nested.parquet (m1-4 e2e asserts it as the engine's passthrough; m1-6
 * parses it into the schema panel tree).
 */
const NESTED_PARQUET_PAYLOAD =
  'STRUCT("name" VARCHAR, geo STRUCT(lat DECIMAL(21,1), lon DECIMAL(21,1)), ' +
  'tags VARCHAR[], scores STRUCT(q1 DOUBLE, q2 INTEGER))'

const primitive = (label: string): DuckDbType => ({ kind: 'primitive', label })
const field = (name: string, type: DuckDbType): { name: string; type: DuckDbType } => ({
  name,
  type,
})

const FLAT_ROWS: readonly { readonly raw: string; readonly expected: DuckDbType }[] = [
  { raw: 'BIGINT', expected: primitive('BIGINT') },
  { raw: 'VARCHAR', expected: primitive('VARCHAR') },
  { raw: 'DOUBLE', expected: primitive('DOUBLE') },
  { raw: 'DATE', expected: primitive('DATE') },
  { raw: 'BOOLEAN', expected: primitive('BOOLEAN') },
  { raw: 'DECIMAL(21,1)', expected: primitive('DECIMAL(21,1)') },
  { raw: 'DECIMAL(18, 3)', expected: primitive('DECIMAL(18,3)') },
  { raw: 'TIMESTAMP(3)', expected: primitive('TIMESTAMP(3)') },
  { raw: 'TIMESTAMP WITH TIME ZONE', expected: primitive('TIMESTAMP WITH TIME ZONE') },
  { raw: 'TIME WITH TIME ZONE', expected: primitive('TIME WITH TIME ZONE') },
  { raw: '  BIGINT  ', expected: primitive('BIGINT') },
]

describe('parseDuckDbType — flat and structured types', () => {
  it.each(FLAT_ROWS)('parses flat type "$raw"', ({ raw, expected }) => {
    expect(parseDuckDbType(raw)).toEqual(expected)
  })

  const STRUCTURED_ROWS: readonly {
    readonly name: string
    readonly raw: string
    readonly expected: DuckDbType
  }[] = [
    {
      name: 'nested.parquet payload',
      raw: NESTED_PARQUET_PAYLOAD,
      expected: {
        kind: 'struct',
        fields: [
          field('name', primitive('VARCHAR')),
          field('geo', {
            kind: 'struct',
            fields: [
              field('lat', primitive('DECIMAL(21,1)')),
              field('lon', primitive('DECIMAL(21,1)')),
            ],
          }),
          field('tags', { kind: 'list', element: primitive('VARCHAR'), dimensions: '[]' }),
          field('scores', {
            kind: 'struct',
            fields: [field('q1', primitive('DOUBLE')), field('q2', primitive('INTEGER'))],
          }),
        ],
      },
    },
    // DuckDB quotes "name" in nested.parquet; quoted names are unquoted.
    {
      name: 'STRUCT("name" VARCHAR, plain INTEGER)',
      raw: 'STRUCT("name" VARCHAR, plain INTEGER)',
      expected: {
        kind: 'struct',
        fields: [field('name', primitive('VARCHAR')), field('plain', primitive('INTEGER'))],
      },
    },
    {
      name: 'STRUCT("a b" INTEGER, "c""d" VARCHAR)',
      raw: 'STRUCT("a b" INTEGER, "c""d" VARCHAR)',
      expected: {
        kind: 'struct',
        fields: [field('a b', primitive('INTEGER')), field('c"d', primitive('VARCHAR'))],
      },
    },
    {
      name: "STRUCT('weird field' INTEGER)",
      raw: "STRUCT('weird field' INTEGER)",
      expected: {
        kind: 'struct',
        fields: [field('weird field', primitive('INTEGER'))],
      },
    },
    {
      name: 'VARCHAR[]',
      raw: 'VARCHAR[]',
      expected: { kind: 'list', element: primitive('VARCHAR'), dimensions: '[]' },
    },
    {
      name: 'LIST(VARCHAR)',
      raw: 'LIST(VARCHAR)',
      expected: { kind: 'list', element: primitive('VARCHAR'), dimensions: '' },
    },
    {
      name: 'INT[][]',
      raw: 'INT[][]',
      expected: { kind: 'list', element: primitive('INT'), dimensions: '[][]' },
    },
    {
      name: 'INT[2][3]',
      raw: 'INT[2][3]',
      expected: { kind: 'list', element: primitive('INT'), dimensions: '[2][3]' },
    },
    {
      // The real llm.parquet `messages` type from DuckDB 1.5.5 DESCRIBE.
      name: 'llm.parquet messages shape',
      raw: 'STRUCT("role" VARCHAR, "content" VARCHAR, tool_calls STRUCT("name" VARCHAR, args STRUCT(city VARCHAR))[])[]',
      expected: {
        kind: 'list',
        element: {
          kind: 'struct',
          fields: [
            field('role', primitive('VARCHAR')),
            field('content', primitive('VARCHAR')),
            field('tool_calls', {
              kind: 'list',
              element: {
                kind: 'struct',
                fields: [
                  field('name', primitive('VARCHAR')),
                  field('args', {
                    kind: 'struct',
                    fields: [field('city', primitive('VARCHAR'))],
                  }),
                ],
              },
              dimensions: '[]',
            }),
          ],
        },
        dimensions: '[]',
      },
    },
    {
      // Field a is itself a list of structs (STRUCT(b VARCHAR[])[]).
      name: 'STRUCT(a STRUCT(b VARCHAR[])[])[]',
      raw: 'STRUCT(a STRUCT(b VARCHAR[])[])[]',
      expected: {
        kind: 'list',
        dimensions: '[]',
        element: {
          kind: 'struct',
          fields: [
            field('a', {
              kind: 'list',
              dimensions: '[]',
              element: {
                kind: 'struct',
                fields: [
                  field('b', { kind: 'list', element: primitive('VARCHAR'), dimensions: '[]' }),
                ],
              },
            }),
          ],
        },
      },
    },
    {
      name: 'MAP(INTEGER, INTEGER)',
      raw: 'MAP(INTEGER, INTEGER)',
      expected: {
        kind: 'map',
        key: primitive('INTEGER'),
        value: primitive('INTEGER'),
      },
    },
    {
      name: 'UNION(v VARCHAR, n INTEGER)',
      raw: 'UNION(v VARCHAR, n INTEGER)',
      expected: {
        kind: 'union',
        fields: [field('v', primitive('VARCHAR')), field('n', primitive('INTEGER'))],
      },
    },
    {
      name: 'STRUCT(x INT)[]',
      raw: 'STRUCT(x INT)[]',
      expected: {
        kind: 'list',
        element: { kind: 'struct', fields: [field('x', primitive('INT'))] },
        dimensions: '[]',
      },
    },
    {
      name: 'STRUCT()',
      raw: 'STRUCT()',
      expected: { kind: 'struct', fields: [] },
    },
  ]

  it.each(STRUCTURED_ROWS)('parses structured type $name', ({ raw, expected }) => {
    expect(parseDuckDbType(raw)).toEqual(expected)
  })
})

const DEGRADATION_ROWS: readonly { readonly input: string; readonly expected: DuckDbType }[] = [
  {
    // Well-formed but unknown identifiers become opaque leaf labels — the
    // panel can still show them; 'unknown' is reserved for grammar violations.
    input: 'WEIRD_TYPE',
    expected: primitive('WEIRD_TYPE'),
  },
  { input: '', expected: { kind: 'unknown', raw: '' } },
  { input: '   ', expected: { kind: 'unknown', raw: '   ' } },
  { input: 'STRUCT(', expected: { kind: 'unknown', raw: 'STRUCT(' } },
  { input: 'STRUCT("a" VARCHAR', expected: { kind: 'unknown', raw: 'STRUCT("a" VARCHAR' } },
  { input: 'VARCHAR]', expected: { kind: 'unknown', raw: 'VARCHAR]' } },
  { input: '(((', expected: { kind: 'unknown', raw: '(((' } },
  { input: 'STRUCT("a")', expected: { kind: 'unknown', raw: 'STRUCT("a")' } },
  {
    input: 'STRUCT(a VARCHAR b INTEGER)',
    expected: { kind: 'unknown', raw: 'STRUCT(a VARCHAR b INTEGER)' },
  },
  { input: 'STRUCT( VARCHAR)', expected: { kind: 'unknown', raw: 'STRUCT( VARCHAR)' } },
  {
    input: 'BIGINT garbage )',
    expected: { kind: 'unknown', raw: 'BIGINT garbage )' },
  },
  {
    input: 'STRUCT(a INT) extra',
    expected: { kind: 'unknown', raw: 'STRUCT(a INT) extra' },
  },
  { input: '???', expected: { kind: 'unknown', raw: '???' } },
  { input: 'INT; DROP TABLE', expected: { kind: 'unknown', raw: 'INT; DROP TABLE' } },
  { input: '$%$', expected: { kind: 'unknown', raw: '$%$' } },
  { input: 'INT@', expected: { kind: 'unknown', raw: 'INT@' } },
  { input: 'VARCHAR!', expected: { kind: 'unknown', raw: 'VARCHAR!' } },
  { input: 'a.b.c', expected: { kind: 'unknown', raw: 'a.b.c' } },
  {
    // 'STRUCT' without parens is not the grammar's struct — a leaf label is
    // a better degradation than a crash, and keeps future types displayable.
    input: 'STRUCT',
    expected: primitive('STRUCT'),
  },
]

describe('parseDuckDbType — graceful degradation (never throws)', () => {
  it.each(DEGRADATION_ROWS)('degrades or labels input "$input"', ({ input, expected }) => {
    expect(parseDuckDbType(input)).toEqual(expected)
  })
})

const FORMAT_ROWS: readonly { readonly input: string; readonly expected: string }[] = [
  { input: 'BIGINT', expected: 'BIGINT' },
  { input: 'DECIMAL(21,1)', expected: 'DECIMAL(21,1)' },
  { input: 'TIMESTAMP WITH TIME ZONE', expected: 'TIMESTAMP WITH TIME ZONE' },
  { input: 'VARCHAR[]', expected: 'VARCHAR[]' },
  { input: 'INT[2][3]', expected: 'INT[2][3]' },
  { input: 'MAP(INTEGER, INTEGER)', expected: 'MAP(INTEGER, INTEGER)' },
  { input: 'UNION(v VARCHAR, n INTEGER)', expected: 'UNION(v VARCHAR, n INTEGER)' },
  {
    input: 'STRUCT(a INT, b STRUCT(c VARCHAR[]), d STRUCT(x INT)[])',
    expected: 'STRUCT(a INT, b STRUCT(c VARCHAR[]), d STRUCT(x INT)[])',
  },
  { input: 'LIST(VARCHAR)', expected: 'VARCHAR[]' },
  { input: 'STRUCT("name" VARCHAR)', expected: 'STRUCT(name VARCHAR)' },
  { input: 'STRUCT("a b" INTEGER)', expected: 'STRUCT("a b" INTEGER)' },
  { input: 'STRUCT("c""d" VARCHAR)', expected: 'STRUCT("c""d" VARCHAR)' },
  { input: 'STRUCT(', expected: 'STRUCT(' },
]

describe('formatDuckDbType — canonical rendering', () => {
  it.each(FORMAT_ROWS)('formats "$input" as "$expected"', ({ input, expected }) => {
    expect(formatDuckDbType(parseDuckDbType(input))).toBe(expected)
  })
})
