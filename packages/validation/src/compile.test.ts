// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { ColumnRuleSet, ContractV1 } from '@assay/contracts'
import { compileContract, DEFAULT_SAMPLE_LIMIT } from './compile'
import type { CompileOptions } from './compile'
import { describeBindingError } from './errors'
import type { BindingError, BindingErrorCode } from './errors'

/**
 * Binding-error pins (m5-1): every rejection class with its code,
 * attribution (path/ruleId/column) and message substance, plus the
 * collect-all-errors and no-silent-skips guarantees. The errors are the
 * surface m5-2/m5-4 render; their text is pinned for substance (stable
 * fragments), the structured fields for exactness.
 */

const BASE_SCHEMA = [
  { name: 'id', type: 'BIGINT' },
  { name: 'name', type: 'VARCHAR' },
  { name: 'flag', type: 'BOOLEAN' },
  { name: 'amount', type: 'DECIMAL(10,2)' },
]

function contractOf(
  columns: readonly ColumnRuleSet[],
  dataset?: ContractV1['dataset'],
): ContractV1 {
  return {
    format: 'v1',
    metadata: { name: 'pin', version: 1 },
    columns,
    ...(dataset !== undefined ? { dataset } : {}),
  }
}

/** Compile one column rule set against the base schema (or a custom one). */
function compileOne(
  column: ColumnRuleSet,
  schema: readonly { name: string; type: string }[] = BASE_SCHEMA,
  dataset?: ContractV1['dataset'],
): ReturnType<typeof compileContract> {
  return compileContract(contractOf([column], dataset), schema, { relation: 't1' })
}

/** Cast a valid-typed rule into a deliberately malformed one (caller-bug surface). */
function broken(column: Record<string, unknown>): ColumnRuleSet {
  return column as unknown as ColumnRuleSet
}

function firstError(result: ReturnType<typeof compileContract>): BindingError {
  expect(result.ok).toBe(false)
  if (result.ok) throw new Error('expected failure')
  expect(result.errors.length).toBeGreaterThanOrEqual(1)
  return result.errors[0] as BindingError
}

describe('missing-column — attribution, hint, case sensitivity', () => {
  const AMBIGUOUS_SCHEMA = [
    { name: 'id', type: 'BIGINT' },
    { name: 'ID', type: 'VARCHAR' },
  ]
  const CASES: readonly {
    readonly label: string
    readonly column: ColumnRuleSet
    readonly schema: readonly { name: string; type: string }[]
    readonly hint: string | null
    readonly binds: boolean
  }[] = [
    {
      label: 'rejects a rule addressing an absent column with full attribution',
      column: { name: 'user_id', required: true },
      schema: BASE_SCHEMA,
      hint: null,
      binds: false,
    },
    {
      label: 'suggests the single case-insensitive candidate',
      column: { name: 'ID', required: true },
      schema: BASE_SCHEMA,
      hint: "did you mean 'id'?",
      binds: false,
    },
    {
      label: 'stays silent on ambiguous case-insensitive candidates',
      column: { name: 'Id', required: true },
      schema: AMBIGUOUS_SCHEMA,
      hint: null,
      binds: false,
    },
    {
      label: 'offers no suggestion when nothing matches case-insensitively',
      column: { name: 'zzz', required: true },
      schema: BASE_SCHEMA,
      hint: null,
      binds: false,
    },
    {
      label: 'binds exactly and case-sensitively when the name matches',
      column: { name: 'id', required: true },
      schema: BASE_SCHEMA,
      hint: null,
      binds: true,
    },
  ]

  it.each(CASES)('$label', ({ column, schema, hint, binds }) => {
    if (binds) {
      expect(compileOne(column, schema).ok).toBe(true)
      return
    }
    const error = firstError(compileOne(column, schema))
    expect(error.code).toBe('missing-column')
    expect(error.path).toBe('columns[0].required')
    expect(error.ruleId).toBe('columns[0].required')
    expect(error.column).toBe(column.name)
    expect(error.message).toContain(`'${column.name}'`)
    expect(error.message).toContain('does not exist in the target schema')
    expect(error.message).toContain('case-sensitive')
    if (hint === null) {
      expect(error.message).not.toContain('did you mean')
    } else {
      expect(error.message).toContain(hint)
    }
  })
})

describe('rule-not-applicable — the documented applicability matrix', () => {
  /** Static rule-key → canonical path-segment map (the contract vocabulary). */
  const CANONICAL_KEY = {
    type: 'type',
    required: 'required',
    unique: 'unique',
    min: 'min',
    max: 'max',
    allowedValues: 'allowed-values',
    regex: 'regex',
    maxNullShare: 'max-null-share',
    minDistinctShare: 'min-distinct-share',
  } as const

  function expectNotApplicable(
    column: ColumnRuleSet,
    ruleField: keyof typeof CANONICAL_KEY,
    fragments: readonly string[],
    schema: readonly { name: string; type: string }[] = BASE_SCHEMA,
  ): void {
    const error = firstError(compileOne(column, schema))
    expect(error.code).toBe('rule-not-applicable')
    expect(error.path).toBe(`columns[0].${CANONICAL_KEY[ruleField]}`)
    expect(error.column).toBe(column.name)
    for (const fragment of fragments) {
      expect(error.message).toContain(fragment)
    }
    expect(error.message).toContain(`column '${String(column.name)}'`)
  }

  const NOT_APPLICABLE_CASES: readonly {
    readonly label: string
    readonly column: ColumnRuleSet
    readonly ruleField: keyof typeof CANONICAL_KEY
    readonly fragments: readonly string[]
    readonly schema?: readonly { name: string; type: string }[]
  }[] = [
    {
      label: 'rejects min on a textual column',
      column: { name: 'name', min: 0 },
      ruleField: 'min',
      fragments: ['min/max bounds require a numeric column'],
    },
    {
      label: 'rejects max on a boolean column',
      column: { name: 'flag', max: 5 },
      ruleField: 'max',
      fragments: ['require a numeric column'],
    },
    {
      label: 'rejects regex on a numeric column (naming the engine type and family)',
      column: { name: 'id', regex: '^\\d+$' },
      ruleField: 'regex',
      fragments: ['regex requires a textual (VARCHAR) column', "'BIGINT'", "'numeric'"],
    },
    {
      label: 'rejects allowed-values on a temporal column',
      column: { name: 'day', allowedValues: ['MON', 'TUE'] },
      ruleField: 'allowedValues',
      fragments: ['applies only to numeric, textual or boolean columns'],
      schema: [...BASE_SCHEMA, { name: 'day', type: 'DATE' }],
    },
    {
      label: 'rejects unique on a JSON column (textual equality would be approximate)',
      column: { name: 'doc', unique: true },
      ruleField: 'unique',
      fragments: ['JSON equality is textual'],
      schema: [...BASE_SCHEMA, { name: 'doc', type: 'JSON' }],
    },
    {
      label: 'rejects cross-kind allowed-values entries (would fail or coerce at execution)',
      column: { name: 'id', allowedValues: ['US'] },
      ruleField: 'allowedValues',
      fragments: ['entry 0 is a string', "'BIGINT'", 'numeric columns bind only number literals'],
    },
    {
      label: 'rejects number entries on textual columns, naming the first offending entry',
      column: { name: 'name', allowedValues: ['ok', 5] },
      ruleField: 'allowedValues',
      fragments: ['entry 1 is a number', "'VARCHAR'", 'textual columns bind only string literals'],
    },
    {
      label: 'rejects boolean entries on textual columns',
      column: { name: 'name', allowedValues: [true] },
      ruleField: 'allowedValues',
      fragments: ['entry 0 is a boolean'],
    },
    {
      label: 'rejects string entries on boolean columns',
      column: { name: 'flag', allowedValues: ['TRUE'] },
      ruleField: 'allowedValues',
      fragments: ['boolean columns bind only boolean literals'],
    },
  ]

  it.each(NOT_APPLICABLE_CASES)('$label', ({ column, ruleField, fragments, schema }) => {
    expectNotApplicable(column, ruleField, fragments, schema)
  })

  it('binds a rule on a column spelled like a plan alias (no reserved names)', () => {
    // DuckDB identifiers are case-insensitive even when quoted, so no name
    // is unreachable by a dataset column; the compiled SQL is collision-
    // free by construction (range-qualified source references; derived
    // tables expose only reserved aliases — see plan.ts). Exact-case and
    // case-variant spellings all bind; the DuckDB agreement suite proves
    // they *execute* correctly.
    for (const name of ['assay_row_ordinal', 'ASSAY_ROW_ORDINAL', 'assay_occurrences']) {
      const schema = [{ name, type: 'BIGINT' }]
      const result = compileContract(
        contractOf([{ name, required: true, unique: true, type: 'BIGINT' }]),
        schema,
        { relation: 't1' },
      )
      expect(result.ok, name).toBe(true)
      if (result.ok) {
        for (const rule of result.plan.rules) {
          if (rule.kind === 'declared-type') continue // a row-count fact never references the column
          // The source column is read range-qualified. (A negative bare-name
          // regex is meaningless when the dataset column is *spelled* like a
          // plan alias — the bare occurrences are then the plan's own derived
          // aliases; correctness is pinned by execution in the DuckDB
          // agreement suite.)
          expect(rule.sql).toContain(`"src"."${name}"`)
        }
      }
    }
  })

  it('binds kind-consistent allowed-values on every family (incl. the degenerate empty list)', () => {
    expect(compileOne({ name: 'id', allowedValues: [1, 2] }).ok).toBe(true)
    expect(compileOne({ name: 'name', allowedValues: ['US'] }).ok).toBe(true)
    expect(compileOne({ name: 'flag', allowedValues: [true, false] }).ok).toBe(true)
    for (const name of ['id', 'name', 'flag']) {
      const result = compileOne({ name, allowedValues: [] })
      expect(result.ok).toBe(true)
      if (result.ok) {
        // the documented degenerate semantics: every non-NULL value fails.
        // The predicate is a plain NULL test — never an empty `NOT IN ()`
        // (which would be a syntax error at execution).
        expect(result.plan.rules[0]?.sql).toContain('WHERE ("assay_value" IS NOT NULL)')
        expect(result.plan.rules[0]?.sql).not.toContain('NOT IN')
        expect(result.plan.summarySql).toContain(`WHERE ("src"."${name}" IS NOT NULL)`)
        expect(result.plan.summarySql).not.toContain('NOT IN')
      }
    }
  })
})

describe('unknown-column-type — unclassifiable engine spellings reject honestly', () => {
  function expectUnknownType(column: ColumnRuleSet, type: string, description: string): void {
    const schema = [{ name: column.name, type }]
    const error = firstError(compileOne(column, schema))
    expect(error.code).toBe('unknown-column-type')
    expect(error.column).toBe(column.name)
    expect(error.message).toContain(description)
    expect(error.message).toContain('only flat scalar engine types are bindable in v1')
  }

  const UNKNOWN_TYPE_CASES: readonly {
    readonly label: string
    readonly column: ColumnRuleSet
    readonly type: string
    readonly description: string
  }[] = [
    {
      label: 'rejects min on an array column',
      column: { name: 'xs', min: 0 },
      type: 'INTEGER[]',
      description: "array type 'INTEGER[]'",
    },
    {
      label: 'rejects regex on a nested column',
      column: { name: 's', regex: 'a' },
      type: 'STRUCT(a INTEGER)',
      description: "nested type 'STRUCT(a INTEGER)'",
    },
    {
      label: 'rejects min on an unknown spelling',
      column: { name: 'x', min: 0 },
      type: 'WEIRD_TYPE',
      description: "unknown engine type spelling 'WEIRD_TYPE'",
    },
    {
      label: 'rejects the engine-alias spelling TEXT',
      column: { name: 'x', min: 0 },
      type: 'TEXT',
      description: "unknown engine type spelling 'TEXT'",
    },
    {
      label: 'rejects the lowercase spelling varchar',
      column: { name: 'x', min: 0 },
      type: 'varchar',
      description: "unknown engine type spelling 'varchar'",
    },
    {
      label: 'rejects malformed parameterized decimals fail-closed',
      column: { name: 'x', min: 0 },
      type: 'DECIMAL(5,9)',
      description: "unknown engine type spelling 'DECIMAL(5,9)'",
    },
  ]

  it.each(UNKNOWN_TYPE_CASES)('$label', ({ column, type, description }) => {
    expectUnknownType(column, type, description)
  })

  const UNCLASSIFIABLE_BINDS: readonly {
    readonly label: string
    readonly run: () => ReturnType<typeof compileContract>
  }[] = [
    {
      label: 'still binds family-free rules on unclassifiable types (NULL arithmetic is total)',
      run: () =>
        compileContract(
          contractOf([
            { name: 'xs', required: true, maxNullShare: 0 },
            { name: 's', required: true },
          ]),
          [
            { name: 'xs', type: 'INTEGER[]' },
            { name: 's', type: 'STRUCT(a INTEGER)' },
          ],
          { relation: 't1' },
        ),
    },
    {
      label: 'still binds declared-type expectations on unclassifiable types (exact spelling fact)',
      run: () =>
        compileOne({ name: 'xs', type: 'INTEGER[]' as ColumnRuleSet['type'] }, [
          { name: 'xs', type: 'INTEGER[]' },
        ]),
    },
  ]

  it.each(UNCLASSIFIABLE_BINDS)('$label', ({ run }) => {
    expect(run().ok).toBe(true)
  })
})

describe('invalid-regex — RE2 dialect honesty at binding time', () => {
  const AR_V1_ACCEPTED = [
    '\\v',
    '[\\v]',
    '[]a]',
    '[]]',
    '[^]a]',
    '^*',
    '$+',
    '^{2,3}',
    '\\b{2}',
    '\\B+',
    '\\A?',
    '\\z{2}',
    'a(?i)*',
    '\\x{0000061}',
    '\\x{00000000000000000000000000000000000000000000000000000000000000000061}',
  ] as const

  const REGEX_CASES: readonly (
    | {
        readonly label: string
        readonly columnName?: string
        readonly pattern: string
        readonly reasonFragments: readonly string[]
      }
    | {
        readonly label: string
        readonly acceptedPatterns: readonly string[]
      }
  )[] = [
    {
      label: 'rejects backreferences with attribution',
      pattern: '(a)\\1',
      reasonFragments: ['RE2', 'backreferences'],
    },
    {
      label: 'rejects lookbehind',
      pattern: '(?<=a)b',
      reasonFragments: ['lookbehind'],
    },
    {
      label: 'rejects malformed flag group (?i-) (DuckDB: "invalid perl operator")',
      pattern: '(?i-)abc',
      reasonFragments: ['flag group'],
    },
    {
      label: 'rejects malformed flag group (?--i) (DuckDB: "invalid perl operator")',
      pattern: '(?--i)abc',
      reasonFragments: ['flag group'],
    },
    {
      label: 'rejects malformed flag group (?i--s) (DuckDB: "invalid perl operator")',
      pattern: '(?i--s)abc',
      reasonFragments: ['flag group'],
    },
    {
      label: 'rejects escaped non-ASCII codepoint \\é (DuckDB: "invalid escape sequence")',
      pattern: '\\é',
      reasonFragments: ['invalid escape sequence'],
    },
    {
      label: 'rejects escaped non-ASCII codepoint \\😀 (DuckDB: "invalid escape sequence")',
      pattern: '\\😀',
      reasonFragments: ['invalid escape sequence'],
    },
    {
      label: 'rejects escaped non-ASCII codepoint [\\é] (DuckDB: "invalid escape sequence")',
      pattern: '[\\é]',
      reasonFragments: ['invalid escape sequence'],
    },
    {
      label: 'rejects escaped non-ASCII codepoint a\\ü (DuckDB: "invalid escape sequence")',
      pattern: 'a\\ü',
      reasonFragments: ['invalid escape sequence'],
    },
    {
      label: 'rejects the pattern regardless of the column type (dialect before applicability)',
      columnName: 'id',
      pattern: 'a*+',
      reasonFragments: ['nothing to repeat'],
    },
    {
      label: 'AR-V1 newly accepted patterns compile (no invalid-regex)',
      acceptedPatterns: AR_V1_ACCEPTED,
    },
  ]

  it.each(REGEX_CASES)('$label', (row) => {
    if ('acceptedPatterns' in row) {
      for (const pattern of row.acceptedPatterns) {
        const result = compileOne({ name: 'name', regex: pattern })
        expect(result.ok, pattern).toBe(true)
      }
      return
    }
    const columnName = row.columnName ?? 'name'
    const error = firstError(compileOne({ name: columnName, regex: row.pattern }))
    expect(error.code).toBe('invalid-regex')
    expect(error.path).toBe('columns[0].regex')
    expect(error.ruleId).toBe('columns[0].regex')
    expect(error.column).toBe(columnName)
    for (const fragment of row.reasonFragments) {
      expect(error.message).toContain(fragment)
    }
  })

  it('never throws on deep nesting — a past-the-bound pattern is typed data (m5-1 review item 3)', () => {
    // DuckDB 1.5.5 accepts 5,000 nested groups; the checker's documented
    // bound (100) is a checker-safety bound, so this DuckDB-valid pattern
    // must come back as invalid-regex DATA — never a RangeError.
    const pattern = '('.repeat(5000) + 'a' + ')'.repeat(5000)
    let result: ReturnType<typeof compileContract> | undefined
    expect(() => {
      result = compileOne({ name: 'name', regex: pattern })
    }).not.toThrow()
    const error = firstError(result as ReturnType<typeof compileContract>)
    expect(error.code).toBe('invalid-regex')
    expect(error.message).toContain('nest')
  })

  it('rejects a non-string pattern as a contract-shape error, never a crash', () => {
    const error = firstError(compileOne(broken({ name: 'name', regex: 42 })))
    expect(error.code).toBe('invalid-contract-input')
    expect(error.message).toContain('must be a string')
  })
})

describe('invalid-contract-input — caller-bug surface (parseContract output cannot produce these)', () => {
  const NON_TRUE_COLUMNS: readonly {
    readonly label: string
    readonly field: 'required' | 'unique'
    readonly value: unknown
  }[] = [
    { label: 'object', field: 'required', value: { bad: true } },
    { label: 'string', field: 'required', value: 'yes' },
    { label: 'number', field: 'required', value: 1 },
    { label: 'object', field: 'unique', value: { bad: true } },
    { label: 'string', field: 'unique', value: 'yes' },
  ]
  const NON_TRUE_CASES = NON_TRUE_COLUMNS.map(({ label, field, value }) => ({
    label: `rejects non-true ${field} (${label}) behind a broken cast (never compiled as a rule)`,
    run: () => compileOne(broken({ name: 'id', [field]: value })),
    path: `columns[0].${field}`,
    fragments: ['must be exactly true when present'],
  }))

  const BAD_DATASETS: readonly { readonly label: string; readonly dataset: unknown }[] = [
    { label: 'string', dataset: 'silent' },
    { label: 'number', dataset: 42 },
    { label: 'boolean', dataset: true },
    { label: 'array', dataset: [1, 2] },
    { label: 'null', dataset: null },
  ]
  const BAD_DATASET_CASES = BAD_DATASETS.map(({ label, dataset }) => ({
    label: `rejects an unrecognizable dataset shape (${label}) (never silently ignored)`,
    run: () =>
      compileContract(
        {
          format: 'v1',
          metadata: { name: 'pin', version: 1 },
          columns: [{ name: 'id', required: true }],
          dataset,
        } as unknown as ContractV1,
        BASE_SCHEMA,
        { relation: 't1' },
      ),
    path: 'dataset',
    fragments: ['must be an object with minRows/maxRows'],
  }))

  const MALFORMED_CASES: readonly {
    readonly label: string
    readonly run: () => ReturnType<typeof compileContract>
    readonly path: string
    readonly fragments: readonly string[]
  }[] = [
    {
      label: 'rejects non-finite min',
      run: () => compileOne(broken({ name: 'id', min: Number.NaN })),
      path: 'columns[0].min',
      fragments: ['finite number'],
    },
    {
      label: 'rejects non-finite share',
      run: () => compileOne(broken({ name: 'id', maxNullShare: Number.POSITIVE_INFINITY })),
      path: 'columns[0].max-null-share',
      fragments: ['share rule'],
    },
    {
      label: 'rejects share out of [0,1]',
      run: () => compileOne(broken({ name: 'id', minDistinctShare: 1.5 })),
      path: 'columns[0].min-distinct-share',
      fragments: ['share rule'],
    },
    {
      label: 'rejects non-string declared type',
      run: () => compileOne(broken({ name: 'id', type: 42 })),
      path: 'columns[0].type',
      fragments: ['must be a string'],
    },
    {
      label: 'rejects non-scalar allowed-values entry',
      run: () => compileOne(broken({ name: 'name', allowedValues: ['a', null] })),
      path: 'columns[0].allowed-values',
      fragments: ['entry 1 is not a scalar'],
    },
    {
      label: 'rejects NUL in an allowed-values entry',
      run: () => compileOne(broken({ name: 'name', allowedValues: ['a\u0000b'] })),
      path: 'columns[0].allowed-values',
      fragments: ['NUL'],
    },
    {
      label: 'rejects a non-v1 format behind a broken cast',
      run: () =>
        compileContract({ ...contractOf([]), format: 'v2' as unknown as 'v1' }, BASE_SCHEMA, {
          relation: 't1',
        }),
      path: 'format',
      fragments: ["'v1'"],
    },
    ...NON_TRUE_CASES,
    ...BAD_DATASET_CASES,
  ]

  it.each(MALFORMED_CASES)('$label → typed error', ({ run, path, fragments }) => {
    const error = firstError(run())
    expect(error.code).toBe('invalid-contract-input')
    expect(error.path).toBe(path)
    for (const fragment of fragments) {
      expect(error.message).toContain(fragment)
    }
  })

  it.each([
    {
      label: 'column-level unknown key',
      run: () => compileOne(broken({ name: 'id', median: 5 })),
      path: 'columns[0].median',
      fragments: ["'median' is not a rule key"],
    },
    {
      label: 'dataset-level unknown key',
      run: () =>
        compileContract(
          {
            format: 'v1',
            metadata: { name: 'pin', version: 1 },
            columns: [{ name: 'id', required: true }],
            dataset: { minRows: 1, medianRows: 5 },
          } as ContractV1,
          BASE_SCHEMA,
          { relation: 't1' },
        ),
      path: 'dataset.medianRows',
      fragments: ["'medianRows' is not a dataset rule key"],
    },
    {
      label: 'top-level unknown key',
      run: () =>
        compileContract(
          { ...contractOf([]), owner: 'someone' } as unknown as ContractV1,
          BASE_SCHEMA,
          {
            relation: 't1',
          },
        ),
      path: 'owner',
      fragments: ["'owner' is not a v1 contract key"],
    },
  ])('rejects unknown rule keys ($label) — no silent skips', ({ run, path, fragments }) => {
    const error = firstError(run())
    expect(error.code).toBe('invalid-contract-input')
    expect(error.path).toBe(path)
    for (const fragment of fragments) {
      expect(error.message).toContain(fragment)
    }
  })

  it('rejects duplicate column rule sets (m5-0 would have rejected at parse)', () => {
    const result = compileContract(
      contractOf([
        { name: 'id', required: true },
        { name: 'id', regex: 'a' },
      ]),
      BASE_SCHEMA,
      { relation: 't1' },
    )
    const error = firstError(result)
    expect(error.code).toBe('invalid-contract-input')
    expect(error.path).toBe('columns[1]')
    expect(error.message).toContain("duplicate column rule set for 'id'")
  })

  it('a known key with a false value stays an absent rule (the m5-0 normalization)', () => {
    const result = compileOne(broken({ name: 'id', required: false, unique: false }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.plan.rules).toHaveLength(0)
  })
})

describe('invalid-options — compile options are validated before any SQL exists', () => {
  it.each([
    {
      label: 'an empty relation name',
      relation: '',
      fragments: ['non-empty string'],
    },
    {
      label: 'a NUL in the relation name',
      relation: 't\u00001',
      fragments: ['NUL'],
    },
  ])('rejects $label', ({ relation, fragments }) => {
    const error = firstError(compileContract(contractOf([]), BASE_SCHEMA, { relation }))
    expect(error.code).toBe('invalid-options')
    expect(error.path).toBe('options')
    for (const fragment of fragments) {
      expect(error.message).toContain(fragment)
    }
  })

  it.each([0, -3, 2.5, Number.NaN])('rejects sampleLimit %s', (sampleLimit) => {
    const error = firstError(
      compileContract(contractOf([{ name: 'id', required: true }]), BASE_SCHEMA, {
        relation: 't1',
        sampleLimit,
      }),
    )
    expect(error.code).toBe('invalid-options')
    expect(error.message).toContain('safe integer ≥ 1')
  })

  const HOSTILE_OPTION_CASES: readonly {
    readonly label: string
    readonly options: CompileOptions
    readonly fragment: string
  }[] = [
    {
      label: 'null-prototype object as sampleLimit',
      options: { relation: 't1', sampleLimit: Object.create(null) as number },
      fragment: 'safe integer ≥ 1',
    },
    {
      label: 'toString-less object as sampleLimit',
      options: { relation: 't1', sampleLimit: { toString: null } as unknown as number },
      fragment: 'safe integer ≥ 1',
    },
    {
      label: 'plain object as sampleLimit',
      options: { relation: 't1', sampleLimit: { ugly: true } as unknown as number },
      fragment: 'safe integer ≥ 1',
    },
    {
      label: 'symbol as sampleLimit',
      options: { relation: 't1', sampleLimit: Symbol('x') as unknown as number },
      fragment: 'safe integer ≥ 1',
    },
    {
      label: 'function as sampleLimit',
      options: { relation: 't1', sampleLimit: (() => 42) as unknown as number },
      fragment: 'safe integer ≥ 1',
    },
    {
      label: 'null-prototype object as relation',
      options: { relation: Object.create(null) as string },
      fragment: 'non-empty string',
    },
    {
      label: 'null options',
      options: null as unknown as CompileOptions,
      fragment: 'non-empty string',
    },
    {
      label: 'undefined options',
      options: undefined as unknown as CompileOptions,
      fragment: 'non-empty string',
    },
    {
      label: 'numeric options',
      options: 42 as unknown as CompileOptions,
      fragment: 'non-empty string',
    },
    {
      label: 'string options',
      options: 't1' as unknown as CompileOptions,
      fragment: 'non-empty string',
    },
  ]

  it.each(HOSTILE_OPTION_CASES)(
    'renders hostile option values totally — the error path never throws ($label)',
    ({ options, fragment }) => {
      // String(Object.create(null)) is a TypeError ("Cannot convert object to
      // primitive value"); the invalid-options rendering must be total over
      // every value a caller bug behind a cast can produce, and non-object
      // options must degrade to typed errors too.
      let result: ReturnType<typeof compileContract> | undefined
      expect(() => {
        result = compileContract(contractOf([{ name: 'id', required: true }]), BASE_SCHEMA, options)
      }).not.toThrow()
      const error = firstError(result as ReturnType<typeof compileContract>)
      expect(error.code).toBe('invalid-options')
      expect(error.message).toContain(fragment)
      expect(error.message.length).toBeGreaterThan(0)
    },
  )

  it('defaults the sample limit to the pinned K', () => {
    const result = compileContract(contractOf([{ name: 'id', required: true }]), BASE_SCHEMA, {
      relation: 't1',
    })
    expect(DEFAULT_SAMPLE_LIMIT).toBe(20)
    if (result.ok) expect(result.plan.sampleLimit).toBe(20)
  })
})

describe('invalid-options — hostile option accessors resolve once to typed errors (m5-1 re-review round 2, item 1)', () => {
  const THROWN_VALUES: readonly { readonly label: string; readonly value: unknown }[] = [
    { label: 'undefined', value: undefined },
    { label: 'null-prototype object', value: Object.create(null) },
    { label: 'symbol', value: Symbol('x') },
    { label: 'string', value: 'boom' },
  ]
  const ACCESSOR_CASES: readonly {
    readonly label: string
    readonly options: CompileOptions
    readonly fragments: readonly string[]
  }[] = [
    {
      label: 'a throwing relation getter degrades to typed invalid-options — never a raw exception',
      options: {
        get relation(): string {
          throw new Error('boom')
        },
      },
      fragments: ["'relation'", 'threw an exception'],
    },
    {
      label: 'a throwing sampleLimit getter after a valid relation is typed too — never raw',
      options: {
        relation: 't1',
        get sampleLimit(): number {
          throw new RangeError('nope')
        },
      },
      fragments: ["'sampleLimit'", 'threw an exception'],
    },
    ...THROWN_VALUES.map(
      ({
        label,
        value,
      }): {
        label: string
        options: CompileOptions
        fragments: string[]
      } => ({
        label: `totality holds over what the getter throws, not just that it throws (${label})`,
        options: {
          get relation(): string {
            throw value
          },
        },
        fragments: ['threw an exception'],
      }),
    ),
  ]

  it.each(ACCESSOR_CASES)('$label', ({ options, fragments }) => {
    let result: ReturnType<typeof compileContract> | undefined
    expect(() => {
      result = compileContract(contractOf([{ name: 'id', required: true }]), BASE_SCHEMA, options)
    }).not.toThrow()
    const error = firstError(result as ReturnType<typeof compileContract>)
    expect(error.code).toBe('invalid-options')
    expect(error.path).toBe('options')
    for (const fragment of fragments) {
      expect(error.message).toContain(fragment)
    }
  })

  it.each([
    {
      label:
        'a stateful (value-changing) relation accessor is read exactly once — one consistent value validated and compiled',
      makeOptions: (read: () => number): CompileOptions => ({
        get relation(): string {
          return read() === 1 ? 't1' : 't2'
        },
      }),
      field: 'relation' as const,
      expectedValue: 't1',
      present: '"t1"',
      absent: '"t2"',
      includeSummary: true,
    },
    {
      label:
        'a stateful sampleLimit accessor is likewise read exactly once (plan and LIMIT agree on the first value)',
      makeOptions: (read: () => number): CompileOptions => ({
        relation: 't1',
        get sampleLimit(): number {
          return read() === 1 ? 5 : 99
        },
      }),
      field: 'sampleLimit' as const,
      expectedValue: 5,
      present: 'LIMIT 5',
      absent: 'LIMIT 99',
      includeSummary: false,
    },
  ])('$label', ({ makeOptions, field, expectedValue, present, absent, includeSummary }) => {
    // The documented policy for stateful accessors: a single consistent
    // read. Resolution reads the property once, in a fixed order; the
    // validated value is the value quoted into every query and the plan.
    let reads = 0
    const read = (): number => {
      reads += 1
      return reads
    }
    const result = compileContract(
      contractOf([{ name: 'id', required: true }]),
      BASE_SCHEMA,
      makeOptions(read),
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.plan[field]).toBe(expectedValue)
      const texts = [
        ...result.plan.rules.map((rule) => rule.sql),
        ...(includeSummary ? [result.plan.summarySql] : []),
      ]
      for (const text of texts) {
        expect(text).toContain(present)
        expect(text).not.toContain(absent)
      }
    }
    expect(reads).toBe(1)
  })
})

describe('invalid-schema-input — the target schema is validated, not trusted', () => {
  const CASES: readonly {
    readonly label: string
    readonly column: ColumnRuleSet
    readonly schema: readonly { name: string; type: string }[]
    readonly path: string
    readonly fragments: readonly string[]
  }[] = [
    {
      label: 'duplicate column names with the entry path (input-level: no ruleId)',
      column: { name: 'dup', required: true },
      schema: [
        { name: 'dup', type: 'BIGINT' },
        { name: 'dup', type: 'VARCHAR' },
      ],
      path: 'schema[1]',
      fragments: ["duplicate column name 'dup'"],
    },
    {
      label: 'entries with a missing/empty type',
      column: { name: 'x', required: true },
      schema: [{ name: 'x', type: '' }],
      path: 'schema[0]',
      fragments: ['non-empty string type'],
    },
    {
      label: 'NUL in a schema name or type',
      column: { name: 'x\u0000', required: true },
      schema: [{ name: 'x\u0000', type: 'BIGINT' }],
      path: 'schema[0]',
      fragments: ['NUL'],
    },
  ]

  it.each(CASES)('rejects $label', ({ column, schema, path, fragments }) => {
    const error = firstError(compileOne(column, schema))
    expect(error.code).toBe('invalid-schema-input')
    expect(error.path).toBe(path)
    expect(error.ruleId).toBeUndefined()
    for (const fragment of fragments) {
      expect(error.message).toContain(fragment)
    }
  })
})

describe('collect-all-errors — every independent failure is reported, nothing silently skipped', () => {
  it('collects errors across columns and rule kinds in canonical order', () => {
    const result = compileContract(
      contractOf([
        { name: 'ghost', required: true }, // missing column
        { name: 'name', min: 0 }, // inapplicable family
        { name: 'flag', regex: '(a)\\1' }, // non-RE2, wrong family too (dialect first)
      ]),
      BASE_SCHEMA,
      { relation: 't1' },
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.map((e) => e.code)).toEqual([
      'missing-column',
      'rule-not-applicable',
      'invalid-regex',
    ])
    expect(result.errors.map((e) => e.path)).toEqual([
      'columns[0].required',
      'columns[1].min',
      'columns[2].regex',
    ])
  })

  it('a failed compile produces no plan at all (never a partial plan)', () => {
    const result = compileOne({ name: 'ghost', required: true })
    expect(result.ok).toBe(false)
    expect('plan' in result).toBe(false)
  })

  it('the schema/option validation failures short-circuit before rule compilation', () => {
    const result = compileContract(contractOf([{ name: 'id', required: true }]), [], {
      relation: '',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.map((e) => e.code)).toEqual(['invalid-options'])
  })
})

describe('declared-type — mismatch is a violation, never a binding error', () => {
  it.each([
    {
      label: 'compiles a spelling mismatch to a reportable dataset fact with both spellings',
      declaredType: 'VARCHAR',
      where: 'WHERE TRUE',
      expectedType: 'VARCHAR',
      actualType: 'BIGINT',
    },
    {
      label: 'a matching expectation compiles to the never-true fact',
      declaredType: 'BIGINT',
      where: 'WHERE FALSE',
      expectedType: 'BIGINT',
      actualType: 'BIGINT',
    },
  ])('$label', ({ declaredType, where, expectedType, actualType }) => {
    const result = compileOne({ name: 'id', type: declaredType as ColumnRuleSet['type'] })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [rule] = result.plan.rules
    expect(rule?.kind).toBe('declared-type')
    expect(rule?.expectedType).toBe(expectedType)
    expect(rule?.actualType).toBe(actualType)
    expect(rule?.sql).toContain(where)
  })
})

describe('error rendering — describeBindingError', () => {
  it('renders path, column, code and message in one greppable line', () => {
    const text = describeBindingError({
      code: 'missing-column',
      message: "column 'ghost' is missing",
      path: 'columns[0].required',
      ruleId: 'columns[0].required',
      column: 'ghost',
    })
    expect(text).toBe(
      "columns[0].required (column 'ghost'): [missing-column] column 'ghost' is missing",
    )
    const datasetLevel = describeBindingError({
      code: 'invalid-options',
      message: 'relation must be a non-empty string',
      path: 'options',
    })
    expect(datasetLevel).toBe('options: [invalid-options] relation must be a non-empty string')
  })
})

describe('totality against hostile contract/schema accessors (AR-V3)', () => {
  /** A Proxy whose `revoke()` has already fired: even `Array.isArray` throws. */
  const makeRevokedProxy = (): unknown => {
    const { proxy, revoke } = Proxy.revocable([] as unknown[], {})
    revoke()
    return proxy
  }
  /** An array Proxy whose every trap throws (passes `Array.isArray`). */
  const makeAllTrapsProxy = (): unknown => {
    const boom = (): never => {
      throw new Error('trap exploded')
    }
    return new Proxy([] as unknown[], {
      getPrototypeOf: boom,
      setPrototypeOf: boom,
      isExtensible: boom,
      preventExtensions: boom,
      getOwnPropertyDescriptor: boom,
      defineProperty: boom,
      has: boom,
      get: boom,
      set: boom,
      deleteProperty: boom,
      ownKeys: boom,
      apply: boom,
      construct: boom,
    })
  }
  /** A plain object with one throwing, enumerable getter. */
  const withThrowingGetter = (key: string, base: object = {}): Record<string, unknown> => {
    Object.defineProperty(base, key, {
      get() {
        throw new Error(`${key} getter exploded`)
      },
      enumerable: true,
      configurable: true,
    })
    return base as Record<string, unknown>
  }

  it('a revoked/all-traps Proxy as the contract or the schema is a typed error, never a throw', () => {
    const valid = contractOf([{ name: 'id', required: true }])
    for (const hostile of [makeRevokedProxy(), makeAllTrapsProxy()]) {
      let contractResult: ReturnType<typeof compileContract> | undefined
      expect(() => {
        contractResult = compileContract(hostile as ContractV1, BASE_SCHEMA, { relation: 't1' })
      }).not.toThrow()
      expect(contractResult?.ok).toBe(false)
      if (contractResult !== undefined && !contractResult.ok) {
        expect(contractResult.errors.length).toBeGreaterThan(0)
      }

      let schemaResult: ReturnType<typeof compileContract> | undefined
      expect(() => {
        schemaResult = compileContract(valid, hostile as never, { relation: 't1' })
      }).not.toThrow()
      expect(schemaResult?.ok).toBe(false)
      if (schemaResult !== undefined && !schemaResult.ok) {
        expect(schemaResult.errors.length).toBeGreaterThan(0)
      }
    }
  })

  const GETTER_PROBES: readonly {
    readonly label: string
    readonly run: () => ReturnType<typeof compileContract>
    readonly expectedPath: string
    readonly expectedCode: BindingErrorCode
  }[] = [
    {
      label: 'contract.format',
      run: () =>
        compileContract(withThrowingGetter('format') as unknown as ContractV1, BASE_SCHEMA, {
          relation: 't1',
        }),
      expectedPath: 'contract',
      expectedCode: 'invalid-contract-input',
    },
    {
      label: 'contract.columns',
      run: () =>
        compileContract(withThrowingGetter('columns') as unknown as ContractV1, BASE_SCHEMA, {
          relation: 't1',
        }),
      expectedPath: 'columns',
      expectedCode: 'invalid-contract-input',
    },
    {
      label: 'contract.dataset',
      run: () => {
        const contract = contractOf([{ name: 'id', required: true }])
        withThrowingGetter('dataset', contract)
        return compileContract(contract, BASE_SCHEMA, { relation: 't1' })
      },
      expectedPath: 'dataset',
      expectedCode: 'invalid-contract-input',
    },
    {
      label: 'contract.metadata.name',
      run: () => {
        const contract = contractOf([{ name: 'id', required: true }])
        withThrowingGetter('name', contract.metadata)
        return compileContract(contract, BASE_SCHEMA, { relation: 't1' })
      },
      expectedPath: 'metadata.name',
      expectedCode: 'invalid-contract-input',
    },
    {
      label: 'columns[0].required',
      run: () => {
        const columnWithThrowingRule = withThrowingGetter('required', { name: 'id' }) as never
        return compileContract(contractOf([columnWithThrowingRule]), BASE_SCHEMA, {
          relation: 't1',
        })
      },
      expectedPath: 'columns[0].required',
      expectedCode: 'invalid-contract-input',
    },
    {
      label: 'schema[0].name',
      run: () =>
        compileContract(
          contractOf([{ name: 'id', required: true }]),
          [withThrowingGetter('name') as never],
          { relation: 't1' },
        ),
      expectedPath: 'schema[0]',
      expectedCode: 'invalid-schema-input',
    },
  ]

  it.each(GETTER_PROBES)(
    'throwing getters in contract/schema positions degrade to typed errors — $label',
    ({ run, expectedPath, expectedCode }) => {
      let result: ReturnType<typeof compileContract> | undefined
      expect(() => {
        result = run()
      }).not.toThrow()
      expect(result?.ok).toBe(false)
      if (result !== undefined && !result.ok) {
        expect(result.errors.length).toBeGreaterThan(0)
        const match = result.errors.find((error) => error.path === expectedPath)
        expect(match?.code, `expected ${expectedCode} at ${expectedPath}`).toBe(expectedCode)
      }
    },
  )
})
