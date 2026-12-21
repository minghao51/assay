// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { canonicalDecimal, isExactDecimalLiteral } from './numeric'

/**
 * Unit pins for the exact-numeric-intent gate (m5-0 round 2 review item 1).
 * The end-to-end behavior (which keys reject which literals, at which
 * position) is pinned in `parse.test.ts`; these pins fix the decimal
 * canonicalization itself, including the equivalence classes the
 * round-trip comparison relies on. Folded into one table per helper
 * (`canonicalDecimal` and `isExactDecimalLiteral`), each row carrying its own
 * expected value.
 */
describe('canonicalDecimal', () => {
  it.each<[string, ReturnType<typeof canonicalDecimal>]>([
    ['9007199254740993', { negative: false, digits: '9007199254740993', exponent: 0 }],
    // same value, exponential spelling
    ['9.007199254740993e15', { negative: false, digits: '9007199254740993', exponent: 0 }],
    ['+9007199254740993', { negative: false, digits: '9007199254740993', exponent: 0 }],
    // leading/trailing zeros are stripped into the exponent
    ['0.10', { negative: false, digits: '1', exponent: -1 }],
    ['0.1', { negative: false, digits: '1', exponent: -1 }],
    ['.10', { negative: false, digits: '1', exponent: -1 }],
    ['100', { negative: false, digits: '1', exponent: 2 }],
    ['001.2300', { negative: false, digits: '123', exponent: -2 }],
    // negatives canonicalize; ±0 collapse to one form
    ['-2.5', { negative: true, digits: '25', exponent: -1 }],
    ['-0', { negative: false, digits: '0', exponent: 0 }],
    ['0.0', { negative: false, digits: '0', exponent: 0 }],
    ['-0.0e5', { negative: false, digits: '0', exponent: 0 }],
    // exponent spellings JS itself renders (String(1e21) === "1e+21")
    ['1e+21', { negative: false, digits: '1', exponent: 21 }],
    ['1e21', { negative: false, digits: '1', exponent: 21 }],
    ['1000000000000000000000', { negative: false, digits: '1', exponent: 21 }],
    ['1e-7', { negative: false, digits: '1', exponent: -7 }],
    // anything that is not a plain decimal literal returns null
    ['', null],
    ['  ', null],
    ['0x1F', null],
    ['1_000', null],
    ['abc', null],
    ['1,5', null],
    ['!!int 5', null],
    ['1e', null],
    ['.', null],
    ['- .5', null],
    ['1..2', null],
  ])('canonicalizes %j to its one unique form', (input, expected) => {
    expect(canonicalDecimal(input)).toEqual(expected)
  })
})

describe('isExactDecimalLiteral — exact or rejected', () => {
  it.each<[string, number, boolean]>([
    // accepts literals the double carries exactly
    ['9007199254740992', 9007199254740992, true], // 2^53 exactly
    ['9.007199254740992e15', 9007199254740992, true],
    ['0.1', 0.1, true],
    ['0.10', 0.1, true], // trailing zero: same decimal
    ['1e2', 100, true], // value equality, not spelling equality
    ['5.0', 5, true],
    ['-0.5', -0.5, true],
    // rejects the silent-corruption case: a literal the parse would alter
    ['9007199254740993', 9007199254740992, false], // the review's example
    ['9.007199254740993e15', 9007199254740992, false],
    ['0.1000000000000000000000001', 0.1, false],
    ['9999999999999999', 10000000000000000, false],
    // fails closed on spellings whose exact value cannot be verified
    ['0x1F', 31, false], // parses as a number, not a verifiable decimal literal
    ['!!int 5', 5, false],
    ['', 0, false],
  ])('accepts %j against %s only when exact: %s', (literal, value, expected) => {
    expect(isExactDecimalLiteral(literal, value)).toBe(expected)
  })
})
