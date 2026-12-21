// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { RunGuard } from './run-guard'

describe('RunGuard — generation guard for SQL runs', () => {
  // Only the NEWEST issued token is ever active. Why that matters: an older
  // run's late result/rejection must never render once a newer run has begun,
  // so supersession — not the token's numeric value, which is an
  // implementation detail — is the contract pinned here.
  const supersessionRows: readonly {
    readonly name: string
    readonly expected: readonly boolean[]
  }[] = [
    { name: 'a begun token is active', expected: [true] },
    {
      name: 'a newer run supersedes older ones (late results of superseded runs never render)',
      expected: [false, true],
    },
  ]

  it.each(supersessionRows)('$name', ({ expected }) => {
    const guard = new RunGuard()
    // One `begin()` per row entry, so a row states how many runs it begins and
    // which of those tokens must still be active, in issue order.
    const tokens = expected.map(() => guard.begin())
    expect(tokens.map((token) => guard.isActive(token))).toEqual(expected)
  })

  it('invalidate() abandons the current run without beginning a new one (the Cancel path)', () => {
    const guard = new RunGuard()
    const token = guard.begin()
    guard.invalidate()
    expect(guard.isActive(token)).toBe(false)
  })

  const reuseRows: readonly {
    readonly name: string
    readonly furtherBegins: number
  }[] = [
    {
      name: 'generations are monotonic: an abandoned token can never be re-activated by later runs',
      furtherBegins: 5,
    },
    {
      name: 'after invalidate(), the next begin() is active again (the pane stays usable)',
      furtherBegins: 1,
    },
  ]

  it.each(reuseRows)('$name', ({ furtherBegins }) => {
    const guard = new RunGuard()
    const abandoned = guard.begin()
    guard.invalidate()
    // Generations are monotonic and never repeat — a token is only ever issued
    // by begin() and only ever checked by isActive() — so the abandoned run's
    // late result stays dead no matter how many further runs begin, while the
    // guard itself stays reusable.
    for (let begun = 0; begun < furtherBegins; begun += 1) {
      const token = guard.begin()
      expect(guard.isActive(abandoned)).toBe(false)
      expect(guard.isActive(token)).toBe(true)
    }
  })

  it('nothing is active before the first begin (token 0 / never begun)', () => {
    const guard = new RunGuard()
    // A never-begun token can never pass a token check: 0 is the "nothing
    // began" generation and is never issued as a run token…
    expect(guard.isActive(0)).toBe(false)
    // …and the first token a fresh guard will ever issue is inactive until
    // begin() actually hands it out — no run exists yet, so no token is live.
    // (Honest limit: this is the fresh-guard case only. `invalidate()` before
    // any `begin()` bumps the generation to 1, so token 1 then reads as active;
    // no caller can hold that token — tokens come only from begin() — so that
    // quirk is deliberately not pinned here as if it were a contract.)
    expect(guard.isActive(1)).toBe(false)
  })
})
