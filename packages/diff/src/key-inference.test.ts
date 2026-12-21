// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { inferRowDiffKeys } from './key-inference'
import type { ColumnProfile, DatasetProfile } from './profile'
import {
  makeAllTrapsProxy,
  makeProxyArray,
  makeProxyObject,
  makeRevokedProxy,
  makeThrowingGetter,
  makeUnstringifiable,
} from './diff-property-testing'

/**
 * Key-inference pins (m6-1, checkpoint C2). Inference is a deterministic
 * *proposal*: minimal-first (single-column v1 — the evidence boundary),
 * profile-A column order for ties, machine-readable evidence only from
 * what the profiles prove, and a disclosure string for verbatim surface
 * rendering — including for the zero-candidates outcome (never silent).
 * The compiler never sees this module's output implicitly.
 */

function profile(columns: ColumnProfile[], rowCount: number): DatasetProfile {
  return { rowCount, columns }
}

function keyColumn(name: string, type: string, rowCount: number): ColumnProfile {
  return { name, type, kind: 'other', nullCount: 0, distinctCount: rowCount }
}

function numericColumn(
  name: string,
  type: string,
  _rowCount: number,
  nullCount: number,
  distinctCount: number,
): ColumnProfile {
  return { name, type, kind: 'numeric', nullCount, distinctCount }
}

describe('key inference — candidacy (what the profiles honestly prove)', () => {
  const singleKeyA = profile([keyColumn('id', 'BIGINT', 42), keyColumn('email', 'VARCHAR', 42)], 42)
  const singleKeyB = profile([keyColumn('id', 'BIGINT', 40), keyColumn('email', 'VARCHAR', 40)], 40)

  const CANDIDACY_ROWS: readonly {
    readonly label: string
    readonly runs: readonly (() => ReturnType<typeof inferRowDiffKeys>)[]
    readonly expectedCandidates: readonly (readonly string[])[]
    readonly expectedEvidence?: unknown
    readonly issueFree?: boolean
    readonly deterministic?: boolean
  }[] = [
    {
      label:
        'a single-column key: unique and non-null on BOTH sides, rowCount ≥ 1, types compatible',
      runs: [() => inferRowDiffKeys(singleKeyA, singleKeyB)],
      expectedCandidates: [['id'], ['email']],
      issueFree: true,
      expectedEvidence: {
        column: 'id',
        typeA: 'BIGINT',
        typeB: 'BIGINT',
        rowCountA: 42,
        rowCountB: 40,
        nullCountA: 0,
        nullCountB: 0,
        distinctCountA: 42,
        distinctCountB: 40,
      },
    },
    {
      label: 'a NULL anywhere, a duplicate, or an unknown count disqualifies a column on a side',
      runs: [
        () =>
          inferRowDiffKeys(
            profile(
              [
                numericColumn('has_nulls', 'BIGINT', 10, 1, 9),
                numericColumn('has_dupes', 'BIGINT', 10, 0, 9),
                // distinctCount unknown (0 ≠ rowCount 10)
                numericColumn('unknown_distinct', 'BIGINT', 10, 0, 0),
                keyColumn('good', 'BIGINT', 10),
              ],
              10,
            ),
            profile(
              [
                numericColumn('has_nulls', 'BIGINT', 10, 0, 10),
                numericColumn('has_dupes', 'BIGINT', 10, 0, 10),
                numericColumn('unknown_distinct', 'BIGINT', 10, 0, 10),
                keyColumn('good', 'BIGINT', 10),
              ],
              10,
            ),
          ),
      ],
      expectedCandidates: [['good']],
    },
    {
      label: 'a column missing from one profile is not a candidate (exact-name matching)',
      runs: [
        () =>
          inferRowDiffKeys(
            profile([keyColumn('id', 'BIGINT', 5), keyColumn('only_a', 'BIGINT', 5)], 5),
            profile([keyColumn('id', 'BIGINT', 5)], 5),
          ),
      ],
      expectedCandidates: [['id']],
    },
    {
      label: 'zero rows prove nothing: rowCount 0 is vacuous and never proposed',
      runs: [
        () =>
          inferRowDiffKeys(
            { rowCount: 0, columns: [keyColumn('id', 'BIGINT', 0)] },
            profile([keyColumn('id', 'BIGINT', 5)], 5),
          ),
        () =>
          inferRowDiffKeys(profile([keyColumn('id', 'BIGINT', 5)], 5), {
            rowCount: 0,
            columns: [keyColumn('id', 'BIGINT', 0)],
          }),
      ],
      expectedCandidates: [],
    },
    {
      label: 'a type pair the compiler would refuse is never proposed (the one shared policy)',
      runs: [
        // id: cross-family → refused; j: JSON → refused; nested: identical
        // nested spellings → proposed (documented policy)
        () =>
          inferRowDiffKeys(
            profile(
              [
                keyColumn('id', 'BIGINT', 5),
                keyColumn('j', 'JSON', 5),
                keyColumn('nested', 'INTEGER[]', 5),
              ],
              5,
            ),
            profile(
              [
                keyColumn('id', 'VARCHAR', 5),
                keyColumn('j', 'JSON', 5),
                keyColumn('nested', 'INTEGER[]', 5),
              ],
              5,
            ),
          ),
      ],
      expectedCandidates: [['nested']],
    },
    {
      label: 'ties resolve by profile-A column order (never alphabetical, never map order)',
      runs: [
        () =>
          inferRowDiffKeys(
            profile(
              [
                keyColumn('zeta', 'BIGINT', 3),
                keyColumn('alpha', 'BIGINT', 3),
                keyColumn('mid', 'BIGINT', 3),
              ],
              3,
            ),
            profile(
              [
                keyColumn('mid', 'BIGINT', 4),
                keyColumn('zeta', 'BIGINT', 4),
                keyColumn('alpha', 'BIGINT', 4),
              ],
              4,
            ),
          ),
      ],
      expectedCandidates: [['zeta'], ['alpha'], ['mid']],
      // determinism: identical inputs → identical output bytes
      deterministic: true,
    },
  ]

  it.each(CANDIDACY_ROWS)('$label', (row) => {
    for (const run of row.runs) {
      const result = run()
      expect(result.candidates.map((c) => c.columns)).toEqual(row.expectedCandidates)
      if (row.issueFree) expect(result.issues).toEqual([])
      if (row.expectedEvidence !== undefined) {
        expect(result.candidates[0]?.evidence).toEqual(row.expectedEvidence)
      }
      if (row.deterministic) expect(JSON.stringify(run())).toBe(JSON.stringify(result))
    }
  })
})

describe('key inference — determinism, ranking, and the evidence boundary', () => {
  const DISCLOSURE_ROWS: readonly {
    readonly label: string
    readonly run: () => ReturnType<typeof inferRowDiffKeys>
    readonly expectedCandidates: readonly (readonly string[])[]
    readonly candidateDisclosure?: string
    readonly candidateDisclosureContains?: readonly string[]
    readonly disclosureContains?: readonly string[]
    readonly deterministic?: boolean
  }[] = [
    {
      label: 'v1 proposes single columns ONLY (multi-column joint uniqueness is not derivable)',
      // Two columns that are EACH unique/non-null per aggregates — the pair
      // is still not honestly provable, and v1 must not pretend otherwise.
      run: () =>
        inferRowDiffKeys(
          profile([keyColumn('x', 'BIGINT', 6), keyColumn('y', 'BIGINT', 6)], 6),
          profile([keyColumn('x', 'BIGINT', 6), keyColumn('y', 'BIGINT', 6)], 6),
        ),
      expectedCandidates: [['x'], ['y']],
      disclosureContains: ['single columns', 'confirm keys explicitly'],
    },
    {
      label: 'every candidate carries a deterministic verbatim disclosure with exact numbers',
      run: () =>
        inferRowDiffKeys(
          profile([keyColumn('id', 'BIGINT', 1234)], 1234),
          profile([keyColumn('id', 'BIGINT', 567)], 567),
        ),
      expectedCandidates: [['id']],
      candidateDisclosure:
        "key candidate: column 'id' is unique and non-null on both sides " +
        '(A: BIGINT, 0 nulls, 1234 distinct of 1234 rows; ' +
        'B: BIGINT, 0 nulls, 567 distinct of 567 rows)',
      // never-echo: the numbers appear exactly, never rounded or re-formatted
      candidateDisclosureContains: ['1234'],
      deterministic: true,
    },
    {
      label: 'the zero-candidates outcome is disclosed, never silent',
      run: () =>
        inferRowDiffKeys(
          profile([numericColumn('id', 'BIGINT', 5, 1, 4)], 5),
          profile([numericColumn('id', 'BIGINT', 5, 1, 4)], 5),
        ),
      expectedCandidates: [],
      disclosureContains: [
        'no key candidate is provable',
        'multi-column joint uniqueness is not derivable',
        'choose key columns explicitly',
      ],
    },
  ]

  it.each(DISCLOSURE_ROWS)('$label', (row) => {
    const result = row.run()
    expect(result.candidates.map((c) => c.columns)).toEqual(row.expectedCandidates)
    // the documented v1 boundary: every proposal is a single column
    for (const candidate of result.candidates) expect(candidate.columns).toHaveLength(1)
    if (row.candidateDisclosure !== undefined) {
      expect(result.candidates[0]?.disclosure).toBe(row.candidateDisclosure)
    }
    for (const fragment of row.candidateDisclosureContains ?? []) {
      expect(result.candidates[0]?.disclosure).toContain(fragment)
    }
    for (const fragment of row.disclosureContains ?? []) {
      expect(result.disclosure).toContain(fragment)
    }
    if (row.deterministic) expect(JSON.stringify(row.run())).toBe(JSON.stringify(result))
  })
})

describe('key inference — totality over hostile profiles', () => {
  const FIXTURES: readonly { readonly name: string; readonly make: () => unknown }[] = [
    { name: 'array Proxy', make: makeProxyArray },
    { name: 'object Proxy', make: makeProxyObject },
    { name: 'revoked Proxy', make: makeRevokedProxy },
    { name: 'all-traps Proxy', make: makeAllTrapsProxy },
    { name: 'throwing getter', make: () => makeThrowingGetter('nullCount', { rowCount: 3 }) },
    { name: 'unstringifiable', make: makeUnstringifiable },
    { name: 'null-prototype object', make: () => Object.create(null) },
  ]

  const healthy: DatasetProfile = profile(
    [keyColumn('id', 'BIGINT', 2), keyColumn('other', 'BIGINT', 2)],
    2,
  )

  it('every hostile fixture in every position: never throws, issues typed, candidates honest', () => {
    for (const { make } of FIXTURES) {
      const hostile = make()
      let result: ReturnType<typeof inferRowDiffKeys> | undefined
      expect(() => {
        result = inferRowDiffKeys(hostile as never, healthy)
      }).not.toThrow()
      expect(result?.candidates).toEqual([]) // an unreadable side proves nothing
      expect(result?.disclosure).toContain('no key candidate is provable')
      expect(result?.issues.length).toBeGreaterThan(0)
      for (const issue of result?.issues ?? []) {
        expect(issue.message.length).toBeGreaterThan(0)
        expect(issue.message).not.toContain('[object') // never-echo of hostile shapes
      }
      // and with the healthy side first
      expect(() => inferRowDiffKeys(healthy, hostile as never)).not.toThrow()
      // both sides hostile at once
      expect(() => inferRowDiffKeys(hostile as never, hostile as never)).not.toThrow()
    }
  })

  const UNUSABLE_ROWS: readonly { readonly label: string; readonly unusable: unknown }[] = [
    { label: 'null', unusable: null },
    { label: '42', unusable: 42 },
    { label: "'profile' (a string)", unusable: 'profile' },
    { label: 'true', unusable: true },
  ]

  it.each(UNUSABLE_ROWS)(
    'a top-level unusable side ($label) skips the aspect with its typed issue',
    ({ unusable }) => {
      const result = inferRowDiffKeys(unusable as never, healthy)
      expect(result.candidates).toEqual([])
      expect(result.issues.map((i) => i.code)).toEqual(['invalid-profile-input'])
      expect(result.issues[0]?.side).toBe('A')
      expect(result.disclosure).toContain('a profile side is unusable')
    },
  )
})
