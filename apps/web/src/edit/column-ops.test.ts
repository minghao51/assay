// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { COMMON_CAST_TARGETS, validateCastTarget, validateRenameTarget } from './column-ops'

describe('validateRenameTarget — non-empty is the only client rule', () => {
  const rows: readonly {
    readonly name: string
    readonly input: string
    readonly expected: ReturnType<typeof validateRenameTarget>
  }[] = [
    {
      name: 'trims and accepts a non-empty name',
      input: '  nation  ',
      expected: { ok: true, name: 'nation' },
    },
    {
      name: 'refuses an empty name with a readable reason',
      input: '',
      expected: { ok: false, reason: 'Enter a column name.' },
    },
    {
      name: 'refuses a whitespace-only name with a readable reason',
      input: '   ',
      expected: { ok: false, reason: 'Enter a column name.' },
    },
    {
      // The target need not exist in any list passed here; collisions are a
      // typed domain conflict surfaced by the app, not a client guess.
      name: 'does not pre-check collisions (the domain owns the effective schema)',
      input: 'country',
      expected: { ok: true, name: 'country' },
    },
  ]

  it.each(rows)('$name', (row) => {
    expect(validateRenameTarget(row.input), row.name).toEqual(row.expected)
  })
})

describe('validateCastTarget — the engine validator gates every spelling', () => {
  it('accepts every common target', () => {
    for (const target of COMMON_CAST_TARGETS) {
      expect(validateCastTarget(target), target).toEqual({ ok: true, targetType: target })
    }
  })

  const customRows: readonly {
    readonly name: string
    readonly input: string
    readonly expected: { readonly ok: true; readonly targetType: string }
  }[] = [
    {
      name: 'accepts a well-shaped custom spelling and trims it',
      input: '  DECIMAL(10,2) ',
      expected: { ok: true, targetType: 'DECIMAL(10,2)' },
    },
    {
      name: 'accepts a well-shaped STRUCT custom spelling',
      input: 'STRUCT(x INTEGER, y VARCHAR)',
      expected: { ok: true, targetType: 'STRUCT(x INTEGER, y VARCHAR)' },
    },
    {
      // `INTEGER[100001]` is structurally valid (a fixed-size array extent is any
      // integer >= 1) but the engine caps an ARRAY size at 100000, so it reaches
      // the engine and is rejected at schema materialization. This is the
      // *second* failure class: shape validity here, tighter bounds engine-side —
      // never silently accepted as worked. (`TIMESTAMP(10)` is no longer an
      // example of this class: the validator now encodes the engine's own 0..9
      // precision bound, so it is refused in the first class.)
      name: 'accepts a well-shaped but engine-rejected type — the engine owns the tight bounds',
      input: 'INTEGER[100001]',
      expected: { ok: true, targetType: 'INTEGER[100001]' },
    },
  ]

  it.each(customRows)('$name', (row) => {
    expect(validateCastTarget(row.input), row.name).toEqual(row.expected)
  })

  const invalidRows: readonly { readonly name: string; readonly input: string }[] = [
    { name: 'refuses extra DECIMAL arguments', input: 'VARCHAR(1,2,3)' },
    { name: 'refuses a single-argument MAP', input: 'MAP(INTEGER)' },
    { name: 'refuses an injected statement', input: 'INTEGER; DROP TABLE t' },
    { name: 'refuses a truncated keyword', input: 'INTEGR(2)' },
    { name: 'refuses the empty spelling', input: '' },
  ]

  it.each(invalidRows)('$name', (row) => {
    const result = validateCastTarget(row.input)
    expect(result.ok, row.input).toBe(false)
    if (!result.ok)
      expect(result.reason, row.input).toMatch(/valid column type|Choose a target type/)
  })
})
