// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  generateInstallToken,
  generateSessionToken,
  isHexOfLength,
  isInstallToken,
  isSessionToken,
} from './index.js'

interface GeneratorCase {
  readonly name: string
  readonly generate: () => string
  readonly guard: (value: unknown) => boolean
  readonly pattern: RegExp
}

const GENERATOR_CASES: readonly GeneratorCase[] = [
  {
    name: 'install tokens of exactly 32 lowercase hex chars',
    generate: generateInstallToken,
    guard: isInstallToken,
    pattern: /^[0-9a-f]{32}$/,
  },
  {
    name: 'session tokens of exactly 16 lowercase hex chars',
    generate: generateSessionToken,
    guard: isSessionToken,
    pattern: /^[0-9a-f]{16}$/,
  },
]

interface GuardCase {
  readonly name: string
  readonly check: () => boolean
  readonly expected: boolean
}

const GUARD_CASES: readonly GuardCase[] = [
  {
    name: 'install lowercase hex of 32',
    check: () => isInstallToken('a'.repeat(32)),
    expected: true,
  },
  {
    name: 'install uppercase rejected',
    check: () => isInstallToken('A'.repeat(32)),
    expected: false,
  },
  { name: 'install short rejected', check: () => isInstallToken('a'.repeat(31)), expected: false },
  {
    name: 'install non-hex rejected',
    check: () => isInstallToken('g'.repeat(32)),
    expected: false,
  },
  { name: 'install number rejected', check: () => isInstallToken(12345), expected: false },
  { name: 'install undefined rejected', check: () => isInstallToken(undefined), expected: false },
  {
    name: 'session lowercase hex of 16',
    check: () => isSessionToken('a'.repeat(16)),
    expected: true,
  },
  { name: 'session short rejected', check: () => isSessionToken('a'.repeat(15)), expected: false },
  {
    name: 'session space rejected',
    check: () => isSessionToken('ab cd'.padEnd(16, '0')),
    expected: false,
  },
  { name: 'session null rejected', check: () => isSessionToken(null), expected: false },
  { name: 'isHexOfLength empty length 0', check: () => isHexOfLength('', 0), expected: true },
  { name: 'isHexOfLength exact length 2', check: () => isHexOfLength('00', 2), expected: true },
  { name: 'isHexOfLength too short', check: () => isHexOfLength('0', 2), expected: false },
  { name: 'isHexOfLength non-hex', check: () => isHexOfLength('zz', 2), expected: false },
  { name: 'isHexOfLength non-string total', check: () => isHexOfLength(5, 1), expected: false },
]

describe('CSPRNG tokens (design §3.1, D9)', () => {
  it.each(GENERATOR_CASES)('generates $name', ({ generate, guard, pattern }) => {
    for (let index = 0; index < 64; index++) {
      const token = generate()
      expect(token).toMatch(pattern)
      expect(guard(token)).toBe(true)
    }
  })

  it('is not derived from any input: repeated calls are distinct', () => {
    const install = new Set<string>()
    const session = new Set<string>()
    for (let index = 0; index < 200; index++) {
      install.add(generateInstallToken())
      session.add(generateSessionToken())
    }
    expect(install.size).toBe(200)
    expect(session.size).toBe(200)
  })

  it.each(GUARD_CASES)(
    'enforces the exact grammar in the type guards: $name',
    ({ check, expected }) => {
      expect(check()).toBe(expected)
    },
  )
})
