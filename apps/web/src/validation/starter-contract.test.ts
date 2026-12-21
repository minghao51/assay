// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { parseContract } from '@assay/contracts'
import { buildStarterContract } from './starter-contract'

/**
 * ug-20 / UG-28 unit pins: the starter contract is canonical, deterministic,
 * re-parses to exactly the projected rules, and never guesses at a column
 * type it cannot express in the v1 vocabulary. Privacy: the fixed metadata
 * name and file name are the only identities it carries.
 */

const SCHEMA = [
  { name: 'order_id', type: 'BIGINT' },
  { name: 'region', type: 'VARCHAR' },
  { name: 'signup_date', type: 'DATE' },
  { name: 'active', type: 'BOOLEAN' },
  { name: 'amount', type: 'DECIMAL(10,2)' },
  { name: 'nickname', type: 'TEXT' },
  // Omitted: no confident vocabulary spelling.
  { name: 'tags', type: 'VARCHAR[]' },
  { name: 'meta', type: 'STRUCT(a INTEGER)' },
  { name: 'bad_decimal', type: 'DECIMAL(5,9)' },
  { name: 'weird', type: 'WEIRD_TYPE' },
] as const

/**
 * A deliberately filename-like fixture: the same shape as the e2e
 * `customers.parquet` dataset. The builder's only inputs are these projected
 * column names/types — there is no channel for a dataset file name or values —
 * so the complete output is a fixed literal.
 */
const FILENAME_LIKE_SCHEMA = [
  { name: 'customer_id', type: 'BIGINT' },
  { name: 'country', type: 'VARCHAR' },
  { name: 'income', type: 'BIGINT' },
  { name: 'signup_date', type: 'DATE' },
] as const

const FILENAME_LIKE_EXPECTED = `format: v1
name: starter-contract
version: 1
columns:
  - name: customer_id
    type: BIGINT
  - name: country
    type: VARCHAR
  - name: income
    type: BIGINT
  - name: signup_date
    type: DATE
dataset:
  min-rows: 1
`

const EXPECTED_TEXT = `format: v1
name: starter-contract
version: 1
columns:
  - name: order_id
    type: BIGINT
  - name: region
    type: VARCHAR
  - name: signup_date
    type: DATE
  - name: active
    type: BOOLEAN
  - name: amount
    type: DECIMAL
  - name: nickname
    type: VARCHAR
dataset:
  min-rows: 1
`

describe('buildStarterContract', () => {
  it('returns null for an empty/unavailable schema', () => {
    expect(buildStarterContract([])).toBeNull()
  })

  it('builds the fixed new-file name and a canonical, deterministic document', () => {
    const first = buildStarterContract(SCHEMA)
    const second = buildStarterContract(SCHEMA)
    expect(first).not.toBeNull()
    expect(first?.fileName).toBe('assay-starter-contract.yaml')
    expect(first?.text).toBe(EXPECTED_TEXT)
    expect(second?.text).toBe(first?.text)
  })

  it('round-trips through the canonical parser to exactly the projected rules', () => {
    const starter = buildStarterContract(SCHEMA)
    if (starter === null) throw new Error('starter contract was not built')
    const parsed = parseContract(starter.text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.contract.metadata).toEqual({ name: 'starter-contract', version: 1 })
    expect(parsed.contract.columns).toEqual([
      { name: 'order_id', type: 'BIGINT' },
      { name: 'region', type: 'VARCHAR' },
      { name: 'signup_date', type: 'DATE' },
      { name: 'active', type: 'BOOLEAN' },
      { name: 'amount', type: 'DECIMAL' },
      { name: 'nickname', type: 'VARCHAR' },
    ])
    expect(parsed.contract.dataset).toEqual({ minRows: 1 })
  })

  it('omits every unmappable column rather than guessing', () => {
    const starter = buildStarterContract([
      { name: 'tags', type: 'VARCHAR[]' },
      { name: 'meta', type: 'STRUCT(a INTEGER)' },
      { name: 'bad_decimal', type: 'DECIMAL(5,9)' },
      { name: 'weird', type: 'WEIRD_TYPE' },
    ])
    if (starter === null) throw new Error('starter contract was not built')
    const parsed = parseContract(starter.text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.contract.columns).toEqual([])
    expect(parsed.contract.dataset).toEqual({ minRows: 1 })
  })

  it('carries the fixed metadata identity and file name (ADR 0025)', () => {
    const starter = buildStarterContract(FILENAME_LIKE_SCHEMA)
    if (starter === null) throw new Error('starter contract was not built')
    // Fixed identity on BOTH the bytes and the suggested file name, and the
    // complete document is the projected literal — the builder's inputs are
    // schema names/types only (no filename or row-value channel exists).
    expect(starter.fileName).toBe('assay-starter-contract.yaml')
    expect(starter.text).toBe(FILENAME_LIKE_EXPECTED)
  })
})
