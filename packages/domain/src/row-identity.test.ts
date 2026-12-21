// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { baseRowId, displayRowKey, exportRowKey, insertRowId, parseRowId } from './row-identity'
import type { RowId } from './row-identity'
import { genAnchor, makeTestRng } from './property-testing'

describe('row identity — derivation shape', () => {
  it('derives base ids from (baseAnchor, base ordinal) and insert ids from (overlayAnchor, seq)', () => {
    expect(baseRowId('file-v1', 0)).toBe('base:file-v1#0')
    expect(baseRowId('file-v1', 12345)).toBe('base:file-v1#12345')
    expect(insertRowId('session-1', 7)).toBe('ins:session-1#7')
  })

  it('parse ∘ derive is the identity and injective for arbitrary anchor text (anchors may contain #)', () => {
    const rng = makeTestRng(20260918)
    for (let i = 0; i < 500; i++) {
      const anchor = genAnchor(rng, 'a')
      const ordinal = rng.int(0, 5000)
      const baseParsed = parseRowId(baseRowId(anchor, ordinal))
      expect(baseParsed).toEqual({ origin: 'base', anchor, ordinal })
      const seq = rng.int(0, 5000)
      const insertParsed = parseRowId(insertRowId(anchor, seq))
      expect(insertParsed).toEqual({ origin: 'insert', anchor, seq })
    }

    const anchors = ['a', 'a#1', 'a#1#2', ':', '#', '', 'x#', 'üñí', '0', 'file:v1#9']
    const seen = new Set<string>()
    for (const anchor of anchors) {
      for (let ordinal = 0; ordinal < 50; ordinal++) {
        const id = baseRowId(anchor, ordinal)
        expect(seen.has(id)).toBe(false)
        seen.add(id)
        expect(parseRowId(id)).toEqual({ origin: 'base', anchor, ordinal })
      }
      for (let seq = 0; seq < 50; seq++) {
        const id = insertRowId(anchor, seq)
        expect(seen.has(id)).toBe(false)
        seen.add(id)
        expect(parseRowId(id)).toEqual({ origin: 'insert', anchor, seq })
      }
    }
    // Base and insert id spaces are disjoint by prefix.
    for (const id of seen) {
      expect(id.startsWith('base:') || id.startsWith('ins:')).toBe(true)
    }
  })

  it('rejects anything not producible by derivation, including non-canonical ordinals', () => {
    const rejects: string[] = [
      '',
      'row-1',
      'BASE:file#1',
      'base:',
      'base:a',
      'base:a#',
      'base:a#007', // leading zero — not String(number) output
      'base:a#-1',
      'base:a#1.5',
      'base:a#1x',
      'base:a#+2',
      'ins:a',
      'ins:a#',
      'ins:a#01',
    ]
    for (const text of rejects) {
      expect(parseRowId(text as RowId)).toBeNull()
    }
    // Non-string garbage is unrepresentable in the RowId type; parse still
    // returns null rather than throwing for a cast value.
    expect(parseRowId('nonsense' as RowId)).toBeNull()
  })
})

interface ParsedBase {
  readonly origin: 'base'
  readonly anchor: string
  readonly ordinal: number
}

interface CanonicalCase {
  readonly name: string
  readonly id: RowId
  readonly displayKey: string
  readonly exportKey: string
  readonly parsed?: ParsedBase
}

const CANONICAL_CASES: readonly CanonicalCase[] = [
  {
    name: 'base ordinal 0',
    id: 'base:file-v1#0' as RowId,
    displayKey: 'base #0',
    exportKey: 'base:0',
  },
  {
    name: 'base ordinal 12345',
    id: 'base:file-v1#12345' as RowId,
    displayKey: 'base #12345',
    exportKey: 'base:12345',
  },
  {
    name: 'insert seq 7',
    id: 'ins:session-1#7' as RowId,
    displayKey: 'insert #7',
    exportKey: 'insert:7',
  },
  ...([0, 1, 42, 9999] as const).map((ordinal) => ({
    name: `base hashed anchor ordinal ${String(ordinal)}`,
    id: baseRowId('file-v1#with#hashes', ordinal),
    displayKey: `base #${String(ordinal)}`,
    exportKey: `base:${String(ordinal)}`,
    parsed: { origin: 'base' as const, anchor: 'file-v1#with#hashes', ordinal },
  })),
  {
    name: 'insert hashed anchor seq 3',
    id: insertRowId('overlay#x#y', 3),
    displayKey: 'insert #3',
    exportKey: 'insert:3',
  },
]

describe('row identity — display/export grammar (the shared, anchor-free forms)', () => {
  it.each(CANONICAL_CASES)(
    'renders canonical display/export spellings: $name',
    ({ id, displayKey, exportKey, parsed: expectedParsed }) => {
      expect(displayRowKey(id)).toBe(displayKey)
      expect(exportRowKey(id)).toBe(exportKey)
      if (expectedParsed !== undefined) {
        // Same inputs through parseRowId give the same anchor-free text.
        const parsed = parseRowId(id)
        expect(parsed).toEqual(expectedParsed)
        if (parsed === null || parsed.origin !== 'base') throw new Error('unreachable')
        expect(displayRowKey(id)).toBe(`base #${String(parsed.ordinal)}`)
      }
    },
  )

  it('drops the anchor token entirely from both forms', () => {
    // The anchor is a host-derived fingerprint; neither form may leak it.
    expect(displayRowKey('base:super-secret-anchor#5')).toBe('base #5')
    expect(exportRowKey('base:super-secret-anchor#5')).toBe('base:5')
    expect(displayRowKey('ins:overlay-token#5')).toBe('insert #5')
    expect(exportRowKey('ins:overlay-token#5')).toBe('insert:5')
  })

  it('degrades unparsable keys honestly — `unknown row` / `unknown`', () => {
    for (const text of ['', 'not-a-key', 'other:a#1', 'base:a#007', 'base:a#-1', 'base:a']) {
      expect(displayRowKey(text)).toBe('unknown row')
      expect(exportRowKey(text)).toBe('unknown')
    }
  })

  it('splits an anchor containing `#` at the last separator (the grammar is unambiguous)', () => {
    // Last-`#` split: the anchor `a#b` keeps its internal hash, so the
    // rendered ordinal/seq is the true tail, never the embedded `#b` part.
    expect(displayRowKey(baseRowId('a#b', 9))).toBe('base #9')
    expect(exportRowKey(baseRowId('a#b', 9))).toBe('base:9')
    expect(displayRowKey(insertRowId('#', 4))).toBe('insert #4')
    expect(exportRowKey(insertRowId('#', 4))).toBe('insert:4')
    // And a malformed key whose tail is not a canonical integer still
    // degrades rather than formatting an anchor fragment as an ordinal.
    expect(displayRowKey('base:a#b#c')).toBe('unknown row')
    expect(exportRowKey('base:a#b#c')).toBe('unknown')
  })
})
