// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { domId, encodeIdText, encodePath, encodePathSegment } from './dom-id'

/**
 * AR-W11 grammar pins (S4). The old `[^A-Za-z0-9_-] → -` mapping was lossy, so
 * distinct dataset-derived names produced duplicate DOM ids/expansion keys.
 * The shared encoder must be injective and stable.
 */

describe('encodeIdText (AR-W11)', () => {
  it('maps distinct texts to distinct encodings', () => {
    const names = ['a.b', 'a-b', 'a b', 'a_b', 'x!y', 'x?y', 'x/y', 'weird "quoted" key']
    const ids = names.map(encodeIdText)
    expect(new Set(ids).size).toBe(names.length)
    expect(encodeIdText('a.b')).not.toBe(encodeIdText('a-b'))
    expect(encodeIdText('a b')).not.toBe(encodeIdText('a_b'))
  })

  it('is stable, hex-only, and total', () => {
    expect(encodeIdText('a.b')).toBe(encodeIdText('a.b'))
    expect(encodeIdText('a.b')).toMatch(/^[0-9a-f-]+$/)
    // A lone surrogate must not throw (names are untrusted text).
    expect(() => encodeIdText('\uD800')).not.toThrow()
  })
})

describe('domId / encodePathSegment / encodePath encoder matrix (S4)', () => {
  const ENCODER_ROWS: readonly { readonly name: string; readonly check: () => void }[] = [
    {
      name: 'domId prefixes the hex encoding of a.b',
      check: () => {
        expect(domId('filter-input', 'a.b')).toBe('filter-input-61-2e-62')
      },
    },
    {
      name: 'encodePathSegment passes the safe segment deep through',
      check: () => {
        expect(encodePathSegment('deep')).toBe('deep')
      },
    },
    {
      name: 'encodePathSegment encodes a.b behind the ~ marker',
      check: () => {
        expect(encodePathSegment('a.b')).toBe('~61-2e-62')
      },
    },
    {
      name: 'encodePathSegment encodes x/y behind the ~ marker',
      check: () => {
        expect(encodePathSegment('x/y')).toBe('~78-2f-79')
      },
    },
    {
      name: 'encodePathSegment never lets an encoded segment look safe (~61-2e-62 vs a.b)',
      check: () => {
        // The `~` marker is outside the safe set, so an encoded segment can never
        // collide with a literal safe segment that happens to look hex-like.
        expect(encodePathSegment('~61-2e-62')).not.toBe(encodePathSegment('a.b'))
        expect(encodePathSegment('a-b')).not.toBe(encodePathSegment('a.b'))
      },
    },
    {
      name: 'encodePath distinguishes a / key from real nesting (x/y vs x, y)',
      check: () => {
        expect(encodePath(['x/y'])).not.toBe(encodePath(['x', 'y']))
        expect(encodePath(['a.b'])).not.toBe(encodePath(['a-b']))
        // `/` is only ever the separator: no single encoded segment contains it.
        expect(encodePath(['x/y'])).not.toContain('/')
        expect(encodePath(['x', 'y'])).toBe('x/y')
      },
    },
  ]

  it.each(ENCODER_ROWS)('$name', ({ check }) => {
    check()
  })
})
