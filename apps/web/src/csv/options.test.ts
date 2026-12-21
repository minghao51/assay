// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  EMPTY_CSV_REVIEW_FORM,
  adoptionOptions,
  effectiveOptionEntries,
  formOptionRecord,
  optionsFingerprint,
  previewOptions,
  wireCsvOptions,
} from './options'
import type { CsvReviewForm, CsvTypesRefusal } from './options'

/**
 * EW-03I-b — the option model against the engine's own vocabulary.
 *
 * These tests do not re-state the vocabulary: every refusal asserted here is
 * the string `@assay/engine-duckdb`'s `parseCsvOptions` produces, so a change
 * to the vocabulary (or a second, drifted copy of it in the web app) fails
 * here. The two locally authored behaviours are the types-textarea line syntax
 * (no value is ever echoed) and the two deliberate narrowings documented in
 * `options.ts`.
 */

function form(patch: Partial<CsvReviewForm> = {}): CsvReviewForm {
  return { ...EMPTY_CSV_REVIEW_FORM, ...patch }
}

describe('formOptionRecord — only the vocabulary keys, only when set', () => {
  it('omits every unset field instead of sending undefined values', () => {
    const built = formOptionRecord(EMPTY_CSV_REVIEW_FORM)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.record).toEqual({})
  })

  it('maps a fully populated form onto exactly the closed vocabulary keys', () => {
    const built = formOptionRecord(
      form({
        delim: ';',
        header: 'yes',
        allVarchar: 'no',
        sampleSize: '1000',
        nullstr: 'NA',
        dateformat: '%Y-%m-%d',
        quote: '"',
        escape: '\\',
        comment: '#',
        skip: '2',
        typesText: 'id: BIGINT\nlabel: VARCHAR',
      }),
    )
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(Object.keys(built.record).sort()).toEqual([
      'all_varchar',
      'columns',
      'comment',
      'dateformat',
      'delim',
      'escape',
      'header',
      'nullstr',
      'quote',
      'sample_size',
      'skip',
    ])
    expect(built.record['columns']).toEqual({ id: 'BIGINT', label: 'VARCHAR' })
    expect(built.record['header']).toBe(true)
    expect(built.record['all_varchar']).toBe(false)
    expect(built.record['skip']).toBe(2)
    expect(built.record['sample_size']).toBe(1000)
  })

  it('treats an empty types box as "no declaration", not an empty map', () => {
    const built = formOptionRecord(form({ typesText: '   \n  ' }))
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.record['columns']).toBeUndefined()
  })
})

describe('previewOptions — the engine vocabulary decides, not this module', () => {
  it('accepts a well-formed set and returns the canonical options', () => {
    const parsed = previewOptions(form({ delim: '|', header: 'no', sampleSize: '10' }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.options).toEqual({ header: false, delim: '|', sample_size: 10 })
  })

  const refusalCases: readonly (readonly [
    string,
    Partial<CsvReviewForm>,
    { readonly exact: string } | { readonly contains: readonly string[] },
  ])[] = [
    [
      'surfaces the vocabulary refusal for a non-numeric skip, naming the key',
      { skip: 'soon' },
      { exact: 'CSV option skip must be a non-negative safe integer' },
    ],
    [
      'surfaces the inference-budget refusal for sample_size = -1',
      { sampleSize: '-1' },
      { contains: ['CSV option sample_size = -1', '100000 rows'] },
    ],
    [
      'refuses a sample_size past the budget',
      { sampleSize: '100001' },
      { contains: ['exceeds the preview inference budget'] },
    ],
    [
      'refuses a declared type the engine validator rejects',
      { typesText: 'id: DECIMAL(1,2,3)' },
      // `DECIMAL(1,2,3)` is well-shaped enough to reach a binder but is not a
      // type expression (the validator's arity rule). A merely UNKNOWN type name
      // is accepted here by design (the validator proves shape, not the catalog)
      // and then fails in the engine, whose first line the failure surface
      // shows — see the row report's option matrix.
      { exact: 'CSV option columns.id is not a valid engine type expression' },
    ],
    [
      'refuses a 65-code-point string option before dispatch',
      { delim: 'x'.repeat(65) },
      { contains: ['at most 64 code points'] },
    ],
  ]

  it.each(refusalCases)('%s', (_label, patch, expectedReason) => {
    const parsed = previewOptions(form(patch))
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    if ('exact' in expectedReason) {
      expect(parsed.reason).toBe(expectedReason.exact)
    } else {
      for (const part of expectedReason.contains) expect(parsed.reason).toContain(part)
    }
  })
})

describe('adoptionOptions — sample_size never rides engine/open (ADR 0049 item 1)', () => {
  it('drops sample_size and keeps every other reviewed option', () => {
    const parsed = previewOptions(
      form({
        delim: ';',
        header: 'yes',
        allVarchar: 'yes',
        sampleSize: '500',
        typesText: 'a: BIGINT',
      }),
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const adopted = adoptionOptions(parsed.options)
    expect(adopted).toEqual({
      header: true,
      delim: ';',
      all_varchar: true,
      columns: { a: 'BIGINT' },
    })
    expect('sample_size' in adopted).toBe(false)
  })

  it('copies the declared-columns map instead of aliasing it', () => {
    const parsed = previewOptions(form({ typesText: 'a: BIGINT' }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const adopted = adoptionOptions(parsed.options)
    expect(adopted.columns).not.toBe(parsed.options.columns)
    expect(adopted.columns).toEqual({ a: 'BIGINT' })
  })
})

describe('declared types — a repeated column name is refused, never overwritten (B01)', () => {
  const malformedLineCases: readonly (readonly [string, string, number, readonly string[]])[] = [
    [
      'refuses a malformed types line with its own value-free sentence',
      'id BIGINT',
      1,
      // The refusal never echoes the typed line (a header name is dataset content).
      ['id'],
    ],
    [
      'reports the malformed line number with its own value-free sentence',
      'id: BIGINT\nnope',
      2,
      [],
    ],
  ]

  it.each(malformedLineCases)('%s', (_label, typesText, line, forbidden) => {
    const built = formOptionRecord(form({ typesText }))
    expect(built.ok).toBe(false)
    if (built.ok) return
    expect(built.refusal).toEqual({ code: 'malformed-line', line })
    const refused = previewOptions(form({ typesText }))
    expect(refused.ok).toBe(false)
    if (refused.ok) return
    expect(refused.reason).toBe('Each line must read name: TYPE.')
    for (const needle of forbidden) expect(refused.reason).not.toContain(needle)
  })

  const acceptedAndDuplicateCases: readonly (readonly [
    string,
    string,
    (
      | { readonly ok: true; readonly columnNames: readonly string[] }
      | { readonly ok: false; readonly refusal: CsvTypesRefusal }
    ),
  ])[] = [
    [
      'refuses a repeated name even when the type repeats exactly',
      'id: BIGINT\nid: BIGINT',
      { ok: false, refusal: { code: 'duplicate-column', line: 2 } },
    ],
    [
      'refuses a repeated name with a different type (no silent last-wins overwrite)',
      // The pre-fix code assigned `columns[name] = type`, so the second line
      // silently replaced the first: a declared type was lost with no notice.
      'id: BIGINT\nid: VARCHAR',
      { ok: false, refusal: { code: 'duplicate-column', line: 2 } },
    ],
    [
      'decides sameness from the parsed names (surrounding whitespace stripped)',
      '  id : BIGINT \n\tid:\tVARCHAR',
      { ok: false, refusal: { code: 'duplicate-column', line: 2 } },
    ],
    [
      'keeps names case-sensitive: a and A are different columns',
      'a: BIGINT\nA: VARCHAR',
      { ok: true, columnNames: ['a', 'A'] },
    ],
    [
      'keeps line numbering across blank lines',
      '\n\nid: BIGINT\n   \nid: VARCHAR',
      { ok: false, refusal: { code: 'duplicate-column', line: 5 } },
    ],
  ]

  it.each(acceptedAndDuplicateCases)('%s', (_label, typesText, outcome) => {
    const built = formOptionRecord(form({ typesText }))
    if (outcome.ok) {
      expect(built.ok).toBe(true)
      if (!built.ok) return
      expect(Object.keys(built.record['columns'] as Record<string, string>)).toEqual(
        outcome.columnNames,
      )
    } else {
      expect(built.ok).toBe(false)
      if (built.ok) return
      expect(built.refusal).toEqual(outcome.refusal)
    }
  })

  const valueFreeSentenceCases: readonly (readonly [
    string,
    string,
    CsvTypesRefusal,
    string,
    readonly string[],
  ])[] = [
    [
      'refuses a repeat with a sentence that never echoes the name or the type',
      'customer_id: BIGINT\ncustomer_id: TEXT',
      { code: 'duplicate-column', line: 2 },
      'Each column name may be declared only once.',
      ['customer_id', 'BIGINT', 'TEXT'],
    ],
    [
      'refuses the one literal name a columns map cannot own, instead of losing it',
      // `Object.entries` sees a `__proto__` own key, but a plain object's
      // assignment for that name hits the inherited setter — the engine's
      // validated map drops the column and the declaration would silently
      // vanish. Refusing here is the non-lossy outcome for a literal name.
      'id: BIGINT\n__proto__: VARCHAR',
      { code: 'unsupported-column-name', line: 2 },
      'That column name cannot be declared here.',
      ['__proto__'],
    ],
  ]

  it.each(valueFreeSentenceCases)('%s', (_label, typesText, refusal, sentence, forbidden) => {
    const built = formOptionRecord(form({ typesText }))
    expect(built.ok).toBe(false)
    if (built.ok) return
    expect(built.refusal).toEqual(refusal)
    const refused = previewOptions(form({ typesText }))
    expect(refused.ok).toBe(false)
    if (refused.ok) return
    expect(refused.reason).toBe(sentence)
    for (const needle of forbidden) expect(refused.reason).not.toContain(needle)
  })

  it('carries other Object.prototype names as literal own keys, end to end', () => {
    const typesText = 'constructor: VARCHAR\ntoString: BIGINT'
    const built = formOptionRecord(form({ typesText }))
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const columns = built.record['columns'] as Record<string, string>
    // Literal own keys, not inherited lookups: each name carries its own type.
    expect(Object.hasOwn(columns, 'constructor')).toBe(true)
    expect(Object.hasOwn(columns, 'toString')).toBe(true)
    expect(columns['constructor']).toBe('VARCHAR')
    expect(columns['toString']).toBe('BIGINT')
    const parsed = previewOptions(form({ typesText }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const wire = wireCsvOptions(parsed.options)
    // The engine request boundary is a structured clone; the names stay
    // literal keys of the map and never become the record's own prototype.
    expect(structuredClone(wire)).toEqual({
      columns: { constructor: 'VARCHAR', toString: 'BIGINT' },
    })
  })

  it('leaves an ordinary declaration’s wire record byte-identical', () => {
    const parsed = previewOptions(form({ typesText: 'id: BIGINT\nlabel: VARCHAR' }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(JSON.stringify(wireCsvOptions(parsed.options))).toBe(
      '{"columns":{"id":"BIGINT","label":"VARCHAR"}}',
    )
  })
})

describe('wireCsvOptions — the no-options request stays byte-identical', () => {
  it('returns undefined for an empty set so no options field is sent at all', () => {
    expect(wireCsvOptions({})).toBeUndefined()
  })

  it('returns a fresh plain record for a set', () => {
    const options = { delim: ';' }
    const wire = wireCsvOptions(options)
    expect(wire).toEqual({ delim: ';' })
    expect(wire).not.toBe(options)
  })
})

describe('effectiveOptionEntries / optionsFingerprint', () => {
  it('renders the effective set in the vocabulary canonical order', () => {
    const entries = effectiveOptionEntries({
      sample_size: 100,
      delim: ';',
      header: false,
      columns: { id: 'BIGINT' },
    })
    expect(entries.map((entry) => entry.key)).toEqual(['header', 'delim', 'columns', 'sample_size'])
    expect(entries.map((entry) => entry.value)).toEqual(['no', ';', 'id: BIGINT', '100'])
  })

  it('is empty when the read composed no option', () => {
    expect(effectiveOptionEntries({})).toEqual([])
  })

  it('fingerprints equal sets identically and different sets differently', () => {
    expect(optionsFingerprint({ delim: ';' })).toBe(optionsFingerprint({ delim: ';' }))
    expect(optionsFingerprint({ delim: ';' })).not.toBe(optionsFingerprint({ delim: ',' }))
    // sample_size is not part of the adoption set, so it cannot make two equal
    // adoptions look different (the sample it produced is still comparable via
    // the effective-options disclosure).
    expect(optionsFingerprint({ delim: ';', sample_size: 10 })).toBe(
      optionsFingerprint({ delim: ';', sample_size: 99 }),
    )
  })
})
