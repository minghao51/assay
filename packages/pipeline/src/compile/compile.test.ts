// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { quoteIdentifier } from '@assay/validation'
import { canonicalNodeOrder } from '../ast.js'
import type { PipelineNode, PipelineValue, PipelineV1 } from '../ast.js'
import { parsePipeline } from '../parse.js'
import { makeTestRng } from '../property-testing.js'
import { COMPILED_TRANSFORM_OPERATIONS, compilePipeline } from './compile.js'
import type { PipelineCompilePlan } from './compile.js'
import { classifyVerbatimSql } from './sql-safety.js'

/** Build a canonically ordered pipeline from nodes. */
function pipeline(nodes: PipelineNode[]): PipelineV1 {
  return { version: 1, pipeline: 'demo', nodes: canonicalNodeOrder(nodes) }
}

function source(id: string): PipelineNode {
  return { id, type: 'source', source: { kind: 'file' } }
}

function transform(
  id: string,
  input: string,
  operation: string,
  args: Record<string, PipelineValue>,
): PipelineNode {
  return { id, type: 'transform', inputs: [input], operation: { operation, args } }
}

function okPlan(value: PipelineV1): PipelineCompilePlan {
  const result = compilePipeline(value)
  if (!result.ok) {
    throw new Error(`expected a plan, got: ${result.errors.map((error) => error.code).join(', ')}`)
  }
  return result.plan
}

function sqlOf(value: PipelineV1, nodeId: string): string {
  const entry = okPlan(value).nodes.find((node) => node.nodeId === nodeId)
  if (entry === undefined || entry.sql === null) throw new Error(`no SQL for ${nodeId}`)
  return entry.sql
}

function errorsOf(value: PipelineV1) {
  const result = compilePipeline(value)
  if (result.ok) throw new Error('expected a compile failure')
  return result.errors
}

/** The pipeline plus two sources a join node can reference. */
function joinWith(inputs: string[], args: Record<string, PipelineValue>): PipelineNode[] {
  return [
    source('a'),
    source('b'),
    { id: 'j', type: 'transform', inputs, operation: { operation: 'join', args } },
  ]
}

/** A filter transform over `raw` whose predicate list is the given value. */
function filterNodes(predicates: unknown): PipelineNode[] {
  return [
    source('raw'),
    transform('f', 'raw', 'filter', { predicates: predicates as PipelineValue }),
  ]
}

const GOLDEN = pipeline([
  source('raw'),
  transform('picked', 'raw', 'select-columns', { columns: ['id', 'name'] }),
  transform('renamed', 'picked', 'rename', { columns: { name: 'full_name' } }),
  transform('typed', 'renamed', 'cast', { columns: { amount: 'DECIMAL' } }),
  transform('filtered', 'typed', 'filter', {
    predicates: [
      { column: 'country', operator: 'equals', value: 'SG' },
      { column: 'id', operator: 'greater-than', value: 10 },
    ],
  }),
  { id: 'final', type: 'sql', inputs: ['filtered'], sql: 'SELECT * FROM filtered' },
])

const GOLDEN_SQL = {
  raw: null,
  picked: 'SELECT\n  "id",\n  "name"\nFROM "raw"',
  renamed: 'SELECT\n  * EXCLUDE ("name"),\n  "name" AS "full_name"\nFROM "picked"',
  typed: 'SELECT\n  * REPLACE (\n    CAST("amount" AS DECIMAL) AS "amount"\n  )\nFROM "renamed"',
  filtered: 'SELECT\n  *\nFROM "typed"\nWHERE ("country" = \'SG\') AND ("id" > 10)',
  final: 'SELECT * FROM filtered',
} as const

describe('compilePipeline: golden SQL pins (byte-stable)', () => {
  interface PlanShapeCase {
    readonly name: string
    readonly value: PipelineV1
    readonly order: readonly string[]
    readonly kinds: readonly string[]
    readonly relations?: Readonly<
      Record<string, { readonly relation: string; readonly quotedRelation: string }>
    >
  }

  const planShapes: readonly PlanShapeCase[] = [
    {
      name: 'emits one statement per executable node in topological order',
      value: GOLDEN,
      order: ['raw', 'picked', 'renamed', 'typed', 'filtered', 'final'],
      kinds: ['source', 'transform', 'transform', 'transform', 'transform', 'sql'],
    },
    {
      name: 'names relations by node id through quoteIdentifier (no generated names)',
      value: pipeline([
        source('raw'),
        transform('picked', 'raw', 'select-columns', { columns: ['id', 'name'] }),
      ]),
      order: ['raw', 'picked'],
      kinds: ['source', 'transform'],
      relations: { picked: { relation: 'picked', quotedRelation: '"picked"' } },
    },
  ]

  it.each(planShapes)('$name', (row) => {
    const plan = okPlan(row.value)
    expect(plan.order, row.name).toEqual(row.order)
    expect(
      plan.nodes.map((node) => node.nodeId),
      row.name,
    ).toEqual(row.order)
    expect(
      plan.nodes.map((node) => node.kind),
      row.name,
    ).toEqual(row.kinds)
    for (const [nodeId, expected] of Object.entries(row.relations ?? {})) {
      expect(
        plan.nodes.find((node) => node.nodeId === nodeId),
        `${row.name} (${nodeId})`,
      ).toMatchObject(expected)
    }
  })

  interface GoldenSqlCase {
    readonly name: string
    readonly value: PipelineV1
    readonly nodeId: string
    readonly sql: string | null
  }

  const keyOrderSql =
    'SELECT\n  * EXCLUDE ("a", "b", "c"),\n  "a" AS "x",\n  "b" AS "y",\n  "c" AS "z"\nFROM "raw"'

  const goldenSql: readonly GoldenSqlCase[] = [
    { name: 'GOLDEN raw node has no SQL', value: GOLDEN, nodeId: 'raw', sql: GOLDEN_SQL.raw },
    {
      name: 'GOLDEN select-columns SQL is byte-stable',
      value: GOLDEN,
      nodeId: 'picked',
      sql: GOLDEN_SQL.picked,
    },
    {
      name: 'GOLDEN rename SQL is byte-stable',
      value: GOLDEN,
      nodeId: 'renamed',
      sql: GOLDEN_SQL.renamed,
    },
    {
      name: 'GOLDEN cast SQL is byte-stable',
      value: GOLDEN,
      nodeId: 'typed',
      sql: GOLDEN_SQL.typed,
    },
    {
      name: 'GOLDEN filter SQL is byte-stable',
      value: GOLDEN,
      nodeId: 'filtered',
      sql: GOLDEN_SQL.filtered,
    },
    {
      name: 'GOLDEN sql node carries its verbatim body',
      value: GOLDEN,
      nodeId: 'final',
      sql: GOLDEN_SQL.final,
    },
    {
      name: 'canonicalizes argument mapping-key order (a, b, c)',
      value: pipeline([
        source('raw'),
        transform('r', 'raw', 'rename', { columns: { a: 'x', b: 'y', c: 'z' } }),
      ]),
      nodeId: 'r',
      sql: keyOrderSql,
    },
    {
      name: 'canonicalizes argument mapping-key order (c, a, b)',
      value: pipeline([
        source('raw'),
        transform('r', 'raw', 'rename', { columns: { c: 'z', a: 'x', b: 'y' } }),
      ]),
      nodeId: 'r',
      sql: keyOrderSql,
    },
  ]

  it.each(goldenSql)('$name', (row) => {
    const plan = okPlan(row.value)
    const node = plan.nodes.find((candidate) => candidate.nodeId === row.nodeId)
    expect(node?.sql, row.name).toBe(row.sql)
  })

  const determinismCases: readonly { readonly name: string; readonly value: PipelineV1 }[] = [
    { name: 'is deterministic: compiling the same AST twice is byte-identical', value: GOLDEN },
    {
      name: 'is byte-deterministic across the new ops and modes',
      value: pipeline([
        source('customers'),
        source('policies'),
        {
          id: 'joined',
          type: 'transform',
          inputs: ['customers', 'policies'],
          operation: {
            operation: 'join',
            args: { left: 'customers', right: 'policies', on: ['customer_id'] },
          },
        },
        {
          id: 'agg',
          type: 'transform',
          materialization: 'table',
          inputs: ['joined'],
          operation: {
            operation: 'aggregate',
            args: { group_by: ['customer_id'], aggregations: [{ op: 'count', as: 'n' }] },
          },
        },
        {
          id: 'ranked',
          type: 'transform',
          materialization: 'export',
          inputs: ['agg'],
          operation: {
            operation: 'window',
            args: {
              function: 'rank',
              partition_by: ['customer_id'],
              order_by: [{ column: 'n', direction: 'desc' }],
              as: 'rank',
            },
          },
        },
      ]),
    },
  ]

  it.each(determinismCases)('$name', ({ value }) => {
    const first = compilePipeline(value)
    const second = compilePipeline(value)
    expect(second).toEqual(first)
    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
  })

  it('compiles a parsed YAML document to the same plan as the AST', () => {
    const text = `version: 1
pipeline: demo
nodes:
  raw:
    type: source
    source: {kind: file}
  picked:
    type: transform
    inputs: [raw]
    operation:
      select-columns:
        columns: [id, name]
  final:
    type: sql
    inputs: [picked]
    sql: SELECT * FROM picked
`
    const parsed = parsePipeline(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(okPlan(parsed.pipeline).nodes.map((node) => node.sql)).toEqual([
      null,
      'SELECT\n  "id",\n  "name"\nFROM "raw"',
      'SELECT * FROM picked',
    ])
  })
})

describe('compilePipeline: transform vocabulary', () => {
  it('exports exactly the seven documented operations', () => {
    expect(COMPILED_TRANSFORM_OPERATIONS).toEqual([
      'select-columns',
      'rename',
      'cast',
      'filter',
      'join',
      'aggregate',
      'window',
    ])
  })

  interface FilterSqlCase {
    readonly name: string
    readonly predicate: Record<string, PipelineValue>
    readonly expected: string
  }

  const filterSql: readonly FilterSqlCase[] = [
    {
      name: 'equals string literal',
      predicate: { column: 'a', operator: 'equals', value: 'x' },
      expected: `"a" = 'x'`,
    },
    {
      name: 'not-equals string literal',
      predicate: { column: 'a', operator: 'not-equals', value: 'x' },
      expected: `"a" <> 'x'`,
    },
    {
      name: 'less-than numeric literal',
      predicate: { column: 'a', operator: 'less-than', value: 1 },
      expected: '"a" < 1',
    },
    {
      name: 'less-than-or-equal numeric literal',
      predicate: { column: 'a', operator: 'less-than-or-equal', value: 1 },
      expected: '"a" <= 1',
    },
    {
      name: 'greater-than numeric literal',
      predicate: { column: 'a', operator: 'greater-than', value: 1 },
      expected: '"a" > 1',
    },
    {
      name: 'greater-than-or-equal numeric literal',
      predicate: { column: 'a', operator: 'greater-than-or-equal', value: 1 },
      expected: '"a" >= 1',
    },
    {
      name: 'is-null',
      predicate: { column: 'a', operator: 'is-null' },
      expected: '"a" IS NULL',
    },
    {
      name: 'is-not-null',
      predicate: { column: 'a', operator: 'is-not-null' },
      expected: '"a" IS NOT NULL',
    },
    {
      name: 'in list literal',
      predicate: { column: 'a', operator: 'in', values: [1, 2] },
      expected: '"a" IN (1, 2)',
    },
    {
      name: 'not-in mixed literal list',
      predicate: { column: 'a', operator: 'not-in', values: ['x', true] },
      expected: `"a" NOT IN ('x', TRUE)`,
    },
    {
      name: 'equals boolean literal rendered through the shared helper',
      predicate: { column: 'flag', operator: 'equals', value: true },
      expected: '"flag" = TRUE',
    },
    {
      name: 'not-in multiple string literals',
      predicate: { column: 'c', operator: 'not-in', values: ['x', 'y'] },
      expected: `"c" NOT IN ('x', 'y')`,
    },
  ]

  it.each(filterSql)('$name', ({ name, predicate, expected }) => {
    const sql = sqlOf(
      pipeline([source('raw'), transform('f', 'raw', 'filter', { predicates: [predicate] })]),
      'f',
    )
    expect(sql, name).toBe(`SELECT\n  *\nFROM "raw"\nWHERE (${expected})`)
  })
})

describe('compilePipeline: argument validation', () => {
  interface RefusalCase {
    readonly name: string
    readonly nodes: PipelineNode[]
    readonly code: string
    readonly messageIncludes?: readonly string[]
  }

  const refusals: readonly RefusalCase[] = [
    {
      name: 'refuses a non-unary transform input list',
      nodes: [
        source('a'),
        source('b'),
        {
          id: 't',
          type: 'transform',
          inputs: ['a', 'b'],
          operation: { operation: 'filter', args: { predicates: [] } },
        },
      ],
      code: 'invalid-operation-args',
      messageIncludes: ['unary'],
    },
    {
      name: 'refuses duplicate select-columns',
      nodes: [source('raw'), transform('s', 'raw', 'select-columns', { columns: ['a', 'a'] })],
      code: 'invalid-operation-args',
      messageIncludes: ['duplicate'],
    },
    {
      name: 'refuses empty projections, citing the sql-node escape hatch',
      nodes: [source('raw'), transform('s', 'raw', 'select-columns', { columns: [] })],
      code: 'invalid-operation-args',
      messageIncludes: ['sql node', 'verbatim SQL with declared inputs'],
    },
    {
      name: 'refuses unexpected argument keys',
      nodes: [source('raw'), transform('f', 'raw', 'filter', { expression: "country = 'SG'" })],
      code: 'invalid-operation-args',
      messageIncludes: ['sql node'],
    },
    {
      name: 'refuses unknown cast types with a vocabulary hint',
      nodes: [source('raw'), transform('c', 'raw', 'cast', { columns: { a: 'STRIN' } })],
      code: 'invalid-cast-type',
      messageIncludes: ['VARCHAR', 'sql node', 'verbatim SQL with declared inputs'],
    },
    {
      name: 'refuses non-string cast spellings',
      nodes: [source('raw'), transform('c', 'raw', 'cast', { columns: { a: 3 } })],
      code: 'invalid-cast-type',
    },
    {
      name: 'refuses a null filter literal, citing the sql-node escape hatch',
      nodes: filterNodes([{ column: 'a', operator: 'equals', value: null }]),
      code: 'invalid-filter',
      messageIncludes: ['sql node', 'verbatim SQL with declared inputs'],
    },
    {
      name: 'refuses a value on an is-null predicate',
      nodes: filterNodes([{ column: 'a', operator: 'is-null', value: 1 }]),
      code: 'invalid-filter',
    },
    {
      name: 'refuses an unknown filter operator',
      nodes: filterNodes([{ column: 'a', operator: 'matches', value: 'x' }]),
      code: 'invalid-filter',
    },
    {
      name: 'refuses an empty in-list',
      nodes: filterNodes([{ column: 'a', operator: 'in', values: [] }]),
      code: 'invalid-filter',
    },
    {
      name: 'refuses a non-mapping predicate',
      nodes: filterNodes(['not-a-map']),
      code: 'invalid-filter',
    },
    {
      name: 'refuses a binary predicate that also carries values',
      nodes: filterNodes([{ column: 'a', operator: 'equals', value: 1, values: [1] }]),
      code: 'invalid-filter',
    },
    {
      name: 'refuses a list operator without values',
      nodes: filterNodes([{ column: 'a', operator: 'in' }]),
      code: 'invalid-filter',
    },
    {
      name: 'refuses a list operator with a null entry',
      nodes: filterNodes([{ column: 'a', operator: 'in', values: ['x', null] }]),
      code: 'invalid-filter',
    },
    {
      name: 'refuses a non-string filter operator',
      nodes: filterNodes([{ column: 'a', operator: 3 }]),
      code: 'invalid-filter',
    },
    {
      name: 'refuses a predicate without a column',
      nodes: filterNodes([{ operator: 'is-null' }]),
      code: 'invalid-filter',
    },
    {
      name: 'refuses an empty rename mapping',
      nodes: [source('raw'), transform('r', 'raw', 'rename', { columns: {} })],
      code: 'invalid-operation-args',
    },
    {
      name: 'refuses an empty cast mapping',
      nodes: [source('raw'), transform('c', 'raw', 'cast', { columns: {} })],
      code: 'invalid-operation-args',
    },
    {
      name: 'refuses a non-list projection',
      nodes: [source('raw'), transform('s', 'raw', 'select-columns', { columns: 'a' })],
      code: 'invalid-operation-args',
    },
    {
      name: 'refuses a join without exactly two inputs',
      nodes: joinWith(['a'], { left: 'a', right: 'a', on: ['id'] }),
      code: 'invalid-operation-args',
      messageIncludes: ['binary', 'sql node'],
    },
    {
      name: 'refuses an unknown operation, citing the escape hatch',
      nodes: [source('raw'), transform('j', 'raw', 'flatten', { on: 'id' })],
      code: 'unknown-operation',
      messageIncludes: ['sql node', 'select-columns'],
    },
    {
      name: 'refuses a join argument shape with the escape hatch appended',
      nodes: [
        source('a'),
        source('b'),
        {
          id: 'j',
          type: 'transform',
          inputs: ['a', 'b'],
          operation: { operation: 'join', args: { left: 'a', right: 'b', on: [] } },
        },
      ],
      code: 'invalid-operation-args',
      messageIncludes: ['sql node', 'verbatim SQL with declared inputs'],
    },
    {
      name: 'refuses an unknown aggregate op with the escape hatch appended',
      nodes: [
        source('a'),
        source('b'),
        {
          id: 'agg',
          type: 'transform',
          inputs: ['a'],
          operation: {
            operation: 'aggregate',
            args: { group_by: [], aggregations: [{ op: 'nope', column: 'x', as: 'y' }] },
          },
        },
      ],
      code: 'invalid-operation-args',
      messageIncludes: ['sql node', 'verbatim SQL with declared inputs'],
    },
    {
      name: 'refuses an aggregate sum without a column, with the escape hatch appended',
      nodes: [
        source('a'),
        source('b'),
        {
          id: 'agg2',
          type: 'transform',
          inputs: ['a'],
          operation: {
            operation: 'aggregate',
            args: { group_by: [], aggregations: [{ op: 'sum', as: 'y' }] },
          },
        },
      ],
      code: 'invalid-operation-args',
      messageIncludes: ['sql node', 'verbatim SQL with declared inputs'],
    },
    {
      name: 'refuses an unknown window function with the escape hatch appended',
      nodes: [
        source('a'),
        source('b'),
        {
          id: 'w',
          type: 'transform',
          inputs: ['a'],
          operation: {
            operation: 'window',
            args: { function: 'ntile', order_by: [{ column: 'x', direction: 'asc' }], as: 'y' },
          },
        },
      ],
      code: 'invalid-operation-args',
      messageIncludes: ['sql node', 'verbatim SQL with declared inputs'],
    },
    {
      name: 'refuses an unknown window direction with the escape hatch appended',
      nodes: [
        source('a'),
        source('b'),
        {
          id: 'w2',
          type: 'transform',
          inputs: ['a'],
          operation: {
            operation: 'window',
            args: { function: 'rank', order_by: [{ column: 'x', direction: 'sideways' }], as: 'y' },
          },
        },
      ],
      code: 'invalid-operation-args',
      messageIncludes: ['sql node', 'verbatim SQL with declared inputs'],
    },
  ]

  it.each(refusals)('$name', (row) => {
    const errors = errorsOf(pipeline(row.nodes))
    expect(errors.length, row.name).toBeGreaterThan(0)
    expect(errors[0]?.code, row.name).toBe(row.code)
    for (const text of row.messageIncludes ?? []) {
      expect(errors[0]?.message, row.name).toContain(text)
    }
  })

  it('collects independent refusals across nodes', () => {
    const errors = errorsOf(
      pipeline([
        source('raw'),
        transform('a', 'raw', 'flatten', {}),
        transform('b', 'raw', 'cast', { columns: { x: 'NOPE' } }),
      ]),
    )
    expect(errors.map((error) => error.code).sort()).toEqual([
      'invalid-cast-type',
      'unknown-operation',
    ])
  })
})

describe('compilePipeline: reserved and verbatim SQL', () => {
  const reservedClasses: readonly { readonly name: string; readonly node: PipelineNode }[] = [
    {
      name: 'refuses validate as reserved until P2',
      node: { id: 'v', type: 'validate', input: 'raw', contract: 'c.yaml' } as PipelineNode,
    },
    {
      name: 'refuses diff as reserved until P2',
      node: { id: 'd', type: 'diff', input: 'raw', against: 'raw' } as PipelineNode,
    },
    {
      name: 'refuses publish as reserved until P2',
      node: { id: 'p', type: 'publish', input: 'raw' } as PipelineNode,
    },
  ]

  it.each(reservedClasses)('$name', ({ name, node }) => {
    const errors = errorsOf(pipeline([source('raw'), node]))
    expect(errors[0]?.code, name).toBe('reserved-node-class')
    expect(errors[0]?.message, name).toContain('P2')
  })

  it('accepts a single read-only verbatim sql node and carries it verbatim', () => {
    const sql = 'WITH x AS (SELECT 1)\nSELECT * FROM x'
    const plan = okPlan(pipeline([{ id: 'q', type: 'sql', inputs: [], sql }]))
    expect(plan.nodes[0]?.sql).toBe(sql)
  })

  interface VerbatimRefusalCase {
    readonly name: string
    readonly sql: string
    readonly messageExcludes?: readonly string[]
  }

  const verbatimRefusals: readonly VerbatimRefusalCase[] = [
    {
      name: 'refuses a multi-statement verbatim sql body',
      sql: 'SELECT 1; DROP TABLE t',
    },
    {
      // Value-free: the message never echoes the SQL or the forbidden keyword.
      name: 'refuses a verbatim sql body with a forbidden keyword',
      sql: 'WITH x AS (DELETE FROM t RETURNING 1) SELECT * FROM x',
      messageExcludes: ['DELETE'],
    },
  ]

  it.each(verbatimRefusals)('$name', (row) => {
    const errors = errorsOf(pipeline([{ id: 'q', type: 'sql', inputs: [], sql: row.sql }]))
    expect(errors[0]?.code, row.name).toBe('invalid-sql')
    for (const text of row.messageExcludes ?? []) {
      expect(errors[0]?.message, row.name).not.toContain(text)
    }
  })
})

describe('compilePipeline: injection safety for hostile identifiers', () => {
  interface SqlCase {
    readonly name: string
    readonly nodes: PipelineNode[]
    readonly nodeId: string
    readonly sql: string
  }

  const hostileSql: readonly SqlCase[] = [
    {
      name: 'quotes hostile column names through the shared helper',
      nodes: [
        source('raw'),
        transform('s', 'raw', 'select-columns', { columns: ['a" ; DROP TABLE t; --'] }),
      ],
      nodeId: 's',
      sql: `SELECT\n  "a"" ; DROP TABLE t; --"\nFROM "raw"`,
    },
    {
      name: 'quotes hostile relation ids and filter columns',
      nodes: [
        { id: 'weird "quoted" key', type: 'source', source: { kind: 'file' } },
        transform('f', 'weird "quoted" key', 'filter', {
          predicates: [{ column: 'c" ; DROP', operator: 'equals', value: "o'brien" }],
        }),
      ],
      nodeId: 'f',
      sql: `SELECT\n  *\nFROM "weird ""quoted"" key"\nWHERE ("c"" ; DROP" = 'o''brien')`,
    },
    {
      name: 'quotes hostile join refs and columns',
      nodes: [
        { id: 'l"', type: 'source', source: { kind: 'file' } },
        { id: 'r"', type: 'source', source: { kind: 'file' } },
        {
          id: 'j',
          type: 'transform',
          inputs: ['l"', 'r"'],
          operation: {
            operation: 'join',
            args: { left: 'l"', right: 'r"', on: ['a" ; DROP TABLE t; --'] },
          },
        },
      ],
      nodeId: 'j',
      sql: 'SELECT\n  *\nFROM "l"""\nINNER JOIN "r""" USING ("a"" ; DROP TABLE t; --")',
    },
    {
      name: 'quotes hostile aggregate columns and aliases',
      nodes: [
        source('raw'),
        transform('agg', 'raw', 'aggregate', {
          group_by: ['g"'],
          aggregations: [{ op: 'sum', column: 'c" ; DROP', as: 'x"' }],
        }),
      ],
      nodeId: 'agg',
      sql: 'SELECT\n  "g""",\n  SUM("c"" ; DROP") AS "x"""\nFROM "raw"\nGROUP BY "g"""',
    },
    {
      name: 'quotes hostile window partitions, order columns, and aliases',
      nodes: [
        source('raw'),
        transform('w', 'raw', 'window', {
          function: 'rank',
          partition_by: ['p"'],
          order_by: [{ column: 'o"', direction: 'desc' }],
          as: 'w"',
        }),
      ],
      nodeId: 'w',
      sql: 'SELECT\n  *,\n  RANK() OVER (PARTITION BY "p""" ORDER BY "o""" DESC) AS "w"""\nFROM "raw"',
    },
  ]

  it.each(hostileSql)('$name', (row) => {
    expect(sqlOf(pipeline(row.nodes), row.nodeId), row.name).toBe(row.sql)
  })
})

describe('compilePipeline: validated input and totality', () => {
  const cycleA: PipelineNode = {
    id: 'a',
    type: 'transform',
    inputs: ['b'],
    operation: { operation: 'filter', args: { predicates: [] } },
  }
  const cycleB: PipelineNode = {
    id: 'b',
    type: 'transform',
    inputs: ['a'],
    operation: { operation: 'filter', args: { predicates: [] } },
  }

  const dagCases: readonly {
    readonly name: string
    readonly nodes: PipelineNode[]
    readonly code: string
  }[] = [
    {
      name: 'reports unresolved references through DAG validation instead of emitting SQL',
      nodes: [transform('t', 'missing', 'select-columns', { columns: ['a'] })],
      code: 'unresolved-reference',
    },
    {
      name: 'reports a cycle through DAG validation',
      nodes: [cycleA, cycleB],
      code: 'cycle',
    },
  ]

  it.each(dagCases)('$name', ({ name, nodes, code }) => {
    expect(errorsOf(pipeline(nodes))[0]?.code, name).toBe(code)
  })

  const hostileCastValue = {
    version: 1,
    pipeline: 'demo',
    nodes: [
      {
        get id(): string {
          throw new Error('boom')
        },
        type: 'source',
        source: { kind: 'file' },
      },
    ],
  } as unknown as PipelineV1

  const defensiveBackstops: readonly {
    readonly name: string
    readonly value: PipelineV1
    readonly code: string
  }[] = [
    {
      name: 'never throws on a hostile value behind a cast',
      value: hostileCastValue,
      code: 'invalid-node',
    },
    {
      name: 'refuses a node type outside the class vocabulary (defensive)',
      value: pipeline([
        { id: 'x', type: 'mystery', source: { kind: 'file' } } as unknown as PipelineNode,
      ]),
      code: 'invalid-node',
    },
  ]

  it.each(defensiveBackstops)('$name', (row) => {
    let result: ReturnType<typeof compilePipeline> | undefined
    expect(() => {
      result = compilePipeline(row.value)
    }, row.name).not.toThrow()
    expect(result?.ok, row.name).toBe(false)
    if (result !== undefined && !result.ok) {
      expect(result.errors[0]?.code, row.name).toBe(row.code)
    }
  })
})

describe('compilePipeline: materialization → local statements (p2-3; ADR 0033)', () => {
  /** A `raw` source plus one `out` transform declaring the given mode. */
  function materializedNode(materialization: unknown): PipelineNode {
    return {
      id: 'out',
      type: 'transform',
      inputs: ['raw'],
      operation: { operation: 'select-columns', args: { columns: ['id'] } },
      ...(materialization !== undefined ? { materialization } : {}),
    } as unknown as PipelineNode
  }

  function dataNodes(materialization: unknown): PipelineNode[] {
    return [source('raw'), materializedNode(materialization)]
  }

  interface StatementCase {
    readonly name: string
    readonly nodes: PipelineNode[]
    readonly nodeId: string
    readonly expected: {
      readonly materialization: string
      readonly statement: string | null
      readonly statementKind: string
      readonly sql?: string
    }
  }

  const statements: readonly StatementCase[] = [
    {
      name: 'maps view (the absent default) to CREATE OR REPLACE VIEW',
      nodes: dataNodes(undefined),
      nodeId: 'out',
      expected: {
        materialization: 'view',
        statement: 'CREATE OR REPLACE VIEW "out" AS SELECT\n  "id"\nFROM "raw"',
        statementKind: 'view',
        sql: 'SELECT\n  "id"\nFROM "raw"',
      },
    },
    {
      name: 'maps an explicit view to CREATE OR REPLACE VIEW',
      nodes: dataNodes('view'),
      nodeId: 'out',
      expected: {
        materialization: 'view',
        statement: 'CREATE OR REPLACE VIEW "out" AS SELECT\n  "id"\nFROM "raw"',
        statementKind: 'view',
        sql: 'SELECT\n  "id"\nFROM "raw"',
      },
    },
    {
      name: 'maps ephemeral to the view mechanism (DuckDB views are lazy/session-bound)',
      nodes: dataNodes('ephemeral'),
      nodeId: 'out',
      expected: {
        materialization: 'ephemeral',
        statement: 'CREATE OR REPLACE VIEW "out" AS SELECT\n  "id"\nFROM "raw"',
        statementKind: 'view',
      },
    },
    {
      name: 'maps table to CREATE OR REPLACE TABLE AS',
      nodes: dataNodes('table'),
      nodeId: 'out',
      expected: {
        materialization: 'table',
        statement: 'CREATE OR REPLACE TABLE "out" AS SELECT\n  "id"\nFROM "raw"',
        statementKind: 'table',
      },
    },
    {
      name: 'maps export to a deterministic COPY with the pinned Parquet options',
      nodes: dataNodes('export'),
      nodeId: 'out',
      expected: {
        materialization: 'export',
        statement:
          'COPY (SELECT\n  "id"\nFROM "raw") TO \'assay-exports/assay-export-out.parquet\' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 122880)',
        statementKind: 'export',
      },
    },
    {
      name: 'leaves a source statement-free but carries its effective mode',
      nodes: [source('raw')],
      nodeId: 'raw',
      expected: { materialization: 'view', statement: null, statementKind: 'source' },
    },
  ]

  it.each(statements)('$name', (row) => {
    const plan = okPlan(pipeline(row.nodes))
    const node = plan.nodes.find((candidate) => candidate.nodeId === row.nodeId)
    expect(node, row.name).toMatchObject(row.expected)
  })

  interface MaterializationRefusalCase {
    readonly name: string
    readonly nodes: PipelineNode[]
    readonly messageIncludes?: readonly string[]
    readonly messageExcludes?: readonly string[]
  }

  const refusals: readonly MaterializationRefusalCase[] = [
    {
      name: 'refuses cache with a typed, value-free refusal citing ADR 0033',
      nodes: dataNodes('cache'),
      messageIncludes: ['ADR 0033', 'cache'],
      messageExcludes: ['SELECT'],
    },
    {
      name: 'refuses incremental with a typed, value-free refusal citing ADR 0033',
      nodes: dataNodes('incremental'),
      messageIncludes: ['ADR 0033', 'incremental'],
      messageExcludes: ['SELECT'],
    },
    {
      name: 'refuses publish with a typed, value-free refusal citing ADR 0033',
      nodes: dataNodes('publish'),
      messageIncludes: ['ADR 0033', 'publish'],
      messageExcludes: ['SELECT'],
    },
    {
      name: 'refuses an unrecognized mode spelling programmatically (defensive)',
      nodes: dataNodes('CACHE'),
      messageIncludes: ['ephemeral'],
    },
    {
      name: 'applies the refusal to a source node too',
      nodes: [
        {
          id: 'raw',
          type: 'source',
          materialization: 'incremental',
          source: { kind: 'file' },
        } as unknown as PipelineNode,
      ],
    },
  ]

  it.each(refusals)('$name', (row) => {
    const errors = errorsOf(pipeline(row.nodes))
    expect(errors, row.name).toHaveLength(1)
    expect(errors[0]?.code, row.name).toBe('unsupported-materialization')
    for (const text of row.messageIncludes ?? []) {
      expect(errors[0]?.message, row.name).toContain(text)
    }
    for (const text of row.messageExcludes ?? []) {
      expect(errors[0]?.message, row.name).not.toContain(text)
    }
  })
})

describe('compilePipeline: join / aggregate / window golden SQL', () => {
  interface NewOpSqlCase {
    readonly name: string
    readonly nodes: PipelineNode[]
    readonly nodeId: string
    readonly sql: string
  }

  const newOpSql: readonly NewOpSqlCase[] = [
    {
      name: 'compiles an inner join as USING over the two inputs',
      nodes: [
        source('customers'),
        source('policies'),
        {
          id: 'joined',
          type: 'transform',
          inputs: ['customers', 'policies'],
          operation: {
            operation: 'join',
            args: { left: 'customers', right: 'policies', on: ['customer_id'] },
          },
        },
      ],
      nodeId: 'joined',
      sql: 'SELECT\n  *\nFROM "customers"\nINNER JOIN "policies" USING ("customer_id")',
    },
    {
      name: 'honours the declared left/right order and multi-column USING keys',
      nodes: [
        source('customers'),
        source('policies'),
        {
          id: 'joined',
          type: 'transform',
          inputs: ['customers', 'policies'],
          operation: {
            operation: 'join',
            args: { left: 'policies', right: 'customers', on: ['a', 'b'] },
          },
        },
      ],
      nodeId: 'joined',
      sql: 'SELECT\n  *\nFROM "policies"\nINNER JOIN "customers" USING ("a", "b")',
    },
    {
      name: 'compiles a grouped aggregate with SUM and COUNT(*)',
      nodes: [
        source('raw'),
        transform('agg', 'raw', 'aggregate', {
          group_by: ['country'],
          aggregations: [
            { op: 'sum', column: 'income', as: 'total' },
            { op: 'count', as: 'n' },
          ],
        }),
      ],
      nodeId: 'agg',
      sql: 'SELECT\n  "country",\n  SUM("income") AS "total",\n  COUNT(*) AS "n"\nFROM "raw"\nGROUP BY "country"',
    },
    {
      name: 'compiles a global aggregate when group_by is empty',
      nodes: [
        source('raw'),
        transform('agg', 'raw', 'aggregate', {
          group_by: [],
          aggregations: [{ op: 'avg', column: 'x', as: 'mean' }],
        }),
      ],
      nodeId: 'agg',
      sql: 'SELECT\n  AVG("x") AS "mean"\nFROM "raw"',
    },
    {
      name: 'compiles a window function with partition and ordered terms',
      nodes: [
        source('raw'),
        transform('w', 'raw', 'window', {
          function: 'row_number',
          partition_by: ['country'],
          order_by: [
            { column: 'income', direction: 'desc' },
            { column: 'id', direction: 'asc' },
          ],
          as: 'rank',
        }),
      ],
      nodeId: 'w',
      sql: 'SELECT\n  *,\n  ROW_NUMBER() OVER (PARTITION BY "country" ORDER BY "income" DESC, "id" ASC) AS "rank"\nFROM "raw"',
    },
    {
      name: 'compiles a window function without a partition',
      nodes: [
        source('raw'),
        transform('w', 'raw', 'window', {
          function: 'dense_rank',
          order_by: [{ column: 'id', direction: 'asc' }],
          as: 'dr',
        }),
      ],
      nodeId: 'w',
      sql: 'SELECT\n  *,\n  DENSE_RANK() OVER (ORDER BY "id" ASC) AS "dr"\nFROM "raw"',
    },
  ]

  it.each(newOpSql)('$name', (row) => {
    expect(sqlOf(pipeline(row.nodes), row.nodeId), row.name).toBe(row.sql)
  })
})

describe('compilePipeline: new-op malformed arguments cite the escape hatch', () => {
  const aggNodes = (args: PipelineValue): PipelineNode[] => [
    source('raw'),
    transform('agg', 'raw', 'aggregate', args as Record<string, PipelineValue>),
  ]
  const windowNodes = (args: PipelineValue): PipelineNode[] => [
    source('raw'),
    transform('w', 'raw', 'window', args as Record<string, PipelineValue>),
  ]

  const malformed: readonly { readonly name: string; readonly nodes: PipelineNode[] }[] = [
    {
      name: 'aggregate group_by is not a list',
      nodes: aggNodes({ group_by: 'x', aggregations: [{ op: 'sum', column: 'c', as: 'a' }] }),
    },
    {
      name: 'aggregate aggregations is not a list',
      nodes: aggNodes({ group_by: [], aggregations: 'nope' }),
    },
    {
      name: 'aggregate aggregation entry is not a mapping',
      nodes: aggNodes({ group_by: [], aggregations: ['nope'] }),
    },
    {
      name: 'aggregate output aliases collide',
      nodes: aggNodes({
        group_by: [],
        aggregations: [
          { op: 'sum', column: 'c', as: 'a' },
          { op: 'max', column: 'c', as: 'a' },
        ],
      }),
    },
    {
      name: 'aggregate sum is missing its column',
      nodes: aggNodes({ group_by: [], aggregations: [{ op: 'sum', as: 'a' }] }),
    },
    {
      name: 'aggregate group_by repeats a column',
      nodes: aggNodes({ group_by: ['a', 'a'], aggregations: [{ op: 'count', as: 'n' }] }),
    },
    {
      name: 'aggregate column is empty',
      nodes: aggNodes({ group_by: [], aggregations: [{ op: 'sum', column: '', as: 'a' }] }),
    },
    {
      name: 'aggregate alias is empty',
      nodes: aggNodes({ group_by: [], aggregations: [{ op: 'sum', column: 'c', as: '' }] }),
    },
    {
      name: 'aggregate aggregation carries an extra key',
      nodes: aggNodes({
        group_by: [],
        aggregations: [{ op: 'sum', column: 'c', as: 'a', extra: 1 }],
      }),
    },
    {
      name: 'aggregate aggregation is missing its alias',
      nodes: aggNodes({ group_by: [], aggregations: [{ op: 'sum', column: 'c' }] }),
    },
    {
      name: 'aggregate group_by entry is not a string',
      nodes: aggNodes({ group_by: [3], aggregations: [{ op: 'count', as: 'n' }] }),
    },
    {
      name: 'window order_by is not a list',
      nodes: windowNodes({ function: 'rank', order_by: 'x', as: 'r' }),
    },
    {
      name: 'window order_by is empty',
      nodes: windowNodes({ function: 'rank', order_by: [], as: 'r' }),
    },
    {
      name: 'window order_by entry is not a mapping',
      nodes: windowNodes({ function: 'rank', order_by: ['nope'], as: 'r' }),
    },
    {
      name: 'window order_by entry is an empty mapping',
      nodes: windowNodes({ function: 'rank', order_by: [{}], as: 'r' }),
    },
    {
      name: 'window order_by entry is missing its direction',
      nodes: windowNodes({ function: 'rank', order_by: [{ column: 'a' }], as: 'r' }),
    },
    {
      name: 'window order_by repeats a column',
      nodes: windowNodes({
        function: 'rank',
        order_by: [
          { column: 'a', direction: 'asc' },
          { column: 'a', direction: 'desc' },
        ],
        as: 'r',
      }),
    },
    {
      name: 'window order_by entry carries an extra key',
      nodes: windowNodes({
        function: 'rank',
        order_by: [{ column: 'a', direction: 'asc', extra: 1 }],
        as: 'r',
      }),
    },
    {
      name: 'window alias is empty',
      nodes: windowNodes({
        function: 'rank',
        order_by: [{ column: 'a', direction: 'asc' }],
        as: '',
      }),
    },
    {
      name: 'window partition_by is empty',
      nodes: windowNodes({
        function: 'rank',
        order_by: [{ column: 'a', direction: 'asc' }],
        partition_by: [],
        as: 'r',
      }),
    },
    {
      name: 'window partition_by repeats a column',
      nodes: windowNodes({
        function: 'rank',
        order_by: [{ column: 'a', direction: 'asc' }],
        partition_by: ['p', 'p'],
        as: 'r',
      }),
    },
    {
      name: 'window carries an extra key',
      nodes: windowNodes({
        function: 'rank',
        order_by: [{ column: 'a', direction: 'asc' }],
        as: 'r',
        extra: 1,
      }),
    },
    {
      name: 'join is missing its left input name',
      nodes: joinWith(['a', 'b'], { right: 'b', on: ['id'] }),
    },
    {
      name: 'join is missing its right input name',
      nodes: joinWith(['a', 'b'], { left: 'a', on: ['id'] }),
    },
    {
      name: 'join on is not a list',
      nodes: joinWith(['a', 'b'], { left: 'a', right: 'b', on: 'id' }),
    },
    {
      name: 'join on is empty',
      nodes: joinWith(['a', 'b'], { left: 'a', right: 'b', on: [] }),
    },
    {
      name: 'join carries an extra key',
      nodes: joinWith(['a', 'b'], { left: 'a', right: 'b', on: ['id'], extra: 1 }),
    },
    {
      name: 'join on entry is not a string',
      nodes: joinWith(['a', 'b'], { left: 'a', right: 'b', on: [3] }),
    },
    {
      name: 'join left/right do not name the node inputs',
      nodes: joinWith(['a', 'b'], { left: 'c', right: 'b', on: ['id'] }),
    },
    {
      name: 'join left and right are equal',
      nodes: joinWith(['a', 'b'], { left: 'a', right: 'a', on: ['id'] }),
    },
  ]

  it.each(malformed)('$name', ({ name, nodes }) => {
    const errors = errorsOf(pipeline(nodes))
    expect(errors.length, name).toBeGreaterThan(0)
    expect(
      errors.every((error) => error.code === 'invalid-operation-args'),
      name,
    ).toBe(true)
  })
})

describe('compilePipeline: export stems encode hostile node ids', () => {
  interface ExportStemCase {
    readonly name: string
    readonly id: string
    readonly statementContains: string
    readonly statement?: string
    readonly statementNotContains?: string
  }

  const exportStems: readonly ExportStemCase[] = [
    {
      name: 'encodes a traversal-shaped node id into a path-safe export stem',
      id: '../escape',
      statement:
        'COPY (SELECT\n  "id"\nFROM "raw") TO \'assay-exports/assay-export-~002e~002e~002fescape.parquet\' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 122880)',
      statementContains: 'assay-exports/assay-export-~002e~002e~002fescape.parquet',
      statementNotContains: "'../",
    },
    {
      name: 'keeps a single quote out of the export destination string',
      id: "o'brien",
      statementContains: "'assay-exports/assay-export-o~0027brien.parquet'",
    },
  ]

  it.each(exportStems)('$name', (row) => {
    const plan = okPlan(
      pipeline([
        source('raw'),
        {
          id: row.id,
          type: 'transform',
          materialization: 'export',
          inputs: ['raw'],
          operation: { operation: 'select-columns', args: { columns: ['id'] } },
        },
      ]),
    )
    const node = plan.nodes.find((candidate) => candidate.nodeId === row.id)
    expect(node?.statement, row.name).toContain(row.statementContains)
    if (row.statement !== undefined) expect(node?.statement, row.name).toBe(row.statement)
    if (row.statementNotContains !== undefined) {
      expect(node?.statement, row.name).not.toContain(row.statementNotContains)
    }
  })
})

describe('compilePipeline: property — generated ops stay quoted, classified, and deterministic', () => {
  const HOSTILE = ['a', 'a"b', "a'b", 'a b', '\u00fcn\u00ef', '../x', '1', 'a.b']

  it('holds for 240 seeded unary pipelines (seed 20261003)', () => {
    const rng = makeTestRng(20261003)
    for (let i = 0; i < 240; i++) {
      const column = rng.pick(HOSTILE)
      const alias = `out_${String(i)}`
      const templates: readonly (readonly [string, Record<string, PipelineValue>])[] = [
        ['filter', { predicates: [{ column, operator: 'equals', value: 'x' }] }],
        ['select-columns', { columns: [column] }],
        ['rename', { columns: { [column]: alias } }],
        ['aggregate', { group_by: [column], aggregations: [{ op: 'sum', column, as: alias }] }],
        ['window', { function: 'rank', order_by: [{ column, direction: 'desc' }], as: alias }],
      ]
      const [name, args] = rng.pick(templates) as readonly [string, Record<string, PipelineValue>]
      const value = pipeline([source('raw'), transform('t', 'raw', name, args)])
      const first = compilePipeline(value)
      const second = compilePipeline(value)
      expect(first.ok, `${name} ${column}`).toBe(true)
      if (!first.ok) continue
      expect(JSON.stringify(second), `${name} ${column}`).toBe(JSON.stringify(first))
      const entry = first.plan.nodes.find((node) => node.nodeId === 't')
      if (entry === undefined || entry.sql === null) throw new Error('missing compiled sql')
      expect(classifyVerbatimSql(entry.sql).ok, name).toBe(true)
      expect(entry.sql, name).toContain(quoteIdentifier(column))
    }
  })

  it('holds for 120 seeded joins (seed 20261004)', () => {
    const rng = makeTestRng(20261004)
    for (let i = 0; i < 120; i++) {
      const left = rng.pick(HOSTILE)
      const right = rng.pick(HOSTILE.filter((candidate) => candidate !== left))
      const on = rng.pick(HOSTILE)
      const value = pipeline([
        { id: left, type: 'source', source: { kind: 'file' } },
        { id: right, type: 'source', source: { kind: 'file' } },
        {
          id: 'joined',
          type: 'transform',
          inputs: [left, right],
          operation: { operation: 'join', args: { left, right, on: [on] } },
        },
      ])
      const first = compilePipeline(value)
      expect(first.ok, `${left} | ${right} | ${on}`).toBe(true)
      if (!first.ok) continue
      const entry = first.plan.nodes.find((node) => node.nodeId === 'joined')
      if (entry?.sql == null) throw new Error('missing join sql')
      expect(entry.sql).toContain(quoteIdentifier(left))
      expect(entry.sql).toContain(quoteIdentifier(right))
      expect(entry.sql).toContain(quoteIdentifier(on))
      expect(classifyVerbatimSql(entry.sql).ok).toBe(true)
    }
  })
})
