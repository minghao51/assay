// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { quoteIdentifier } from '@assay/validation'
import { quotePortIdentifier } from './identifiers.js'

const HOSTILE_NAMES = [
  'customers',
  'customer_id',
  'a b',
  'a"b',
  "a'b",
  'a;b',
  'a--b',
  'ünï',
  '1',
  'weird "quoted" key',
  '__proto__',
  'select',
  'a\nb',
  'a\\b',
  '',
]

describe('quotePortIdentifier', () => {
  it('renders every hostile name exactly like @assay/validation', () => {
    // The wrapper must delegate to `@assay/validation` rather than hand-rolling
    // quoting (m4-2 injection lesson). Each assertion names its row so a
    // failure identifies the offending name.
    for (const name of HOSTILE_NAMES) {
      expect(quotePortIdentifier(name), JSON.stringify(name)).toBe(quoteIdentifier(name))
    }
  })
})
