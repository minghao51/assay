// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { describeDiffIssue } from './issues'
import type { SchemaDriftFinding } from './schema-drift'
import { nullabilityDrift, schemaDrift } from './schema-drift'

/**
 * Schema-drift pins (m6-0): added/removed columns by exact case-sensitive
 * name; type changes classified through the m5-1 classifier REUSED from
 * `@assay/validation` (same-family vs cross-family vs unclassifiable);
 * nullability drift from the profiles' null shares (engine DESCRIBE carries
 * no nullability — documented); findings in the documented deterministic
 * order; hostile schemas yield issues, never fabricated findings.
 */

const findingKey = (f: SchemaDriftFinding) => `${f.kind}:${f.column}`

describe('schemaDrift — classification (reusing the m5-1 classifier)', () => {
  type Schema = readonly { readonly name: string; readonly type: string }[]
  const CLASSIFICATION_ROWS: readonly {
    readonly label: string
    readonly pairs: readonly {
      readonly schemaA: Schema
      readonly schemaB: Schema
      readonly expected: readonly SchemaDriftFinding[]
    }[]
  }[] = [
    {
      label: 'pins added/removed/type-changed findings in the documented order',
      pairs: [
        {
          schemaA: [
            { name: 'id', type: 'BIGINT' },
            { name: 'name', type: 'VARCHAR' },
            { name: 'score', type: 'INTEGER' },
            { name: 'tags', type: 'INTEGER[]' },
          ],
          schemaB: [
            { name: 'email', type: 'VARCHAR' },
            { name: 'id', type: 'BIGINT' },
            { name: 'score', type: 'BIGINT' },
            { name: 'tags', type: 'VARCHAR[]' },
          ],
          expected: [
            { kind: 'column-added', column: 'email', typeB: 'VARCHAR', familyB: 'textual' },
            { kind: 'column-removed', column: 'name', typeA: 'VARCHAR', familyA: 'textual' },
            // same family (numeric): the textual change is the finding
            {
              kind: 'type-changed-same-family',
              column: 'score',
              typeA: 'INTEGER',
              typeB: 'BIGINT',
              familyA: 'numeric',
              familyB: 'numeric',
            },
            // nested-shape drift: the textual difference is the finding; families 'other'
            {
              kind: 'type-changed-unclassifiable',
              column: 'tags',
              typeA: 'INTEGER[]',
              typeB: 'VARCHAR[]',
              familyA: 'other',
              familyB: 'other',
            },
          ],
        },
      ],
    },
    {
      label: 'classifies cross-family changes',
      pairs: [
        {
          schemaA: [{ name: 'x', type: 'INTEGER' }],
          schemaB: [{ name: 'x', type: 'VARCHAR' }],
          expected: [
            {
              kind: 'type-changed-cross-family',
              column: 'x',
              typeA: 'INTEGER',
              typeB: 'VARCHAR',
              familyA: 'numeric',
              familyB: 'textual',
            },
          ],
        },
      ],
    },
    {
      label: 'classifies nested-into-scalar and alias-free spellings as unclassifiable',
      pairs: [
        {
          schemaA: [{ name: 'x', type: 'INTEGER' }],
          schemaB: [{ name: 'x', type: 'STRUCT(a INTEGER)' }],
          expected: [
            {
              kind: 'type-changed-unclassifiable',
              column: 'x',
              typeA: 'INTEGER',
              typeB: 'STRUCT(a INTEGER)',
              familyA: 'numeric',
              familyB: 'other',
            },
          ],
        },
        {
          schemaA: [{ name: 'x', type: 'WEIRD_TYPE' }],
          schemaB: [{ name: 'x', type: 'VARCHAR' }],
          expected: [
            {
              kind: 'type-changed-unclassifiable',
              column: 'x',
              typeA: 'WEIRD_TYPE',
              typeB: 'VARCHAR',
              familyA: 'other',
              familyB: 'textual',
            },
          ],
        },
      ],
    },
    {
      label: 'reports no findings for identical schemas (identity pin)',
      pairs: [
        {
          schemaA: [
            { name: 'id', type: 'BIGINT' },
            { name: 'VECTOR(a DOUBLE)[]', type: 'VARCHAR' },
          ],
          schemaB: [
            { name: 'id', type: 'BIGINT' },
            { name: 'VECTOR(a DOUBLE)[]', type: 'VARCHAR' },
          ],
          expected: [],
        },
      ],
    },
    {
      label: 'parameterized spellings stay same-family via the reused classifier',
      pairs: [
        {
          schemaA: [{ name: 'x', type: 'DECIMAL(10,2)' }],
          schemaB: [{ name: 'x', type: 'DOUBLE' }],
          expected: [
            {
              kind: 'type-changed-same-family',
              column: 'x',
              typeA: 'DECIMAL(10,2)',
              typeB: 'DOUBLE',
              familyA: 'numeric',
              familyB: 'numeric',
            },
          ],
        },
        {
          schemaA: [{ name: 'x', type: 'VARCHAR(3)' }],
          schemaB: [{ name: 'x', type: 'VARCHAR' }],
          expected: [
            {
              kind: 'type-changed-same-family',
              column: 'x',
              typeA: 'VARCHAR(3)',
              typeB: 'VARCHAR',
              familyA: 'textual',
              familyB: 'textual',
            },
          ],
        },
      ],
    },
  ]

  it.each(CLASSIFICATION_ROWS)('$label', ({ pairs }) => {
    for (const pair of pairs) {
      const result = schemaDrift(pair.schemaA as never, pair.schemaB as never)
      expect(result.issues).toEqual([])
      expect(result.findings).toEqual(pair.expected)
    }
  })

  it('matches names exactly and case-sensitively (documented)', () => {
    const result = schemaDrift([{ name: 'ID', type: 'BIGINT' }], [{ name: 'id', type: 'BIGINT' }])
    expect(result.findings.map(findingKey)).toEqual(['column-removed:ID', 'column-added:id'])
  })
})

describe('schemaDrift — hostile input discipline', () => {
  const HOSTILE_ROWS: readonly {
    readonly label: string
    readonly schemaA: unknown
    readonly schemaB: unknown
    readonly expectedIssues: readonly {
      readonly code: string
      readonly side?: string
      readonly column?: string
      readonly message?: unknown
    }[]
    readonly renderedFirst?: string
  }[] = [
    {
      label: 'an unusable side skips the aspect with its issue — never fabricated findings',
      schemaA: null,
      schemaB: [{ name: 'x', type: 'BIGINT' }],
      expectedIssues: [{ code: 'invalid-schema-input', side: 'A' }],
    },
    {
      label: 'collects all independent entry problems (never first-error abort)',
      schemaA: [null, { name: 'x', type: '' }, { name: 'ok', type: 'BIGINT' }],
      schemaB: [{ name: 'ok', type: 'BIGINT' }],
      expectedIssues: [{ code: 'invalid-schema-input' }, { code: 'invalid-schema-input' }],
      renderedFirst: 'entry 0',
    },
    {
      label: 'duplicates are typed issues with first-occurrence-wins (never a silent merge)',
      schemaA: [
        { name: 'x', type: 'INTEGER' },
        { name: 'x', type: 'DOUBLE' },
      ],
      schemaB: [{ name: 'x', type: 'INTEGER' }],
      expectedIssues: [
        {
          code: 'duplicate-column-name',
          side: 'A',
          column: 'x',
          message: expect.stringContaining('first occurrence is kept'),
        },
      ],
    },
    {
      label: 'NUL-bearing names are rejected as input hygiene (parity with m5-1)',
      schemaA: [{ name: 'a\u0000b', type: 'BIGINT' }],
      schemaB: [{ name: 'a\u0000b', type: 'BIGINT' }],
      expectedIssues: [
        { code: 'invalid-schema-input', side: 'A' },
        { code: 'invalid-schema-input', side: 'B' },
      ],
    },
  ]

  it.each(HOSTILE_ROWS)('$label', (row) => {
    const result = schemaDrift(row.schemaA as never, row.schemaB as never)
    expect(result.findings).toEqual([])
    expect(result.issues).toHaveLength(row.expectedIssues.length)
    row.expectedIssues.forEach((expected, i) => expect(result.issues[i]).toMatchObject(expected))
    if (row.renderedFirst !== undefined) {
      expect(describeDiffIssue(result.issues[0])).toContain(row.renderedFirst)
    }
  })
})

describe('nullabilityDrift — profile-derived, documented', () => {
  const profile = (rowCount: number, columns: { name: string; nullCount: number }[]) => ({
    rowCount,
    columns: columns.map((c) => ({
      ...c,
      type: 'VARCHAR',
      kind: 'categorical' as const,
      distinctCount: 1,
      categorical: { topK: [] },
    })),
  })

  const identity = profile(100, [
    { name: 'x', nullCount: 0 },
    { name: 'y', nullCount: 40 },
  ])

  const NULLABILITY_ROWS: readonly {
    readonly label: string
    readonly a: ReturnType<typeof profile>
    readonly b: ReturnType<typeof profile>
    readonly expected: readonly SchemaDriftFinding[]
  }[] = [
    {
      label: 'fires when exactly one side observed a NULL; both shares travel',
      a: profile(100, [{ name: 'x', nullCount: 0 }]),
      b: profile(100, [{ name: 'x', nullCount: 25 }]),
      expected: [{ kind: 'nullability-changed', column: 'x', nullShareA: 0, nullShareB: 0.25 }],
    },
    {
      label: 'does not fire when both sides observed nulls',
      a: profile(100, [{ name: 'x', nullCount: 5 }]),
      b: profile(100, [{ name: 'x', nullCount: 9 }]),
      expected: [],
    },
    {
      label: 'does not fire when neither side observed a null',
      a: profile(100, [{ name: 'x', nullCount: 0 }]),
      b: profile(100, [{ name: 'x', nullCount: 0 }]),
      expected: [],
    },
    {
      label: 'suppresses the finding when a side has zero rows (no observation)',
      a: profile(0, []),
      b: profile(100, [{ name: 'x', nullCount: 25 }]),
      expected: [],
    },
    {
      label: 'identity: comparing a profile to itself yields no findings',
      a: identity,
      b: identity,
      expected: [],
    },
  ]

  it.each(NULLABILITY_ROWS)('$label', ({ a, b, expected }) => {
    const result = nullabilityDrift(a, b)
    expect(result.issues).toEqual([])
    expect(result.findings).toEqual(expected)
  })
})
