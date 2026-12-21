// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { checkRe2SubsetPattern } from './re2-subset'

/**
 * Pins for the conservative RE2-subset filter (m5-5). The filter is a
 * conversion-time gate for JSON Schema `pattern` values — deliberately
 * NARROWER than the binding-time RE2 checker in `@assay/validation` (m5-1),
 * which stays authoritative. See the module doc for the division of labor:
 * refused here → typed unsupported-key at conversion; accepted → carried
 * verbatim and judged at binding time.
 *
 * Folded into two tables (accepted / refused, each row naming its pattern
 * and carrying its own expected reason) plus the scale-totality block.
 */

/** Assert a pattern is inside the conservative subset. */
function accept(pattern: string): void {
  expect(checkRe2SubsetPattern(pattern)).toEqual({ valid: true })
}

const ACCEPT_PATTERNS: readonly string[] = [
  // literals, operators, and the empty pattern
  '',
  'abc',
  'ünïcødé — ✓', // literal non-ASCII codepoints (no backslash)
  '.',
  '^a$',
  'a|b',
  'a|', // empty branch: valid RE2 (not valid ECMA — RE2 semantics govern, see module doc)
  '()',
  'a\\|b',
  'a\\]b',
  '}',
  ']',
  'a{,5}', // not a quantifier shape → literal brace (RE2's own rule)
  // groups: plain, non-capturing, ECMA-free flag spellings, and (?P<name>)
  '(a)',
  '(a|b)+c?',
  '(?:ab)',
  '(?i)',
  '(?im)',
  '(?i)abc',
  '(?im:x)',
  '(?P<name>a+b)',
  '(?P<n_1>x)(?P<a>\\d)',
  '(a(b(c))d)',
  '(?ii)', // repeated flag letters are fine — the refusals mean "the '-' / the letter", not repetition
  // quantifiers with RE2 limits, lazy forms included
  'a*',
  'a+',
  'a?',
  'a*?',
  'a+?',
  'a??',
  'a{2}',
  'a{2,}',
  'a{2,4}',
  'a{2,4}?',
  'a{0,1000}',
  'a{1000}',
  // S7: the product of nested repeat counts is bounded at 1000 too.
  '(a{40}){25}', // 40 × 25 = 1000
  '((a{10}){10}){10}', // 10 × 10 × 10 = 1000
  '(a{1000}){1}',
  '(a{100}){10,}', // unbounded max contributes its minimum 10
  '(a{2}){500}',
  '(a{100}){10}',
  '(a{31}){32}',
  // character classes: ranges, negation, escaped items, edge dashes
  '[abc]',
  '[a-z]+',
  '[^a-z]',
  '[A-Za-z0-9_]',
  '[a\\-z]', // escaped dash: literals a, -, z
  '[\\]]',
  '[-a]', // leading dash is literal
  '[a-]', // trailing dash is literal
  '[\\d\\s]',
  '[^\\w.]',
  '[[]', // '[' is a literal class item (only '[:' is special — refused below)
  '[A-F0-9 -]',
  '[]a]', // leading ] is a literal member in both dialects (AR-V1)
  '[]]',
  '[^]a]',
  // au3-10: range endpoints are code points, so an astral range
  // (U+1F600–U+1F604) is ascending — code-unit math would call it reversed.
  '[😀-😄]',
  // the escape whitelist
  '\\d',
  '\\D',
  '\\s',
  '\\S',
  '\\w',
  '\\W',
  '\\b',
  '\\B',
  '\\bfoo\\b',
  '\\n\\t\\r\\f',
  '\\v', // vertical tab in both ECMA-262 and RE2 (AR-V1)
  '[\\v]',
  '\\w+@\\w+\\.com',
  '\\{\\}', // escaped ASCII punctuation → literal
  'a\\\\b', // escaped backslash
  // nesting exactly up to the documented depth bound (100)
  `(${'('.repeat(99)}a${')'.repeat(99)})`,
]

describe('accepted: the documented conservative subset', () => {
  it.each(ACCEPT_PATTERNS.map((pattern) => ({ name: pattern, pattern })))(
    'accepts $name',
    ({ pattern }) => {
      accept(pattern)
    },
  )
})

/** Refused string patterns, each with its own stable reason fragment. */
const REFUSED_PATTERNS: ReadonlyArray<
  readonly [pattern: string, reasonFragment: string, alsoContains?: string]
> = [
  // lookarounds, lookbehinds, ECMA named groups, atomic groups
  ['a(?=b)', 'lookaround'],
  ['a(?!b)', 'lookaround'],
  ['(?<=a)b', 'lookbehind'],
  ['(?<!a)b', 'lookbehind'],
  ['(?<name>x)', '(?P<name>'],
  ['(?>a)', 'atomic'],
  // possessive quantifiers
  ['a*+', 'possessive'],
  ['a++', 'possessive'],
  ['a?+', 'possessive'],
  ['a{2,4}+', 'possessive'],
  ['a*?+', 'possessive'], // lazy then possessive
  // backreferences and the whole decimal-escape class
  ['(a)\\1', '\\0–\\9'],
  ['\\2', '\\0–\\9'],
  ['\\0', '\\0–\\9'],
  ['\\012', '\\0–\\9'],
  // escapes whose ECMA-262 and RE2 readings diverge, and RE2-absent escapes
  ['\\A', 'anchor'],
  ['\\z', 'anchor'],
  ['\\a', 'bell'],
  ['\\cA', 'control escape'],
  ['\\u0041', 'RE2 has no \\u escape'],
  ['\\u{41}', 'RE2 has no'],
  ['\\p{L}', 'Unicode property'],
  ['\\P{L}', 'Unicode property'],
  ['\\Qa+b\\E', 'quoting'],
  ['\\E', 'quoting'],
  ['\\Z', 'not RE2'],
  ['\\K', 'unsupported escape'],
  ['\\q', 'unsupported escape'],
  ['\\', 'trailing backslash'],
  // \xHH — accepted by RE2 itself, but exotic and refused by this narrower
  // filter. Direction-of-divergence pin: m5-1's binding-time checker accepts
  // \xHH; this conversion filter refuses it (queue guidance on exotic
  // escapes). The divergence is safe: refusal is a visible unsupported-key
  // error.
  ['\\x41', 'conservative filter'],
  // POSIX classes (not part of the ECMA-262 JSON Schema dialect)
  ['[[:digit:]]', 'POSIX'],
  ['[a-[:digit:]]', 'POSIX'], // also as a range endpoint
  ['[[:alpha:][:digit:]]', 'POSIX'],
  // structurally malformed patterns
  ['(a', 'unbalanced parenthesis'],
  ['a)b', 'unbalanced parenthesis'],
  ['[abc', 'unterminated character class'],
  ['[]', 'unterminated character class'],
  ['[^]', 'unterminated character class'],
  ['[z-a]', 'reversed'],
  // au3-10: genuinely reversed astral range, code-point reason (also names the range)
  ['[😄-😀]', 'reversed', '😄-😀'],
  ['[a-\\d]', 'not a single character'],
  ['[a-[b]]', 'POSIX'], // '[' as a range endpoint
  ['a**', 'nothing to repeat'],
  ['*a', 'nothing to repeat'],
  ['^*', 'nothing to repeat'],
  ['(?i)*', 'nothing to repeat'],
  ['a{1001}', 'exceeds the RE2 limit'],
  ['a{2,1001}', 'exceeds the RE2 limit'],
  ['a{3,2}', 'exceeds maximum'],
  // S7 nested-repetition product bound — each quantifier is ≤ 1000 but the
  // product is not; DuckDB 1.5.5 refuses these with `invalid repetition size`.
  ['(a{32}){32}', 'nested repetition product'], // 1024
  ['(a{31}){33}', 'nested repetition product'], // 1023
  ['(a{100}){11}', 'nested repetition product'], // 1100
  ['(a{1000}){1000}', 'nested repetition product'],
  ['(((a{10}){10}){10}){10}', 'nested repetition product'],
  ['(a{100}){10,11}', 'nested repetition product'], // bounded max exceeds
  ['(a{400,600}){2,}', 'nested repetition product'], // inner max × outer min = 1200
  ['(a{100}){11,}', 'nested repetition product'], // unbounded min 11 exceeds
  // flag-group forms beyond the accepted i m s U letters (no negation)
  ['(?-i)x', 'unsupported group syntax'],
  ['(?i-s)x', 'unsupported group syntax'],
  ['(?i-)', 'unsupported group syntax'],
  ['(?x)x', 'unsupported group syntax'],
  ['(?)', 'unsupported group syntax'],
  // NUL, non-ASCII escapes, and patterns beyond the nesting bound
  ['a\u0000b', 'NUL'],
  ['\\é', 'invalid escape'],
  ['\\😀', 'invalid escape'],
  [`(${'('.repeat(101)}a${')'.repeat(101)})`, 'nesting bound'],
]

/** Non-string inputs degrade to a typed "must be a string" refusal. */
const NON_STRING_INPUTS: ReadonlyArray<readonly [name: string, input: unknown]> = [
  ['non-string: undefined', undefined],
  ['non-string: null', null],
  ['non-string: number', 42],
  ['non-string: object', { evil: true }],
  ['non-string: array', ['a']],
  ['non-string: symbol', Symbol('x')],
]

const REJECT_CASES = [
  ...REFUSED_PATTERNS.map(([pattern, reasonFragment, alsoContains]) => ({
    name: pattern,
    input: pattern as unknown,
    reasonFragment,
    alsoContains,
  })),
  ...NON_STRING_INPUTS.map(([name, input]) => ({
    name,
    input,
    reasonFragment: 'must be a string',
    alsoContains: undefined,
  })),
]

describe('refused: constructs RE2 cannot express (dialect honesty)', () => {
  it.each(REJECT_CASES)('refuses $name', ({ input, reasonFragment, alsoContains }) => {
    const result = checkRe2SubsetPattern(input as never)
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.reason).toContain(reasonFragment)
      if (alsoContains !== undefined) expect(result.reason).toContain(alsoContains)
    }
  })
})

describe('scale: long pathological inputs stay total (iterative scan, no runaway recursion)', () => {
  it('long pathological inputs stay total (iterative scan, no runaway recursion)', () => {
    expect(checkRe2SubsetPattern('a'.repeat(50000)).valid).toBe(true)
    expect(checkRe2SubsetPattern('\\'.repeat(50001)).valid).toBe(false) // odd count → trailing backslash
    expect(checkRe2SubsetPattern('[a-z]'.repeat(10000)).valid).toBe(true)
  })
})
