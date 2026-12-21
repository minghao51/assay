// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { ContractV1 } from './ast'
import type { ContractError } from './errors'
import { parseContract } from './parse'
import { serializeContract } from './serialize'
import { describeContractError } from './errors'

/**
 * Parse a document that must fail, returning the typed errors. Narrows the
 * union for the pins below (the guard expectation doubles as the pin).
 */
function parseFailing(text: string): { ok: false; errors: readonly ContractError[] } {
  const result = parseContract(text)
  expect(result.ok).toBe(false)
  return result as { ok: false; errors: readonly ContractError[] }
}

/**
 * Golden pins (m5-0). Committed as test files inside the package per the
 * queue (not in `fixtures/`): canonical YAML ↔ AST pairs, malformed-input
 * typed-error pins (line/column and message substance), and normalization
 * pins. The canonical texts are byte-exact — the canonical serializer is a
 * reviewed surface.
 *
 * Folded per the approved test audit: the messy golden parse/canonicalize
 * pair, an imprecise-number reject table, an exact-spelling accept table,
 * and a malformed/typed-error table. Each row names itself and carries its
 * own expected AST/error subset; the NUL table and standalone golden rows
 * remain separate.
 */

/** Golden A — every v1 rule kind in one contract; the canonical byte pin. */
const GOLDEN_A_YAML = `format: v1
name: customers-quality
version: 2
description: Quality gates for the customers feed
columns:
  - name: customer_id
    type: BIGINT
    required: true
    unique: true
  - name: email
    required: true
    regex: ^[^@]+@[^@]+\\.[^@]+$
    max-null-share: 0
  - name: country
    type: VARCHAR
    allowed-values: [ US, GB, DE ]
    min-distinct-share: 0.5
  - name: age
    type: INTEGER
    min: 0
    max: 120
dataset:
  min-rows: 1
  max-rows: 1000000
`

const GOLDEN_A_AST: ContractV1 = {
  format: 'v1',
  metadata: {
    name: 'customers-quality',
    version: 2,
    description: 'Quality gates for the customers feed',
  },
  columns: [
    { name: 'customer_id', type: 'BIGINT', required: true, unique: true },
    { name: 'email', required: true, regex: '^[^@]+@[^@]+\\.[^@]+$', maxNullShare: 0 },
    { name: 'country', type: 'VARCHAR', allowedValues: ['US', 'GB', 'DE'], minDistinctShare: 0.5 },
    { name: 'age', type: 'INTEGER', min: 0, max: 120 },
  ],
  dataset: { minRows: 1, maxRows: 1000000 },
}

/** The same contract, semantically identical: root key order shuffled, keys
 * shuffled *within* each column entry (column entry order is itself
 * meaningful and preserved), flow style, different indentation, comments. */
const GOLDEN_A_MESSY = `dataset: {max-rows: 1000000, min-rows: 1}
name: customers-quality
format: v1
description: Quality gates for the customers feed
columns:
    - {name: customer_id, unique: true, required: true, type: BIGINT}
    - name: email
      max-null-share: 0
      regex: '^[^@]+@[^@]+\\.[^@]+$'
      required: true
    - name: country
      min-distinct-share: 0.5
      allowed-values: [US, GB, DE]
      type: VARCHAR
    - type: INTEGER
      max: 120
      min: 0
      name: age
# metadata tail
version: 2
`

describe('parseContract — golden YAML↔AST pins', () => {
  it('parses golden A (all v1 rule kinds) into the pinned AST', () => {
    expect(parseContract(GOLDEN_A_YAML)).toEqual({ ok: true, contract: GOLDEN_A_AST })
  })

  it('parses the shuffled/flow/commented variant to the identical AST and canonicalizes it to the golden bytes', () => {
    expect(parseContract(GOLDEN_A_MESSY)).toEqual({ ok: true, contract: GOLDEN_A_AST })
    const result = parseContract(GOLDEN_A_MESSY)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(serializeContract(result.contract)).toBe(GOLDEN_A_YAML)
  })

  it('parses golden B (metadata only) — columns is always an array, dataset absent', () => {
    const result = parseContract('format: v1\nname: minimal\nversion: 1\n')
    expect(result).toEqual({
      ok: true,
      contract: { format: 'v1', metadata: { name: 'minimal', version: 1 }, columns: [] },
    })
  })

  it('normalizes semantically-empty rules away, including a rule-less column entry', () => {
    const result = parseContract(`version: 3
description: ''
dataset: {}
format: v1
name: normalizes-to-minimal
columns:
  - name: id
    required: false
    unique: false
`)
    // The rule-less entry (only a name, its other rules all false) normalizes
    // away with the rest: the AST is byte-for-byte the metadata-only shape.
    expect(result).toEqual({
      ok: true,
      contract: {
        format: 'v1',
        metadata: { name: 'normalizes-to-minimal', version: 3 },
        columns: [],
      },
    })
    if (!result.ok) return
    expect(serializeContract(result.contract)).toBe(
      'format: v1\nname: normalizes-to-minimal\nversion: 3\n',
    )
  })

  it('keeps an empty allowed-values (a real constraint) while normalizing false rules', () => {
    const result = parseContract(`format: v1
name: enum-empty
version: 1
columns:
  - name: nothing
    required: false
    allowed-values: []
`)
    expect(result).toEqual({
      ok: true,
      contract: {
        format: 'v1',
        metadata: { name: 'enum-empty', version: 1 },
        columns: [{ name: 'nothing', allowedValues: [] }],
      },
    })
  })

  it('parses tricky scalars exactly: block-literal description, quoted/space strings, negative numbers', () => {
    const result = parseContract(`format: v1
name: tricky-scalars
version: 1
description: |-
  two
  lines
columns:
  - name: flag
    type: BOOLEAN
    allowed-values: [true, false]
    min: -0.5
    max: 2.5
  - name: label
    allowed-values:
      - 'quoted value'
      - 123
      - -0.25
    max-null-share: 1
`)
    expect(result).toEqual({
      ok: true,
      contract: {
        format: 'v1',
        metadata: { name: 'tricky-scalars', version: 1, description: 'two\nlines' },
        columns: [
          { name: 'flag', type: 'BOOLEAN', min: -0.5, max: 2.5, allowedValues: [true, false] },
          { name: 'label', allowedValues: ['quoted value', 123, -0.25], maxNullShare: 1 },
        ],
      },
    })
    if (!result.ok) return
    expect(serializeContract(result.contract)).toBe(`format: v1
name: tricky-scalars
version: 1
description: |-
  two
  lines
columns:
  - name: flag
    type: BOOLEAN
    min: -0.5
    max: 2.5
    allowed-values: [ true, false ]
  - name: label
    allowed-values: [ quoted value, 123, -0.25 ]
    max-null-share: 1
`)
  })
})

describe('parseContract — rule-less column entries normalize away (one shape per meaning)', () => {
  it('rule-less entries drop; ruled entries keep their relative order', () => {
    const result = parseContract(`format: v1
name: x
version: 1
columns:
  - name: ghost
  - name: real
    required: true
  - name: also-ghost
    unique: false
  - name: real-2
    type: VARCHAR
`)
    expect(result).toEqual({
      ok: true,
      contract: {
        format: 'v1',
        metadata: { name: 'x', version: 1 },
        columns: [
          { name: 'real', required: true },
          { name: 'real-2', type: 'VARCHAR' },
        ],
      },
    })
  })

  it('a rule-less entry still participates in duplicate-name rejection', () => {
    // Chosen semantics (documented in ast.ts): declaring a column twice is an
    // authoring error even when one entry carries no rules — the duplicate
    // check runs on declared entries, before the rule-less drop.
    const result = parseFailing(`format: v1
name: x
version: 1
columns:
  - name: a
  - name: a
    required: true
`)
    expect(result.errors).toEqual([
      {
        code: 'duplicate-key',
        message: expect.stringContaining(
          'duplicate column name "a" — columns[0] already declares it',
        ),
        path: 'columns[1]',
        line: 6,
        column: 5,
      },
    ])
  })
})

/**
 * Expected parse error fields for the folded tables. Every field listed is
 * asserted with its exact value; `messageContains` fragments are each
 * required on the row's error message.
 */
type ParseErrorExpectation = {
  code?: string
  path?: string
  line?: number
  column?: number
  messageContains?: readonly string[]
  messageNotContains?: readonly string[]
}

type RejectRow = {
  name: string
  document: string
  expected: ParseErrorExpectation
  messageNotContains?: string
}

const IMPRECISE_REJECT_ROWS: readonly RejectRow[] = [
  {
    name: '17th-significant-digit integer bound names the written literal',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: 9007199254740993
`,
    expected: {
      code: 'imprecise-number',
      path: 'columns[0].min',
      line: 6,
      column: 10,
      messageContains: ['the written number 9007199254740993 would be silently altered'],
    },
  },
  {
    // 9007199254740993 parses to the double 9007199254740992. The error
    // reports what the author wrote; echoing the read-back value would name
    // a number that appears nowhere in the document — the very corruption
    // the exactness gate refuses.
    name: 'imprecise-number message names the written literal, never the rounded double',
    document: 'format: v1\nname: x\nversion: 1\ncolumns:\n  - name: a\n    min: 9007199254740993\n',
    expected: {
      code: 'imprecise-number',
      path: 'columns[0].min',
      line: 6,
      column: 10,
      messageContains: ['9007199254740993'],
    },
    messageNotContains: '9007199254740992',
  },
  {
    name: 'same corruption inside allowed-values rejected at the entry',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    allowed-values: [9007199254740993]
`,
    expected: {
      code: 'imprecise-number',
      path: 'columns[0].allowed-values[0]',
      line: 6,
      column: 22,
      messageContains: ['the written number 9007199254740993'],
    },
  },
  {
    name: 'corrupted literal on version reports imprecise-number, not the rounded value',
    document: 'format: v1\nname: x\nversion: 9007199254740993\n',
    expected: {
      code: 'imprecise-number',
      path: 'version',
      line: 3,
      column: 10,
      messageContains: ['the written number 9007199254740993'],
    },
  },
  {
    name: 'corrupted literal on dataset.min-rows reports imprecise-number',
    document: `format: v1
name: x
version: 1
dataset:
  min-rows: 9007199254740993
`,
    expected: {
      code: 'imprecise-number',
      path: 'dataset.min-rows',
      line: 5,
      column: 13,
      messageContains: ['the written number 9007199254740993'],
    },
  },
  {
    name: 'imprecise exponential max is judged by value, not shape',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    max: 9.007199254740993e15
`,
    expected: {
      code: 'imprecise-number',
      path: 'columns[0].max',
      line: 6,
      column: 10,
      messageContains: ['the written number 9.007199254740993e15 would be silently altered'],
    },
  },
  {
    name: 'over-precise decimal min is rejected',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: 0.1000000000000000000000001
`,
    expected: {
      code: 'imprecise-number',
      path: 'columns[0].min',
      line: 6,
      column: 10,
      messageContains: ['the written number 0.1000000000000000000000001'],
    },
  },
  {
    name: 'over-precise share is rejected too',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    max-null-share: 0.3333333333333333333333
`,
    expected: {
      code: 'imprecise-number',
      path: 'columns[0].max-null-share',
      line: 6,
      column: 21,
      messageContains: ['the written number 0.3333333333333333333333'],
    },
  },
  {
    // 0x1F parses to the number 31, but the written spelling is not a plain
    // decimal literal whose exact value the format can verify — rejected.
    name: 'hexadecimal 0x1F bound fails closed',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: 0x1F
`,
    expected: {
      code: 'imprecise-number',
      path: 'columns[0].min',
      line: 6,
      column: 10,
      messageContains: ['cannot verify the exact value of "0x1F"'],
    },
  },
  {
    // The gate still guards the content: the same corruption under a tag is
    // caught, with the message naming the written literal (never the rounded
    // read-back double).
    name: 'tagged !!int corrupt literal is still gated',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: !!int 9007199254740993
`,
    expected: {
      code: 'imprecise-number',
      path: 'columns[0].min',
      line: 6,
      column: 16,
      messageContains: ['the written number 9007199254740993'],
    },
  },
  {
    name: 'tagged !!int non-decimal content is unverifiable, rejected',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: !!int 0x1F
`,
    expected: {
      code: 'imprecise-number',
      path: 'columns[0].min',
      line: 6,
      column: 16,
      messageContains: ['cannot verify the exact value of "0x1F"'],
    },
  },
  {
    // Pin of the acceptance boundary: the float resolver needs a `.` or
    // exponent in the content, so `!!float 2` stays unresolved — the parse
    // warns "Unresolved tag" and the contract fails `yaml-syntax` before any
    // numeric rule is read (documented in numeric.ts / errors.ts).
    name: 'unresolved tag !!float 2 → yaml-syntax, never the exactness gate',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: !!float 2
`,
    expected: {
      code: 'yaml-syntax',
      path: 'document',
      line: 6,
      column: 10,
      messageContains: ['Unresolved tag'],
    },
  },
]

type AcceptRow = {
  name: string
  document: string
  expectedContract: ContractV1
  canonicalContains?: string
  canonicalEquals?: string
  roundTrips?: boolean
}

const EXACT_ACCEPT_ROWS: readonly AcceptRow[] = [
  {
    // The exact exponential spelling of 2^53 is accepted and canonicalizes
    // to the plain form (same value ⇒ same AST ⇒ same bytes).
    name: 'exact exponential 2^53 is accepted and canonicalizes to the plain form',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: 9.007199254740992e15
`,
    expectedContract: {
      format: 'v1',
      metadata: { name: 'x', version: 1 },
      columns: [{ name: 'a', min: 9007199254740992 }],
    },
    canonicalContains: 'min: 9007199254740992',
    roundTrips: true,
  },
  {
    name: 'plain 0.1 spelling is accepted',
    document: 'format: v1\nname: x\nversion: 1\ncolumns:\n  - name: a\n    min: 0.1\n',
    expectedContract: {
      format: 'v1',
      metadata: { name: 'x', version: 1 },
      columns: [{ name: 'a', min: 0.1 }],
    },
  },
  {
    name: 'exactly representable large bound 2^53 is accepted and round-trips',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: 9007199254740992
`,
    expectedContract: {
      format: 'v1',
      metadata: { name: 'x', version: 1 },
      columns: [{ name: 'a', min: 9007199254740992 }],
    },
    canonicalContains: 'min: 9007199254740992',
    roundTrips: true,
  },
  // Deliberate policy (documented in numeric.ts / errors.ts, pinned here):
  // a *library-resolvable* tagged form is accepted — the tag sits *outside*
  // the scalar's source range, so the exactness gate judges the *content*
  // literal under exactly the same rule as the plain spelling. Acceptance is
  // exactly as wide as library resolution: a tag the library cannot resolve
  // is a parse warning — already a `yaml-syntax` error — and a non-numeric
  // tag fails `wrong-type`, so no tag path bypasses the gate.
  {
    name: 'library-resolvable tag !!int 5 accepted by content literal',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: !!int 5
`,
    expectedContract: {
      format: 'v1',
      metadata: { name: 'x', version: 1 },
      columns: [{ name: 'a', min: 5 }],
    },
  },
  {
    name: 'library-resolvable tag !!int +5 accepted by content literal',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: !!int +5
`,
    expectedContract: {
      format: 'v1',
      metadata: { name: 'x', version: 1 },
      columns: [{ name: 'a', min: 5 }],
    },
  },
  {
    name: 'library-resolvable tag !!float 1.5 accepted by content literal',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: !!float 1.5
`,
    expectedContract: {
      format: 'v1',
      metadata: { name: 'x', version: 1 },
      columns: [{ name: 'a', min: 1.5 }],
    },
  },
  {
    name: 'BOM-prefixed valid contract parses; canonical output carries no BOM',
    document: '\uFEFFformat: v1\nname: bom\nversion: 1\n',
    expectedContract: {
      format: 'v1',
      metadata: { name: 'bom', version: 1 },
      columns: [],
    },
    canonicalEquals: 'format: v1\nname: bom\nversion: 1\n',
  },
  {
    name: 'aliases resolve to their anchor value (DAG sharing is legal)',
    document: `format: v1
name: x
version: 1
columns:
  - &rule-a
    name: a
    required: true
  - name: b
    required: true
`,
    expectedContract: {
      format: 'v1',
      metadata: { name: 'x', version: 1 },
      columns: [
        { name: 'a', required: true },
        { name: 'b', required: true },
      ],
    },
  },
]

describe('parseContract — rule numbers are exact or rejected (imprecise-number)', () => {
  it.each(IMPRECISE_REJECT_ROWS)('rejects: $name', ({ document, expected, messageNotContains }) => {
    const result = parseFailing(document)
    expect(result.errors, expected.path).toHaveLength(1)
    const error = result.errors[0]
    if (expected.code !== undefined) expect(error?.code).toBe(expected.code)
    if (expected.path !== undefined) expect(error?.path).toBe(expected.path)
    if (expected.line !== undefined) expect(error?.line).toBe(expected.line)
    if (expected.column !== undefined) expect(error?.column).toBe(expected.column)
    for (const fragment of expected.messageContains ?? []) {
      expect(error?.message).toContain(fragment)
    }
    if (messageNotContains !== undefined) {
      expect(error?.message ?? '').not.toContain(messageNotContains)
    }
  })

  it.each(EXACT_ACCEPT_ROWS)('accepts: $name', (row) => {
    const result = parseContract(row.document)
    expect(result).toEqual({ ok: true, contract: row.expectedContract })
    if (row.canonicalContains !== undefined) {
      expect(serializeContract(row.expectedContract)).toContain(row.canonicalContains)
    }
    if (row.canonicalEquals !== undefined) {
      expect(serializeContract(row.expectedContract)).toBe(row.canonicalEquals)
    }
    if (row.roundTrips) {
      expect(parseContract(serializeContract(row.expectedContract))).toEqual({
        ok: true,
        contract: row.expectedContract,
      })
    }
  })
})

type ErrorRow = {
  name: string
  document: unknown
  expectedErrors: readonly ParseErrorExpectation[]
  /** False when the original pin only inspected errors[0] (did not fix total count). */
  exactCount?: boolean
}

const ERROR_ROWS: readonly ErrorRow[] = [
  // prototype-named type values are unknown types with no bogus suggestion
  ...['__proto__', 'constructor', 'toString'].map((spelling) => ({
    name: `prototype-named type value ${spelling} is unknown with no bogus suggestion`,
    document: `format: v1\nname: x\nversion: 1\ncolumns:\n  - name: a\n    type: ${spelling}\n`,
    expectedErrors: [
      {
        code: 'unknown-type',
        path: 'columns[0].type',
        line: 6,
        column: 11,
        messageContains: [`unknown declared type "${spelling}"`],
        messageNotContains: ['did you mean'], // no inherited-member "suggestion"
      },
    ],
  })),
  // prototype-named mapping keys are typed unknown-key errors, never a crash
  {
    name: 'prototype-named mapping key at root: constructor',
    document: 'format: v1\nname: x\nversion: 1\nconstructor: x\n',
    expectedErrors: [
      {
        code: 'unknown-key',
        path: 'document',
        line: 4,
        column: 1,
        messageContains: ['unknown key "constructor" at the document root'],
      },
    ],
  },
  {
    name: 'prototype-named mapping key in column rule set: toString',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    toString: x
`,
    expectedErrors: [
      {
        code: 'unknown-key',
        path: 'columns[0]',
        line: 6,
        column: 5,
        messageContains: ['unknown key "toString" in the rule set at "columns[0]"'],
      },
    ],
  },
  {
    name: 'prototype-named mapping key in dataset: valueOf',
    document: `format: v1
name: x
version: 1
dataset:
  valueOf: 1
`,
    expectedErrors: [
      {
        code: 'unknown-key',
        path: 'dataset',
        line: 5,
        column: 3,
        messageContains: ['unknown key "valueOf" in the "dataset" mapping'],
      },
    ],
  },
  {
    name: 'prototype-named mapping key in rule set: __proto__',
    document: 'format: v1\nname: x\nversion: 1\ncolumns:\n  - name: a\n    __proto__: x\n',
    expectedErrors: [{ code: 'unknown-key', path: 'columns[0]' }],
  },
  // BOM-prefixed documents report visible columns
  {
    name: 'BOM: error on the first line points at the visible column (BOM not counted)',
    document: '\uFEFFformat: v2\nname: x\n',
    expectedErrors: [
      {
        code: 'unsupported-format',
        path: 'format',
        line: 1,
        column: 9, // visible column of the "v2" value — not 10 (pre-fix: off by one)
        messageContains: ['implements "v1" only'],
      },
    ],
  },
  {
    name: 'BOM: unknown first-line key reports the visible column',
    document: '\uFEFFbogus: 1\nformat: v1\nname: x\nversion: 1\n',
    expectedErrors: [
      {
        code: 'unknown-key',
        line: 1,
        column: 1, // visible column of the "bogus" key — not 2
      },
    ],
  },
  {
    name: 'BOM: lines after the BOM are unaffected',
    document: '\uFEFFformat: v1\nname: x\nversion: 0\n',
    expectedErrors: [{ code: 'out-of-range', path: 'version', line: 3, column: 10 }],
  },
  // malformed documents produce typed, positioned errors
  {
    name: 'YAML tab in indentation → yaml-syntax with line/column',
    document: 'format: v1\n\tname: x\n',
    expectedErrors: [
      {
        code: 'yaml-syntax',
        path: 'document',
        line: 2,
        column: 1,
        messageContains: ['Tabs are not allowed'],
      },
    ],
  },
  {
    name: 'unterminated flow sequence → yaml-syntax pointing at the failure',
    document: 'format: v1\nname: x\nversion: 1\ncolumns: [1,\n',
    expectedErrors: [
      {
        code: 'yaml-syntax',
        line: 5,
        column: 1,
        messageContains: [']'],
      },
    ],
  },
  {
    name: 'unresolved tag (library warning — silent coercion) surfaced as yaml-syntax',
    document: 'format: v1\nname: x\nversion: 1\nfoo: !!weird 1\n',
    expectedErrors: [
      {
        code: 'yaml-syntax',
        path: 'document',
        line: 4,
        column: 6,
        messageContains: ['Unresolved tag'],
      },
    ],
  },
  {
    name: 'format: v2 → unsupported-format reported alone (no guessing at other versions)',
    document: 'format: v2\nname: x\nversion: 1\nnothing: is-walked\n',
    expectedErrors: [
      {
        code: 'unsupported-format',
        path: 'format',
        line: 1,
        column: 9,
        messageContains: ['implements "v1" only'],
      },
    ],
  },
  {
    name: 'missing format key is a missing-key error at the document root',
    document: 'name: x\nversion: 1\n',
    expectedErrors: [
      {
        code: 'missing-key',
        path: 'document',
        line: 1,
        column: 1,
        messageContains: ['missing required key "format"'],
      },
    ],
  },
  {
    name: 'missing contract name and version are each reported',
    document: 'format: v1\n',
    expectedErrors: [
      {
        code: 'missing-key',
        path: 'document',
        line: 1,
        column: 1,
        messageContains: ['"name"'],
      },
      {
        code: 'missing-key',
        path: 'document',
        line: 1,
        column: 1,
        messageContains: ['"version"'],
      },
    ],
  },
  {
    name: 'truly unknown root key names the expected key set',
    document: 'format: v1\nname: x\nversion: 1\nextraneous: 1\n',
    expectedErrors: [
      {
        code: 'unknown-key',
        path: 'document',
        line: 4,
        column: 1,
        messageContains: ['expected one of: format, name, version, description, columns, dataset'],
      },
    ],
  },
  {
    name: 'misplaced rule key at the root says where the key belongs',
    document: 'format: v1\nname: x\nversion: 1\nrequired: true\n',
    expectedErrors: [
      {
        code: 'unknown-key',
        path: 'document',
        line: 4,
        column: 1,
        messageContains: ['"required" is valid only in a columns[] entry'],
      },
    ],
  },
  {
    name: 'min-rows at the root points at the dataset mapping',
    document: 'format: v1\nname: x\nversion: 1\nmin-rows: 5\n',
    expectedErrors: [
      {
        code: 'unknown-key',
        path: 'document',
        line: 4,
        column: 1,
        messageContains: ['"min-rows" is valid only in the dataset mapping'],
      },
    ],
  },
  {
    name: 'unknown key inside a column rule set names the rule-key set',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    requird: true
`,
    expectedErrors: [
      {
        code: 'unknown-key',
        path: 'columns[0]',
        line: 6,
        column: 5,
        messageContains: ['unknown key "requird"'],
      },
    ],
  },
  {
    name: 'duplicated rule key rejected at the second occurrence',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    required: true
    required: false
`,
    expectedErrors: [
      {
        code: 'duplicate-key',
        path: 'columns[0]',
        line: 7,
        column: 5,
        messageContains: ['duplicate key "required"'],
      },
    ],
  },
  {
    name: 'duplicated column name rejected at the second entry',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    required: true
  - name: a
`,
    expectedErrors: [
      {
        code: 'duplicate-key',
        path: 'columns[1]',
        line: 7,
        column: 5,
        messageContains: ['duplicate column name "a" — columns[0] already declares it'],
      },
    ],
  },
  {
    // YAML 1.1-style yes is a string, not a boolean — wrong-type with the true/false hint
    name: 'YAML 1.1-style yes is a string, not a boolean',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    required: yes
`,
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'columns[0].required',
        line: 6,
        column: 15,
        messageContains: ['expected true or false, got the string "yes"'],
      },
    ],
  },
  // a string version and out-of-domain versions are typed errors
  {
    name: 'string version is wrong-type',
    document: 'format: v1\nname: x\nversion: "1"\n',
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'version',
        line: 3,
        column: 10,
        messageContains: ['expected a positive integer'],
      },
    ],
  },
  {
    name: 'zero version is out-of-range',
    document: 'format: v1\nname: x\nversion: 0\n',
    expectedErrors: [{ code: 'out-of-range', path: 'version', line: 3, column: 10 }],
  },
  {
    name: 'fractional version is out-of-range',
    document: 'format: v1\nname: x\nversion: 1.5\n',
    expectedErrors: [{ code: 'out-of-range', path: 'version' }],
  },
  {
    name: 'shares must be within [0, 1]',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    max-null-share: 1.5
`,
    expectedErrors: [
      {
        code: 'out-of-range',
        path: 'columns[0].max-null-share',
        line: 6,
        column: 21,
        messageContains: ['expected a share between 0 and 1, got 1.5'],
      },
    ],
  },
  {
    name: 'min > max is an out-of-range error pointing at the max value',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: 10
    max: 5
`,
    expectedErrors: [
      {
        code: 'out-of-range',
        path: 'columns[0].max',
        line: 7,
        column: 10,
        messageContains: ['max (5) must be ≥ min (10)'],
      },
    ],
  },
  {
    name: 'dataset min-rows > max-rows is an out-of-range error pointing at max-rows',
    document: `format: v1
name: x
version: 1
dataset:
  min-rows: 100
  max-rows: 10
`,
    expectedErrors: [
      {
        code: 'out-of-range',
        path: 'dataset.max-rows',
        line: 6,
        column: 13,
        messageContains: ['max-rows (10) must be ≥ min-rows (100)'],
      },
    ],
  },
  // unknown type spellings are rejected against the vocabulary — with an alias hint when one exists
  {
    name: 'unknown type TEXT: alias hint suggests VARCHAR',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    type: TEXT
`,
    expectedErrors: [
      {
        code: 'unknown-type',
        path: 'columns[0].type',
        line: 6,
        column: 11,
        messageContains: ['did you mean "VARCHAR"?'],
      },
    ],
  },
  {
    name: 'unknown type varchar: case-sensitive, no false hint',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    type: varchar
`,
    expectedErrors: [
      {
        code: 'unknown-type',
        path: 'columns[0].type',
        messageContains: ['CONTRACT_TYPE_VOCABULARY'],
        messageNotContains: ['did you mean'], // case-sensitive: no false hint
      },
    ],
  },
  {
    name: 'parameterized type DECIMAL(18,3) rejected (a v1 non-goal)',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    type: DECIMAL(18,3)
`,
    expectedErrors: [{ code: 'unknown-type' }], // parameterized spellings are a v1 non-goal
  },
  // structural mistakes are wrong-type errors with the actual shape described
  {
    name: 'columns mapping instead of list: wrong-type with shape described',
    document: `format: v1
name: x
version: 1
columns:
  id:
    required: true
`,
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'columns',
        messageContains: ['expected a list of column rule mappings, got a mapping'],
      },
    ],
  },
  {
    name: 'scalar columns entry: wrong-type',
    document: `format: v1
name: x
version: 1
columns:
  - just-a-string
`,
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'columns[0]',
        messageContains: ['expected a column rule mapping'],
      },
    ],
  },
  // allowed-values must be a list of scalars; null membership is explained, not guessed at
  {
    name: 'allowed-values scalar instead of list: wrong-type',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    allowed-values: US
`,
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'columns[0].allowed-values',
        messageContains: ['expected a list of scalar values, got the string "US"'],
      },
    ],
  },
  {
    name: 'allowed-values null entry explained, not guessed at',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    allowed-values: [1, null, x]
`,
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'columns[0].allowed-values[1]',
        line: 6,
        column: 25,
        messageContains: ['govern nullness with "required" / "max-null-share" instead'],
      },
    ],
  },
  {
    name: '.inf is not a finite number',
    document: `format: v1
name: x
version: 1
columns:
  - name: a
    min: .inf
`,
    expectedErrors: [
      {
        code: 'out-of-range',
        path: 'columns[0].min',
        line: 6,
        column: 10,
        messageContains: ['expected a finite number'],
      },
    ],
  },
  // an empty (or comment-only) document is a typed error, not a crash
  {
    name: 'empty document: empty string',
    document: '',
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'document',
        line: 1,
        column: 1,
        messageContains: ['the document is empty'],
      },
    ],
  },
  {
    name: 'empty document: whitespace only',
    document: '   \n\n',
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'document',
        line: 1,
        column: 1,
        messageContains: ['the document is empty'],
      },
    ],
  },
  {
    name: 'empty document: comment only',
    document: '# just a comment\n',
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'document',
        line: 1,
        column: 1,
        messageContains: ['the document is empty'],
      },
    ],
  },
  // scalar and sequence documents are wrong-type at the root
  {
    name: 'scalar document is wrong-type at the root',
    document: 'just a string\n',
    expectedErrors: [
      {
        code: 'wrong-type',
        line: 1,
        column: 1,
        messageContains: ['must be a YAML mapping, got the string "just a string"'],
      },
    ],
  },
  {
    name: 'sequence document is wrong-type at the root',
    document: '- a\n- b\n',
    expectedErrors: [
      {
        code: 'wrong-type',
        messageContains: ['must be a YAML mapping, got a sequence'],
      },
    ],
  },
  {
    name: 'several independent errors are all reported, not just the first',
    document: `format: v1
name: x
version: 1
columns:
  - required: true
  - name: b
    max-null-share: 2
`,
    expectedErrors: [
      {
        code: 'missing-key',
        path: 'columns[0]',
        line: 5,
        column: 5,
        messageContains: ['missing required key "name"'],
      },
      {
        code: 'out-of-range',
        path: 'columns[1].max-null-share',
        line: 7,
        column: 21,
      },
    ],
  },
  {
    // The position points at the anchor (&c, line 5) because aliases resolve
    // to their target; the path still names the offending slot.
    name: 'recursive anchors (alias cycles) are typed yaml-syntax, never infinite recursion',
    document: `format: v1
name: x
version: 1
columns: &c
  - name: a
  - name: b
    allowed-values: *c
`,
    expectedErrors: [
      {
        code: 'yaml-syntax',
        path: 'columns[1].allowed-values',
        line: 5,
        column: 3,
        messageContains: ['alias cycle'],
      },
    ],
  },
  {
    name: 'merge keys rejected explicitly (not silently applied)',
    document: `format: v1
name: x
version: 1
columns:
  - &d
    name: a
    required: true
  - <<: *d
`,
    expectedErrors: [
      {
        code: 'unknown-key',
        path: 'columns[1]',
        messageContains: ['unknown key "<<"'],
      },
    ],
    exactCount: false,
  },
  {
    // non-string input (a caller bug) degrades to a typed error instead of throwing
    name: 'non-string input degrades to a typed error instead of throwing',
    document: 42,
    expectedErrors: [
      {
        code: 'wrong-type',
        path: 'document',
        line: 1,
        column: 1,
        messageContains: ['must be a string of YAML text'],
      },
    ],
  },
]

describe('parseContract — malformed documents produce typed, positioned errors', () => {
  it.each(ERROR_ROWS)('$name', (row) => {
    const result = parseFailing(row.document as string)
    const label = row.name
    if (row.exactCount !== false) {
      expect(result.errors, label).toHaveLength(row.expectedErrors.length)
    }
    row.expectedErrors.forEach((expected, index) => {
      const error = result.errors[index]
      if (expected.code !== undefined) expect(error?.code, label).toBe(expected.code)
      if (expected.path !== undefined) expect(error?.path, label).toBe(expected.path)
      if (expected.line !== undefined) expect(error?.line, label).toBe(expected.line)
      if (expected.column !== undefined) expect(error?.column, label).toBe(expected.column)
      for (const fragment of expected.messageContains ?? []) {
        expect(error?.message, label).toContain(fragment)
      }
      for (const fragment of expected.messageNotContains ?? []) {
        expect(error?.message ?? '', label).not.toContain(fragment)
      }
    })
  })
})

describe('parseContract — NUL is refused at the parse seam (AR-V2)', () => {
  it.each([
    [
      'column name',
      'format: v1\nname: n\nversion: 1\ncolumns:\n  - name: "a\\0b"\n    required: true\n',
    ],
    [
      'allowed-values entry',
      'format: v1\nname: n\nversion: 1\ncolumns:\n  - name: x\n    allowed-values: ["a\\0b"]\n',
    ],
    [
      'regex pattern',
      'format: v1\nname: n\nversion: 1\ncolumns:\n  - name: x\n    regex: "a\\0b"\n',
    ],
    ['metadata name', 'format: v1\nname: "a\\0b"\nversion: 1\n'],
    ['metadata description', 'format: v1\nname: n\nversion: 1\ndescription: "a\\0b"\n'],
  ])('rejects a NUL in a %s with a typed out-of-range error', (_label, document) => {
    const result = parseContract(document)
    expect(result.ok).toBe(false)
    if (result.ok) return
    const error = result.errors[0]
    expect(error?.code).toBe('out-of-range')
    expect(error?.message).toContain('NUL')
  })
})

describe('describeContractError', () => {
  it('renders the canonical greppable one-liner', () => {
    const result = parseContract('format: v1\nname: x\nversion: 0\n')
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(describeContractError(result.errors[0])).toBe(
      `version:3:10: version: expected a positive integer, got 0`,
    )
  })
})
