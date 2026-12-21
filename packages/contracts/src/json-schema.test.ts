// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { ContractV1 } from './ast'
import type { JsonSchemaAdapterError, JsonSchemaAdapterResult } from './json-schema'
import { jsonSchemaToContract } from './json-schema'
import { parseContract } from './parse'
import { serializeContract } from './serialize'
import { makeTestRng, type TestRng } from './property-testing'

/**
 * Tests for the JSON Schema → contract adapter (m5-5): golden pins (exact
 * AST + exact canonical bytes), the unsupported-key matrix (the queue's core
 * requirement — every unsupported key reported, all collected), per-code
 * malformed pins, hostile totality probes, and the seeded property suites
 * (the done-when: adapter output always round-trips through m5-0
 * `parseContract`; totality never throws).
 *
 * Conventions mirror the m5-0 test files: mulberry32 PRNG with fixed
 * date-of-work-derived seeds committed here, no `Math.random`.
 *
 * Folded into row tables (unsupported keys, type mapping, enum, bounds,
 * required, metadata, simple hostile inputs), each row carrying its own
 * expected contract/error subset, plus merged bespoke hostile blocks.
 */

/** Run a conversion that must fail; narrows the union for the pins below. */
function convertFailing(schema: unknown): {
  ok: false
  errors: readonly JsonSchemaAdapterError[]
} {
  const result = jsonSchemaToContract(schema)
  expect(result.ok).toBe(false)
  return result as { ok: false; errors: readonly JsonSchemaAdapterError[] }
}

/** Run a conversion that must succeed; narrows the union. */
function convertOk(schema: unknown): { ok: true; contract: ContractV1 } {
  const result = jsonSchemaToContract(schema)
  expect(result.ok).toBe(true)
  return result as { ok: true; contract: ContractV1 }
}

/** A minimal in-subset object schema around the given properties. */
function objectSchema(properties: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return { title: 't', type: 'object', properties, ...extra }
}

/**
 * The subset of error fields a row pins. Omitted fields were not asserted by
 * the original per-shape pins either; listed fields keep their exact value.
 */
type ErrorExpectation = {
  code?: string
  path?: string
  messageContains?: readonly string[]
}

function expectErrors(
  errors: readonly JsonSchemaAdapterError[],
  expected: readonly ErrorExpectation[],
  label?: string,
): void {
  expect(errors, label).toHaveLength(expected.length)
  expected.forEach((want, index) => {
    const actual = errors[index]
    if (want.code !== undefined) expect(actual?.code, label).toBe(want.code)
    if (want.path !== undefined) expect(actual?.path, label).toBe(want.path)
    for (const fragment of want.messageContains ?? []) {
      expect(actual?.message, label).toContain(fragment)
    }
  })
}

type ConversionRow =
  | {
      name: string
      schema: unknown
      expectedContract: ContractV1
      canonicalEquals?: string
      canonicalNotContains?: string
      roundTrips?: boolean
    }
  | { name: string; schema: unknown; expectedErrors: readonly ErrorExpectation[] }

function assertConversionRow(row: ConversionRow): void {
  if ('expectedErrors' in row) {
    const { errors } = convertFailing(row.schema)
    expectErrors(errors, row.expectedErrors, row.name)
    return
  }
  const result = convertOk(row.schema)
  expect(result, row.name).toEqual({ ok: true, contract: row.expectedContract })
  if (row.roundTrips) {
    expect(parseContract(serializeContract(row.expectedContract)), row.name).toEqual({
      ok: true,
      contract: row.expectedContract,
    })
  }
  if (row.canonicalEquals !== undefined) {
    expect(serializeContract(row.expectedContract), row.name).toBe(row.canonicalEquals)
  }
  if (row.canonicalNotContains !== undefined) {
    expect(serializeContract(row.expectedContract), row.name).not.toContain(
      row.canonicalNotContains,
    )
  }
}

// ---------------------------------------------------------------------------
// Golden pins
// ---------------------------------------------------------------------------

describe('golden: full-subset conversion', () => {
  /**
   * Golden A — every supported mapping at once: ignored `$schema`,
   * title/description metadata, all four type spellings plus the
   * single-element array form, required, enum (string/boolean/empty),
   * minimum/maximum, and verbatim RE2-subset patterns.
   */
  const GOLDEN_A_SCHEMA = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'customers-quality',
    description: 'Converted from the customers feed schema',
    type: 'object',
    properties: {
      customer_id: { type: 'string', pattern: '^[A-Z]{2}[0-9]+$' },
      email: { type: 'string', pattern: '^[^@]+@[^@]+\\.[^@]+$' },
      country: { type: 'string', enum: ['US', 'GB', 'DE'] },
      age: { type: 'integer', minimum: 0, maximum: 120 },
      score: { type: 'number', minimum: 0 },
      flag: { type: 'boolean', enum: [true, false] },
      note: { enum: [] },
      ratio: { type: ['number'] },
    },
    required: ['customer_id', 'email', 'country'],
  }

  const GOLDEN_A_AST: ContractV1 = {
    format: 'v1',
    metadata: {
      name: 'customers-quality',
      version: 1,
      description: 'Converted from the customers feed schema',
    },
    columns: [
      {
        name: 'customer_id',
        type: 'VARCHAR',
        required: true,
        regex: '^[A-Z]{2}[0-9]+$',
      },
      {
        name: 'email',
        type: 'VARCHAR',
        required: true,
        regex: '^[^@]+@[^@]+\\.[^@]+$',
      },
      { name: 'country', type: 'VARCHAR', required: true, allowedValues: ['US', 'GB', 'DE'] },
      { name: 'age', type: 'BIGINT', min: 0, max: 120 },
      { name: 'score', type: 'DOUBLE', min: 0 },
      { name: 'flag', type: 'BOOLEAN', allowedValues: [true, false] },
      { name: 'note', allowedValues: [] },
      { name: 'ratio', type: 'DOUBLE' },
    ],
  }

  it('converts to the exact AST and serializes to the exact canonical bytes', () => {
    expect(convertOk(GOLDEN_A_SCHEMA)).toEqual({ ok: true, contract: GOLDEN_A_AST })
    const { contract } = convertOk(GOLDEN_A_SCHEMA)
    const canonical = serializeContract(contract)
    expect(canonical).toBe(
      [
        'format: v1',
        'name: customers-quality',
        'version: 1',
        'description: Converted from the customers feed schema',
        'columns:',
        '  - name: customer_id',
        '    type: VARCHAR',
        '    required: true',
        '    regex: ^[A-Z]{2}[0-9]+$',
        '  - name: email',
        '    type: VARCHAR',
        '    required: true',
        '    regex: ^[^@]+@[^@]+\\.[^@]+$',
        '  - name: country',
        '    type: VARCHAR',
        '    required: true',
        '    allowed-values: [ US, GB, DE ]',
        '  - name: age',
        '    type: BIGINT',
        '    min: 0',
        '    max: 120',
        '  - name: score',
        '    type: DOUBLE',
        '    min: 0',
        '  - name: flag',
        '    type: BOOLEAN',
        '    allowed-values: [ true, false ]',
        '  - name: note',
        '    allowed-values: []',
        '  - name: ratio',
        '    type: DOUBLE',
        '',
      ].join('\n'),
    )
  })
})

describe('golden: minimal and boundary conversions', () => {
  it('a schema with no properties converts to the empty-columns contract', () => {
    const { contract } = convertOk({ title: 'empty', type: 'object' })
    expect(contract).toEqual({
      format: 'v1',
      metadata: { name: 'empty', version: 1 },
      columns: [],
    })
    expect(serializeContract(contract)).toBe('format: v1\nname: empty\nversion: 1\n')
  })

  it('a property constrained only by required becomes a required-only column', () => {
    const { contract } = convertOk(objectSchema({ id: {} }, { required: ['id'] }))
    expect(contract.columns).toEqual([{ name: 'id', required: true }])
  })

  it('a property schema that yields no rule normalizes away (mirrors m5-0 rule-less entries)', () => {
    const { contract } = convertOk(objectSchema({ id: {}, note: { type: 'string' } }))
    expect(contract.columns).toEqual([{ name: 'note', type: 'VARCHAR' }])
  })

  it('description: "" normalizes to absent (mirrors m5-0)', () => {
    const { contract } = convertOk(objectSchema({ id: { type: 'string' } }, { description: '' }))
    expect(contract.metadata.description).toBeUndefined()
    expect(contract.metadata).toEqual({ name: 't', version: 1 })
  })
})

// ---------------------------------------------------------------------------
// Unsupported-key matrix — nothing is ever silently dropped
// ---------------------------------------------------------------------------

/** 202: every unsupported root key is reported at /key, naming the key. */
const ROOT_KEY_ROWS: readonly ConversionRow[] = [
  '$id',
  '$defs',
  'additionalProperties',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'default',
  'examples',
  'if',
  'unevaluatedProperties',
  '$comment',
  'const',
].map((key) => {
  const schema: Record<string, unknown> = { title: 't', type: 'object', properties: {} }
  schema[key] = { anything: true }
  return {
    name: `root key ${key}`,
    schema,
    expectedErrors: [{ code: 'unsupported-key', path: `/${key}`, messageContains: [`"${key}"`] }],
  }
})

/** 228: all unsupported property keys are collected in document order. */
const PROPERTY_KEY_PATHS = [
  'format',
  'minLength',
  'maxLength',
  'multipleOf',
  'default',
  'examples',
  'items',
  'patternProperties',
  'propertyNames',
  'const',
  'title',
  'description',
  'uniqueItems',
  'minItems',
  '$ref',
] as const

const PROPERTY_KEY_ROW: ConversionRow = {
  name: 'property keys: all collected with pointer paths in order',
  schema: objectSchema(
    {
      when: {
        format: 'date-time',
        minLength: 1,
        maxLength: 10,
        multipleOf: 0.01,
        default: 5,
        examples: [1],
        items: { type: 'string' },
        patternProperties: { '^x': {} },
        propertyNames: {},
        const: 5,
        title: 'annotated',
        description: 'annotated',
        uniqueItems: true,
        minItems: 1,
        $ref: '#/$defs/x',
      },
    },
    { required: ['when'] },
  ),
  expectedErrors: PROPERTY_KEY_PATHS.map((key) => ({
    code: 'unsupported-key',
    path: `/properties/when/${key}`,
  })),
}

/** 274: exclusive bounds are reported with the inclusivity-gap message. */
const EXCLUSIVE_BOUNDS_ROW: ConversionRow = {
  name: 'exclusive bounds name the inclusivity gap',
  schema: objectSchema({ age: { exclusiveMinimum: 0, exclusiveMaximum: 100 } }),
  expectedErrors: [
    {
      code: 'unsupported-key',
      path: '/properties/age/exclusiveMinimum',
      messageContains: ['no honest inclusive mapping'],
    },
    {
      code: 'unsupported-key',
      path: '/properties/age/exclusiveMaximum',
      messageContains: ['no honest inclusive mapping'],
    },
  ],
}

/** 287: unsafe patterns are refused with the dialect reason and gap text. */
const UNSAFE_PATTERN_ROWS: readonly ConversionRow[] = [
  ['(?=.*[a-z])', 'lookaround'],
  ['(?<=a)b', 'lookbehind'],
  ['(a)\\1', 'backreference'],
  ['\\u0041', 'RE2 has no \\u escape'],
  ['\\x41', 'conservative filter'],
  ['a*+', 'possessive'],
  ['[[:digit:]]', 'POSIX'],
].map(([pattern, fragment]) => ({
  name: `unsafe pattern ${pattern}`,
  schema: objectSchema({ code: { pattern } }),
  expectedErrors: [
    {
      code: 'unsupported-key',
      path: '/properties/code/pattern',
      messageContains: [fragment, 'nothing is approximated'],
    },
  ],
}))

/** 306: independent unsupported keys across the document are all collected. */
const CROSS_DOCUMENT_ROW: ConversionRow = {
  name: 'independent unsupported keys across the document all collected',
  schema: {
    title: 't',
    type: 'object',
    $id: 'https://example.com/x',
    additionalProperties: false,
    properties: { a: { type: 'string', format: 'uuid' }, b: { minimum: 0, multipleOf: 2 } },
  },
  expectedErrors: [
    { code: 'unsupported-key', path: '/$id' },
    { code: 'unsupported-key', path: '/additionalProperties' },
    { code: 'unsupported-key', path: '/properties/a/format' },
    { code: 'unsupported-key', path: '/properties/b/multipleOf' },
  ],
}

const UNSUPPORTED_KEY_ROWS: readonly ConversionRow[] = [
  ...ROOT_KEY_ROWS,
  PROPERTY_KEY_ROW,
  EXCLUSIVE_BOUNDS_ROW,
  ...UNSAFE_PATTERN_ROWS,
  CROSS_DOCUMENT_ROW,
]

describe('unsupported keys: every key outside the subset is reported', () => {
  it.each(UNSUPPORTED_KEY_ROWS)('$name', (row) => {
    assertConversionRow(row)
  })
})

// ---------------------------------------------------------------------------
// Type mapping
// ---------------------------------------------------------------------------

/** 356: non-object-rooted schemas stop at the root with a single error. */
const NON_OBJECT_ROOT_ROWS: readonly ConversionRow[] = [
  { root: {}, fragment: 'declares no "type"', label: 'no type' },
  { root: { type: 'array' }, fragment: 'only object-rooted', label: 'type array' },
  {
    root: { type: ['object', 'string'] },
    fragment: 'only object-rooted',
    label: 'type union including string',
  },
  { root: { type: 'string' }, fragment: 'only object-rooted', label: 'type string' },
].map(({ root, fragment, label }) => ({
  name: `non-object-rooted root (${label})`,
  schema: { title: 't', ...root, properties: { a: { type: 'string' } } },
  expectedErrors: [{ code: 'unsupported-type', path: '/type', messageContains: [fragment] }],
}))

/** 375: property types with no honest vocabulary target. */
const UNMAPPABLE_TYPE_ROWS: readonly ConversionRow[] = ['array', 'object', 'null'].map((type) => ({
  name: `property type ${type} has no vocabulary target`,
  schema: objectSchema({ a: { type } }),
  expectedErrors: [
    {
      code: 'unsupported-type',
      path: '/properties/a/type',
      messageContains: ['no honest target in the contract type vocabulary'],
    },
  ],
}))

const TYPE_MAPPING_ROWS: readonly ConversionRow[] = [
  // 166: the type-array form matches the string form.
  {
    name: 'type-array form: string form ["object"]/["integer"]',
    schema: { title: 'a', type: 'object', properties: { n: { type: 'integer' } } },
    expectedContract: {
      format: 'v1',
      metadata: { name: 'a', version: 1 },
      columns: [{ name: 'n', type: 'BIGINT' }],
    },
  },
  {
    name: 'type-array form: array form ["object"]/["integer"]',
    schema: { title: 'a', type: ['object'], properties: { n: { type: ['integer'] } } },
    expectedContract: {
      format: 'v1',
      metadata: { name: 'a', version: 1 },
      columns: [{ name: 'n', type: 'BIGINT' }],
    },
  },
  ...NON_OBJECT_ROOT_ROWS,
  ...UNMAPPABLE_TYPE_ROWS,
  // 388: unions beyond the single-element array form (no silent null-stripping)
  {
    name: 'type union with null: no single honest declared-type',
    schema: objectSchema({ a: { type: ['string', 'null'] } }),
    expectedErrors: [
      { code: 'unsupported-type', messageContains: ['no single honest declared-type'] },
    ],
  },
  {
    name: 'empty type array: empty type array',
    schema: objectSchema({ a: { type: [] } }),
    expectedErrors: [{ messageContains: ['empty type array'] }],
  },
  // 396: a property without type simply has no declared-type rule.
  {
    name: 'property without type has no declared-type rule',
    schema: objectSchema({ a: { minimum: 0 } }),
    expectedContract: {
      format: 'v1',
      metadata: { name: 't', version: 1 },
      columns: [{ name: 'a', min: 0 }],
    },
  },
]

describe('type mapping', () => {
  it.each(TYPE_MAPPING_ROWS)('$name', (row) => {
    assertConversionRow(row)
  })
})

// ---------------------------------------------------------------------------
// enum / bounds / required mapping
// ---------------------------------------------------------------------------

describe('enum mapping', () => {
  it.each<[name: string, property: unknown, expectedAllowedValues: readonly unknown[]]>([
    // maps string, number, boolean and mixed-kind enums (m5-0 entry kinds allow all)
    ['string enum', { enum: ['US', 'GB'] }, ['US', 'GB']],
    ['number enum', { enum: [0, 1.5, -3] }, [0, 1.5, -3]],
    ['boolean enum', { enum: [true, false] }, [true, false]],
    ['mixed-kind enum', { enum: ['US', 5, true] }, ['US', 5, true]],
    // preserves an empty enum as the real constraint allowed-values: []
    ['empty enum', { enum: [] }, []],
  ])('accepts %s and preserves its entries', (_name, property, expectedAllowedValues) => {
    const { contract } = convertOk(objectSchema({ a: property }))
    expect(contract.columns).toEqual([{ name: 'a', allowedValues: expectedAllowedValues }])
  })

  it.each<[name: string, schema: unknown, expectedErrors: readonly ErrorExpectation[]]>([
    // rejects null entries (nullness is required/max-null-share territory), objects and arrays
    [
      'null entry',
      objectSchema({ a: { enum: ['ok', null] } }),
      [
        {
          code: 'wrong-type',
          path: '/properties/a/enum/1',
          messageContains: ['null membership is not expressible'],
        },
      ],
    ],
    [
      'object entry',
      objectSchema({ a: { enum: ['ok', { nested: true }] } }),
      [
        {
          code: 'wrong-type',
          path: '/properties/a/enum/1',
          messageContains: ['got an object'],
        },
      ],
    ],
    [
      'array entry [1]',
      objectSchema({ a: { enum: ['ok', [1]] } }),
      [
        {
          code: 'wrong-type',
          path: '/properties/a/enum/1',
          messageContains: ['got an array'],
        },
      ],
    ],
    [
      'array entry ["nested"]',
      objectSchema({ a: { enum: ['ok', ['nested']] } }),
      [
        {
          code: 'wrong-type',
          path: '/properties/a/enum/1',
          messageContains: ['got an array'],
        },
      ],
    ],
    // a non-array enum is a wrong-type error
    [
      'non-array enum',
      objectSchema({ a: { enum: 'US' } }),
      [{ code: 'wrong-type', path: '/properties/a/enum' }],
    ],
  ])('rejects %s', (_name, schema, expectedErrors) => {
    const { errors } = convertFailing(schema)
    expectErrors(errors, expectedErrors)
  })
})

const TWO_TO_53 = 9007199254740992

/** Hostile Infinity bound built with an own property so it survives object literals. */
const NON_FINITE_BOUND_SCHEMA = objectSchema({})
Object.defineProperty(NON_FINITE_BOUND_SCHEMA.properties, 'a', {
  enumerable: true,
  value: { minimum: Number.POSITIVE_INFINITY },
})

const BOUNDS_ROWS: readonly ConversionRow[] = [
  // maps inclusive bounds and keeps derived min>max an error (mirrors m5-0)
  {
    name: 'min > max: derived error points at maximum',
    schema: objectSchema({ a: { minimum: 10, maximum: 5 } }),
    expectedErrors: [
      {
        code: 'out-of-range',
        path: '/properties/a/maximum',
        messageContains: ['maximum (5) must be ≥ minimum (10)'],
      },
    ],
  },
  {
    name: 'equal min and max accepted',
    schema: objectSchema({ a: { minimum: 5, maximum: 5 } }),
    expectedContract: {
      format: 'v1',
      metadata: { name: 't', version: 1 },
      columns: [{ name: 'a', min: 5, max: 5 }],
    },
  },
  // bounds carry exactly the numbers given (2^53 boundary pin): 2^53 is
  // exactly representable and round-trips through m5-0's comparator (the
  // written-literal gate's acceptance, scoped to parsed values — see the
  // module doc's numerics section).
  {
    name: '2^53 bounds accepted exactly and round-trip',
    schema: objectSchema({ a: { minimum: TWO_TO_53, maximum: TWO_TO_53 } }),
    expectedContract: {
      format: 'v1',
      metadata: { name: 't', version: 1 },
      columns: [{ name: 'a', min: TWO_TO_53, max: TWO_TO_53 }],
    },
    roundTrips: true,
  },
  // non-numbers and non-finite numbers (hostile) are typed errors
  {
    name: 'string minimum: wrong-type',
    schema: objectSchema({ a: { minimum: '0' } }),
    expectedErrors: [{ code: 'wrong-type', path: '/properties/a/minimum' }],
  },
  {
    name: 'non-finite Infinity minimum: out-of-range',
    schema: NON_FINITE_BOUND_SCHEMA,
    expectedErrors: [{ code: 'out-of-range', path: '/properties/a/minimum' }],
  },
]

describe('minimum/maximum mapping', () => {
  it.each(BOUNDS_ROWS)('$name', (row) => {
    assertConversionRow(row)
  })
})

const REQUIRED_ROWS: readonly ConversionRow[] = [
  // marks the named properties required
  {
    name: 'marks the named properties required',
    schema: objectSchema(
      { a: { type: 'string' }, b: { type: 'string' }, c: { type: 'string' } },
      { required: ['a', 'c'] },
    ),
    expectedContract: {
      format: 'v1',
      metadata: { name: 't', version: 1 },
      columns: [
        { name: 'a', type: 'VARCHAR', required: true },
        { name: 'b', type: 'VARCHAR' },
        { name: 'c', type: 'VARCHAR', required: true },
      ],
    },
  },
  // an empty required array is fine
  {
    name: 'empty required array is fine',
    schema: objectSchema({ a: { type: 'string' } }, { required: [] }),
    expectedContract: {
      format: 'v1',
      metadata: { name: 't', version: 1 },
      columns: [{ name: 'a', type: 'VARCHAR' }],
    },
  },
  // names without a properties entry are unknown-key errors (m5-0 unknown-column strictness)
  {
    name: 'name without properties entry is unknown-key',
    schema: objectSchema({ a: {} }, { required: ['ghost'] }),
    expectedErrors: [{ code: 'unknown-key', path: '/required/0', messageContains: ['"ghost"'] }],
  },
  // duplicate names are duplicate-key errors at the second occurrence
  {
    name: 'duplicate required name reported at second occurrence',
    schema: objectSchema({ a: {} }, { required: ['a', 'a'] }),
    expectedErrors: [{ code: 'duplicate-key', path: '/required/1' }],
  },
  // non-string entries and non-array values are wrong-type errors
  {
    name: 'non-string required entry: wrong-type',
    schema: objectSchema({ a: {} }, { required: ['a', 5] }),
    expectedErrors: [{ code: 'wrong-type', path: '/required/1' }],
  },
  {
    name: 'non-array required value: wrong-type',
    schema: objectSchema({ a: {} }, { required: 'a' }),
    expectedErrors: [{ code: 'wrong-type', path: '/required' }],
  },
  // Round-2 review pin: `required` used to be walked only when a readable
  // `properties` existed, so this shape converted (wrongly) to a
  // validates-nothing `columns: []` contract.
  {
    name: 'non-empty required without properties errors for every name',
    schema: { title: 't', type: 'object', required: ['ghost'] },
    expectedErrors: [{ code: 'unknown-key', path: '/required/0', messageContains: ['"ghost"'] }],
  },
  // An empty `required` carries no constraint, so there is nothing to drop:
  // it converts, exactly like the no-required empty schema.
  {
    name: 'empty required without properties converts with columns: []',
    schema: { title: 't', type: 'object', required: [] },
    expectedContract: {
      format: 'v1',
      metadata: { name: 't', version: 1 },
      columns: [],
    },
    canonicalEquals: 'format: v1\nname: t\nversion: 1\n',
  },
  // required is walked even when properties is malformed (all independent errors collected)
  {
    name: 'required walked even when properties is malformed',
    schema: {
      title: 't',
      type: 'object',
      properties: 5,
      required: ['ghost'],
    },
    expectedErrors: [
      { code: 'wrong-type', path: '/properties' },
      { code: 'unknown-key', path: '/required/0' },
    ],
  },
]

describe('required mapping', () => {
  it.each(REQUIRED_ROWS)('$name', (row) => {
    assertConversionRow(row)
  })

  it('required without properties behaves exactly like properties: {} (no unrelated-key dependence)', () => {
    // Every entry is typed at its own pointer — unknown names once per
    // occurrence (duplicates included), non-string entries as wrong-type —
    // and the error list is byte-identical to the same array against
    // `properties: {}`.
    const without = { title: 't', type: 'object', required: ['a', 'ghost', 'a', 5] }
    const withEmpty = { ...without, properties: {} }
    expect(convertFailing(without).errors).toEqual(convertFailing(withEmpty).errors)
    expect(convertFailing(without).errors.map((error) => [error.code, error.path])).toEqual([
      ['unknown-key', '/required/0'],
      ['unknown-key', '/required/1'],
      ['unknown-key', '/required/2'],
      ['wrong-type', '/required/3'],
    ])
  })
})

const METADATA_ROWS: readonly ConversionRow[] = [
  // title is required — absent, empty and non-string are typed errors
  {
    name: 'title missing: missing-key',
    schema: { type: 'object', properties: {} },
    expectedErrors: [{ code: 'missing-key', path: '/title' }],
  },
  {
    name: 'title empty: out-of-range',
    schema: { title: '', type: 'object', properties: {} },
    expectedErrors: [{ code: 'out-of-range', path: '/title' }],
  },
  {
    name: 'title non-string: wrong-type',
    schema: { title: 5, type: 'object', properties: {} },
    expectedErrors: [{ code: 'wrong-type', path: '/title' }],
  },
  // $schema is accepted and ignored when a string; non-strings are reported
  {
    name: '$schema string accepted and ignored',
    schema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 't',
      type: 'object',
      properties: {},
    },
    expectedContract: {
      format: 'v1',
      metadata: { name: 't', version: 1 },
      columns: [],
    },
    canonicalNotContains: 'json-schema.org',
  },
  {
    name: '$schema non-string: wrong-type',
    schema: { $schema: 42, title: 't', type: 'object', properties: {} },
    expectedErrors: [{ code: 'wrong-type', path: '/$schema' }],
  },
  // version is always 1 (JSON Schema has no contract-revision concept in the subset)
  {
    name: 'version is always 1',
    schema: objectSchema({}),
    expectedContract: {
      format: 'v1',
      metadata: { name: 't', version: 1 },
      columns: [],
    },
  },
]

describe('metadata mapping', () => {
  it.each(METADATA_ROWS)('$name', (row) => {
    assertConversionRow(row)
  })
})

// ---------------------------------------------------------------------------
// Path scheme
// ---------------------------------------------------------------------------

describe('paths are RFC 6901 JSON Pointers with escaping', () => {
  it('escapes ~ and / in property names', () => {
    const { errors } = convertFailing(
      objectSchema({ 'a/b': { type: 'string', pattern: '(?=?' }, 'c~d': { type: 'array' } }),
    )
    expect(errors.map((error) => error.path)).toEqual([
      '/properties/a~1b/pattern',
      '/properties/c~0d/type',
    ])
  })
})

// ---------------------------------------------------------------------------
// Hostile totality probes
// ---------------------------------------------------------------------------

/** An object with an own enumerable `toString` key shadowing the inherited method. */
const HOSTILE_TO_STRING_KEY_SCHEMA = (() => {
  const hostile: Record<string, unknown> = { title: 't', type: 'object', properties: {} }
  Object.defineProperty(hostile, 'toString', {
    enumerable: true,
    value: { not: 'a function' },
  })
  return hostile
})()

const HOSTILE_SIMPLE_ROWS: readonly ConversionRow[] = [
  // non-object inputs yield exactly one wrong-type error
  { label: 'null', input: null },
  { label: 'undefined', input: undefined },
  { label: '42', input: 42 },
  { label: 'string schema', input: 'schema' },
  { label: 'true', input: true },
  { label: 'empty array', input: [] },
  { label: 'one-element array', input: ['a'] },
  { label: 'function', input: () => 1 },
].map(({ label, input }) => ({
  name: `non-object input: ${label}`,
  schema: input,
  expectedErrors: [{ code: 'wrong-type', path: '' }],
}))

const HOSTILE_SIMPLE_ROWS_ALL: readonly ConversionRow[] = [
  ...HOSTILE_SIMPLE_ROWS,
  // prototype-spelling keys are honest unsupported-key reports, never inherited lookups
  {
    name: 'own __proto__ root key reported at /__proto__',
    schema: JSON.parse('{"title":"t","type":"object","properties":{},"__proto__":{"polluted":1}}'),
    expectedErrors: [{ code: 'unsupported-key', path: '/__proto__' }],
  },
  {
    name: 'own toString root key reported at /toString',
    schema: HOSTILE_TO_STRING_KEY_SCHEMA,
    expectedErrors: [{ code: 'unsupported-key', path: '/toString' }],
  },
  // boolean schemas are reported (wrong-type), not treated as constraints
  {
    name: 'boolean property schema reported wrong-type',
    schema: JSON.parse('{"title":"t","type":"object","properties":{"a":true}}'),
    expectedErrors: [{ code: 'wrong-type', path: '/properties/a' }],
  },
  // a ["__proto__"] type array hits no prototype member — plain unsupported-type
  {
    name: 'type array ["__proto__"] has no prototype member',
    schema: objectSchema({ a: { type: ['__proto__'] } }),
    expectedErrors: [
      {
        code: 'unsupported-type',
        path: '/properties/a/type',
        messageContains: ['"__proto__"'],
      },
    ],
  },
  {
    name: 'type array ["constructor"] has no prototype member',
    schema: objectSchema({ a: { type: ['constructor'] } }),
    expectedErrors: [{ code: 'unsupported-type' }],
  },
]

describe('totality: hostile inputs produce typed errors, never throws', () => {
  it.each(HOSTILE_SIMPLE_ROWS_ALL)('$name', (row) => {
    assertConversionRow(row)
  })

  it('hostile property NAMES become plain column names and round-trip', () => {
    const { contract } = convertOk(
      JSON.parse(
        '{"title":"t","type":"object","properties":{"__proto__":{"type":"string"},"constructor":{"type":"string"},"hasOwnProperty":{"type":"string"}}}',
      ),
    )
    expect(contract.columns.map((column) => column.name)).toEqual([
      '__proto__',
      'constructor',
      'hasOwnProperty',
    ])
    // The AST is built as plain data (no dynamic-key assignment), so these
    // names cannot have touched any prototype — and the m5-0 parse agrees.
    expect(parseContract(serializeContract(contract))).toEqual({ ok: true, contract })
  })

  it('throwing getters degrade to typed unreadable errors at the right paths', () => {
    const throwingGetter = (): unknown => {
      const target: Record<string, unknown> = {}
      Object.defineProperty(target, 'x', {
        enumerable: true,
        get() {
          throw new Error('boom')
        },
      })
      return target
    }
    // title getter
    const schema: Record<string, unknown> = { type: 'object', properties: {} }
    Object.defineProperty(schema, 'title', {
      enumerable: true,
      get() {
        throw new Error('boom')
      },
    })
    const titleResult = convertFailing(schema)
    expect(titleResult.errors).toEqual([
      expect.objectContaining({ code: 'wrong-type', path: '/title' }),
    ])
    // a property schema delivered by a getter that hands back a hostile object
    const parent: Record<string, unknown> = { title: 't', type: 'object' }
    Object.defineProperty(parent, 'properties', { enumerable: true, get: throwingGetter })
    const propertiesResult = convertFailing(parent)
    expect(propertiesResult.errors).toEqual([
      expect.objectContaining({ code: 'wrong-type', path: '/properties/x' }),
    ])
    // a property schema whose `type` value getter throws
    const nested: Record<string, unknown> = { title: 't', type: 'object', properties: {} }
    Object.defineProperty(nested, 'properties', {
      enumerable: true,
      value: { a: throwingGetter() },
    })
    // `a` is a plain object here; make its `type` throw instead
    const inner: Record<string, unknown> = {}
    Object.defineProperty(inner, 'type', {
      enumerable: true,
      get() {
        throw new Error('boom')
      },
    })
    nested.properties = { a: inner }
    const typeResult = convertFailing(nested)
    expect(typeResult.errors).toEqual([
      expect.objectContaining({ code: 'wrong-type', path: '/properties/a/type' }),
    ])
  })

  it('hostile proxies refusing key enumeration and circular structures degrade to typed errors', () => {
    // a proxy that refuses key enumeration degrades to a typed error
    const hostileProxy = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('no enumeration')
        },
      },
    )
    const rootResult = convertFailing(hostileProxy)
    expect(rootResult.errors).toEqual([expect.objectContaining({ code: 'wrong-type', path: '' })])
    const schema = { title: 't', type: 'object', properties: hostileProxy }
    const propertiesResult = convertFailing(schema)
    expect(propertiesResult.errors).toEqual([
      expect.objectContaining({ code: 'wrong-type', path: '/properties' }),
    ])
    // circular structures are safe (the walk never recurses into unsupported values)
    const property: Record<string, unknown> = { properties: null }
    property.properties = property // self-referencing value under an unsupported key
    const result = jsonSchemaToContract(objectSchema({ a: property }))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.map((error) => error.path)).toEqual(['/properties/a/properties'])
    }
  })

  it('array proxies and throwing index getters degrade to typed errors', () => {
    // a proxy over an array that throws on any read degrades to typed errors
    const hostileArrayProxy = new Proxy([] as unknown[], {
      get() {
        throw new Error('no reads')
      },
    })
    const enumResult = convertFailing(objectSchema({ a: { enum: hostileArrayProxy } }))
    expect(enumResult.errors).toEqual([
      expect.objectContaining({ code: 'wrong-type', path: '/properties/a/enum' }),
    ])
    const requiredResult = convertFailing(objectSchema({ a: {} }, { required: hostileArrayProxy }))
    expect(requiredResult.errors).toEqual([
      expect.objectContaining({ code: 'wrong-type', path: '/required' }),
    ])

    // throwing index getters on arrays degrade to typed errors
    const arrayWithThrowingGetter = (): unknown[] => {
      const array: unknown[] = []
      Object.defineProperty(array, 0, {
        enumerable: true,
        get() {
          throw new Error('boom')
        },
      })
      return array
    }
    // property type array
    const typeResult = convertFailing(objectSchema({ a: { type: arrayWithThrowingGetter() } }))
    expect(typeResult.errors).toEqual([
      expect.objectContaining({ code: 'wrong-type', path: '/properties/a/type' }),
    ])
    // enum element
    const enumArray: unknown[] = ['ok']
    Object.defineProperty(enumArray, 1, {
      enumerable: true,
      get() {
        throw new Error('boom')
      },
    })
    const directEnumResult = convertFailing(objectSchema({ a: { enum: enumArray } }))
    expect(directEnumResult.errors).toEqual([
      expect.objectContaining({ code: 'wrong-type', path: '/properties/a/enum/1' }),
    ])
    // required element
    const requiredArray: unknown[] = []
    Object.defineProperty(requiredArray, 0, {
      enumerable: true,
      get() {
        throw new Error('boom')
      },
    })
    const requiredElementResult = convertFailing(
      objectSchema({ a: {} }, { required: requiredArray }),
    )
    expect(requiredElementResult.errors).toEqual([
      expect.objectContaining({ code: 'wrong-type', path: '/required/0' }),
    ])
    // root type array
    const rootTypeResult = convertFailing({
      title: 't',
      type: arrayWithThrowingGetter(),
      properties: {},
    })
    expect(rootTypeResult.errors).toEqual([
      expect.objectContaining({ code: 'unsupported-type', path: '/type' }),
    ])
  })
})

describe('adversarial hardening: prototype lookups, throwing index getters, ±0', () => {
  it('-0 normalizes to 0 (the m5-0 ±0-is-one-value rule; keeps the round trip exact)', () => {
    const { contract } = convertOk(objectSchema({ a: { enum: [-0], minimum: -0 } }))
    expect(contract.columns[0]?.allowedValues).toEqual([0])
    expect(contract.columns[0]?.min).toBe(0)
    expect(Object.is(contract.columns[0]?.min, -0)).toBe(false)
    expect(parseContract(serializeContract(contract))).toEqual({ ok: true, contract })
  })
})

// ---------------------------------------------------------------------------
// Seeded property suites
// ---------------------------------------------------------------------------

/** Property-name pool for generated schemas. */
const SCHEMA_COLUMN_POOL = ['id', 'email', 'country', 'age', 'score', 'flag', 'note', 'ratio']

/** RE2-subset-safe pattern pool (no rejected constructs, no quote-hostile characters). */
const SAFE_PATTERN_POOL = [
  '^[A-Z]{2}$',
  '^\\d{4}-\\d{2}-\\d{2}$',
  'user_[0-9]+',
  '@example\\.com$',
  '^(a|b)+c?',
  '[a-z-]+_[0-9]{1,3}',
  '(?i)^(abc|def)$',
  '(?:prefix)?[0-9]{2,4}',
  '(?P<code>[A-Z]\\d)',
]

const ENUM_STRINGS = ['US', 'GB', 'DE', 'FR', 'has space', 'ünï']
const ENUM_NUMBERS = [0, 1, 2, 100, -5, 0.25, 1.5]

/** Generate one in-subset property schema (rules drawn independently). */
function genProperty(rng: TestRng): Record<string, unknown> {
  const property: Record<string, unknown> = {}
  if (rng.bool(0.7)) {
    const spelling = rng.pick(['string', 'integer', 'number', 'boolean'] as const)
    property.type = rng.bool(0.8) ? spelling : [spelling]
  }
  if (rng.bool(0.4)) {
    const kind = rng.int(0, 3)
    const count = rng.int(0, 4)
    const values: unknown[] = []
    for (let i = 0; i < count; i++) {
      if (kind === 0) values.push(rng.pick(ENUM_STRINGS))
      else if (kind === 1) values.push(rng.pick(ENUM_NUMBERS))
      else if (kind === 2) values.push(rng.bool())
      else values.push(rng.pick([...ENUM_STRINGS, ...ENUM_NUMBERS, true, false])) // mixed kinds
    }
    property.enum = values
  }
  if (rng.bool(0.5)) {
    const minimum = rng.int(-1000, 1000)
    property.minimum = minimum
    if (rng.bool(0.7)) property.maximum = minimum + rng.int(0, 5000) // min ≤ max guaranteed
  } else if (rng.bool(0.3)) {
    property.maximum = rng.int(-1000, 1000)
  }
  if (rng.bool(0.4)) property.pattern = rng.pick(SAFE_PATTERN_POOL)
  return property
}

/** Generate one in-subset object-rooted schema. */
function genSchema(rng: TestRng): Record<string, unknown> {
  const names = rng.shuffle(SCHEMA_COLUMN_POOL).slice(0, rng.int(1, SCHEMA_COLUMN_POOL.length))
  const properties: Record<string, unknown> = {}
  for (const name of names) properties[name] = genProperty(rng)
  const schema: Record<string, unknown> = {
    title: `schema-${rng.int(0, 99)}`,
    type: rng.bool(0.8) ? 'object' : ['object'],
    properties,
  }
  if (rng.bool(0.5)) schema.$schema = 'https://json-schema.org/draft/2020-12/schema'
  if (rng.bool(0.4)) schema.description = `Generated schema ${rng.int(0, 99)}`
  if (rng.bool(0.7)) {
    schema.required = rng.shuffle(names).slice(0, rng.int(1, names.length))
  }
  return schema
}

describe('property: conversions always round-trip through the m5-0 parser', () => {
  const SEED_ROUND_TRIP = 20260924
  const ROUND_TRIP_CASES = 400

  it(`converts and round-trips ${ROUND_TRIP_CASES} generated in-subset schemas (seed ${SEED_ROUND_TRIP})`, () => {
    const rng = makeTestRng(SEED_ROUND_TRIP)
    let columnsObserved = 0
    for (let i = 0; i < ROUND_TRIP_CASES; i++) {
      const schema = genSchema(rng)
      const result = jsonSchemaToContract(schema)
      // The generator stays inside the documented subset: every case converts.
      expect(result).toEqual({ ok: true, contract: (result as { contract: ContractV1 }).contract })
      if (!result.ok) return
      expect(result.contract.metadata.version).toBe(1)
      columnsObserved += result.contract.columns.length
      // The done-when: adapter output ALWAYS parses as a valid m5-0
      // contract — and the round trip is exact (the re-parsed AST equals
      // the produced one, so the adapter emits the normalized shape).
      const text = serializeContract(result.contract)
      expect(parseContract(text)).toEqual({ ok: true, contract: result.contract })
      expect(
        serializeContract((parseContract(text) as { ok: true; contract: ContractV1 }).contract),
      ).toBe(text)
    }
    // Non-vacuity: the corpus is not empty of real conversions.
    expect(columnsObserved).toBeGreaterThan(ROUND_TRIP_CASES)
  })
})

// ---------------------------------------------------------------------------
// Seeded property suite — the round-2 escape vector: `required` without a
// `properties` key. The in-subset generator above must stay convertible, so
// it can never emit these shapes; this dedicated suite generates them (new
// seed, existing suites' seeds untouched) and pins the failure shape: every
// entry typed at its own pointer, duplicates per occurrence, and the empty
// array converting with columns: [] and an exact round trip.
// ---------------------------------------------------------------------------

describe('property: required without properties is typed per entry, never dropped', () => {
  const SEED_REQUIRED_WITHOUT_PROPERTIES = 20260920
  const REQUIRED_WITHOUT_PROPERTIES_CASES = 400

  it(`keeps every entry typed across ${REQUIRED_WITHOUT_PROPERTIES_CASES} generated required-without-properties schemas (seed ${SEED_REQUIRED_WITHOUT_PROPERTIES})`, () => {
    const rng = makeTestRng(SEED_REQUIRED_WITHOUT_PROPERTIES)
    let unknownKeyErrors = 0
    let emptyRequiredConversions = 0
    for (let i = 0; i < REQUIRED_WITHOUT_PROPERTIES_CASES; i++) {
      // No `properties` key — the exact shape the review called out. The
      // doubled pool makes duplicate names occur; each occurrence must get
      // its own typed error.
      const required = rng
        .shuffle([...SCHEMA_COLUMN_POOL, ...SCHEMA_COLUMN_POOL])
        .slice(0, rng.int(0, SCHEMA_COLUMN_POOL.length))
      const schema: Record<string, unknown> = {
        title: `req-only-${rng.int(0, 99)}`,
        type: rng.bool(0.8) ? 'object' : ['object'],
        required,
      }
      const result = jsonSchemaToContract(schema)
      if (required.length === 0) {
        // An empty `required` carries no constraint — it converts, with
        // `columns: []`, and (as always) the result round-trips exactly.
        expect(result, JSON.stringify(schema)).toEqual({
          ok: true,
          contract: {
            format: 'v1',
            metadata: { name: schema.title, version: 1 },
            columns: [],
          },
        })
        if (!result.ok) return // narrowed for TS; toEqual above already failed otherwise
        emptyRequiredConversions++
        const text = serializeContract(result.contract)
        expect(parseContract(text)).toEqual({ ok: true, contract: result.contract })
      } else {
        expect(result.ok, JSON.stringify(schema)).toBe(false)
        if (result.ok) return // narrowed for TS
        expect(result.errors, JSON.stringify(schema)).toHaveLength(required.length)
        result.errors.forEach((error, index) => {
          expect(error.code, JSON.stringify(schema)).toBe('unknown-key')
          expect(error.path, JSON.stringify(schema)).toBe(`/required/${index}`)
          expect(error.message, JSON.stringify(schema)).toContain(JSON.stringify(required[index]))
          unknownKeyErrors++
        })
      }
    }
    // Non-vacuity: both arms of the generator are exercised.
    expect(unknownKeyErrors).toBeGreaterThan(0)
    expect(emptyRequiredConversions).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// Hostile fuzz: totality + the round-trip property over hostile inputs
// ---------------------------------------------------------------------------

/** Values a hostile caller might inject (getter objects, prototypes, weird scalars). */
function hostileValues(): readonly unknown[] {
  const throwing: Record<string, unknown> = {}
  Object.defineProperty(throwing, 'x', {
    enumerable: true,
    get() {
      throw new Error('boom')
    },
  })
  const circular: Record<string, unknown> = {}
  circular.self = circular
  return [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    2 ** 53,
    -0,
    5e-324,
    Number.MAX_VALUE,
    null,
    undefined,
    true,
    false,
    0,
    '',
    'x',
    [],
    [1, 2],
    () => 1,
    Symbol('x'),
    new Date(0),
    /x/,
    Object.create(null),
    new Proxy({}, {}),
    throwing,
    circular,
    JSON.parse('{"__proto__": {"polluted": 1}}'),
    { toString: 42, valueOf: 7 },
  ]
}

/** Apply one hostile mutation to a generated schema (or replace it). */
function mutateSchema(rng: TestRng, base: Record<string, unknown>): unknown {
  const pool = hostileValues()
  const properties = base.properties as Record<string, unknown>
  const names = Object.keys(properties)
  switch (rng.int(0, 8)) {
    case 0:
      return rng.pick(pool) // replace the whole input
    case 1: {
      const copy: Record<string, unknown> = { ...base }
      copy[rng.pick(Object.keys(base))] = rng.pick(pool)
      return copy
    }
    case 2: {
      const hostile: Record<string, unknown> = { ...base }
      Object.defineProperty(hostile, 'injected', {
        enumerable: true,
        value: rng.pick(pool),
      })
      return hostile
    }
    case 3: {
      const copy: Record<string, unknown> = { ...base }
      Object.defineProperty(copy, '__proto__', {
        enumerable: true,
        value: rng.pick(pool),
      })
      return copy
    }
    case 4:
      properties[rng.pick(names)] = rng.pick(pool)
      return base
    case 5: {
      const name = rng.pick(names)
      const property = properties[name]
      if (
        typeof property === 'object' &&
        property !== null &&
        !Array.isArray(property) &&
        !Object.isFrozen(property)
      ) {
        ;(property as Record<string, unknown>)[
          rng.pick(['type', 'enum', 'minimum', 'maximum', 'pattern', 'format'])
        ] = rng.pick(pool)
      }
      return base
    }
    case 6: {
      const name = rng.pick(names)
      const property = properties[name]
      if (
        typeof property === 'object' &&
        property !== null &&
        !Array.isArray(property) &&
        !Object.isFrozen(property) &&
        Array.isArray((property as Record<string, unknown>).enum)
      ) {
        ;(property as Record<string, unknown>).enum = [
          ...((property as Record<string, unknown>).enum as unknown[]),
          rng.pick(pool),
        ]
      }
      return base
    }
    case 7: {
      const copy: Record<string, unknown> = { ...base }
      copy.required = rng.pick(pool)
      return copy
    }
    default: {
      const copy: Record<string, unknown> = { ...base }
      copy.required = [
        ...(Array.isArray(base.required) ? (base.required as string[]) : []),
        rng.pick(names),
      ] // likely duplicate
      return copy
    }
  }
}

describe('property: the adapter never throws on hostile input; ok output always round-trips', () => {
  const SEED_HOSTILE = 20260925
  const HOSTILE_CASES = 2000

  it(`survives ${HOSTILE_CASES} hostile mutations (seed ${SEED_HOSTILE}); every ok result round-trips exactly`, () => {
    const rng = makeTestRng(SEED_HOSTILE)
    let okCount = 0
    let errorCount = 0
    for (let i = 0; i < HOSTILE_CASES; i++) {
      const input = mutateSchema(rng, genSchema(rng))
      let result: JsonSchemaAdapterResult | undefined
      expect(() => {
        result = jsonSchemaToContract(input)
      }).not.toThrow()
      if (result === undefined) throw new Error('unreachable: jsonSchemaToContract always returns')
      if (result.ok) {
        okCount++
        // Even on hostile input, a produced contract is a valid m5-0
        // contract, and the round trip is exact (the internal-invariant
        // shield makes this hold by construction; pinned here by sampling
        // the whole hostile corpus).
        const text = serializeContract(result.contract)
        expect(parseContract(text)).toEqual({ ok: true, contract: result.contract })
      } else {
        errorCount++
        for (const error of result.errors) {
          expect(typeof error.code).toBe('string')
          expect(typeof error.path).toBe('string')
          expect(typeof error.message).toBe('string')
        }
      }
    }
    // Non-vacuity: the corpus exercises both outcomes.
    expect(okCount).toBeGreaterThan(0)
    expect(errorCount).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// Error rendering sanity (describeContractError is YAML-side; adapter errors
// render from their own fields — the pin keeps the shape honest)
// ---------------------------------------------------------------------------

describe('adapter errors are plain renderable data', () => {
  it('errors carry code, message and pointer path — no line/column by design', () => {
    const { errors } = convertFailing({
      title: 't',
      type: 'object',
      properties: { a: { type: 'string', if: {} } },
    })
    for (const error of errors) {
      expect(Object.keys(error).sort()).toEqual(['code', 'message', 'path'])
      // The pointer lives in the dedicated path field (no line/column — the
      // input is a parsed value, not text).
      expect(error.path).toBe('/properties/a/if')
    }
  })
})
