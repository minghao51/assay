// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  CONTRACT_TYPE_ALIASES,
  CONTRACT_TYPE_VOCABULARY,
  contractTypeHint,
  isKnownContractType,
} from './vocabulary'

/**
 * The declared-type vocabulary is documented in-package plain data
 * (`vocabulary.ts`); these pins keep it disciplined. The m5-2 engine work
 * adds the *agreement* test (every spelling here is a real engine type);
 * this file pins the list's internal invariants so the agreement test can
 * rely on them.
 */
describe('CONTRACT_TYPE_VOCABULARY', () => {
  it('list invariants: non-empty, unique, sorted ascending, bare uppercase ASCII, covering the v1 scalar spaces', () => {
    // non-empty, unique, sorted ascending (canonical-list discipline)
    expect(CONTRACT_TYPE_VOCABULARY.length).toBeGreaterThan(0)
    expect([...CONTRACT_TYPE_VOCABULARY]).toEqual([...new Set(CONTRACT_TYPE_VOCABULARY)])
    expect([...CONTRACT_TYPE_VOCABULARY]).toEqual([...CONTRACT_TYPE_VOCABULARY].sort())
    // every entry is a bare uppercase ASCII identifier (canonical spelling, no parameters)
    for (const spelling of CONTRACT_TYPE_VOCABULARY) {
      expect(spelling).toMatch(/^[A-Z0-9]+$/)
    }
    // covers the scalar spaces a v1 contract realistically constrains
    for (const expected of [
      'BOOLEAN',
      'INTEGER',
      'BIGINT',
      'DOUBLE',
      'DECIMAL',
      'VARCHAR',
      'DATE',
      'TIMESTAMP',
    ]) {
      expect(CONTRACT_TYPE_VOCABULARY).toContain(expected)
    }
  })
})

describe('isKnownContractType', () => {
  it('accepts exactly the vocabulary, case-sensitively and without parameters', () => {
    for (const spelling of CONTRACT_TYPE_VOCABULARY) {
      expect(isKnownContractType(spelling)).toBe(true)
    }
    const unknown = [
      '',
      'varchar',
      'Varchar',
      ' BIGINT',
      'BIGINT ',
      'DECIMAL(18,3)',
      'VARCHAR[]',
      'TIMESTAMP WITH TIME ZONE',
      'ANY',
    ]
    for (const spelling of unknown) {
      expect(isKnownContractType(spelling)).toBe(false)
    }
  })
})

describe('CONTRACT_TYPE_ALIASES', () => {
  it('maps every alias to a vocabulary member and invents no hint for unknown non-alias spellings', () => {
    const vocabulary = new Set<string>(CONTRACT_TYPE_VOCABULARY)
    for (const [alias, canonical] of Object.entries(CONTRACT_TYPE_ALIASES)) {
      expect(vocabulary.has(canonical)).toBe(true)
      expect(isKnownContractType(alias)).toBe(false) // aliases are hints, never accepted spellings
      expect(contractTypeHint(alias)).toBe(canonical)
    }
    // unknown non-alias spellings get no invented suggestions
    for (const spelling of ['VARCHARX', 'varchar', '']) {
      expect(contractTypeHint(spelling), spelling).toBeNull()
    }
  })

  it('adversarial spellings find no inherited members (own-property lookup only)', () => {
    // A plain-record index would inherit Object.prototype members and make
    // the parser suggest absurd "canonical" types for these (the round-1
    // review's item: `type: __proto__` produced "did you mean
    // \"[object Object]\"?"). Every own-property check must return null.
    for (const adversarial of [
      '__proto__',
      'constructor',
      'toString',
      'valueOf',
      'hasOwnProperty',
      'propertyIsEnumerable',
      'toLocaleString',
      'isPrototypeOf',
    ]) {
      expect(contractTypeHint(adversarial)).toBeNull()
      expect(isKnownContractType(adversarial)).toBe(false)
    }
  })
})
