// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { EngineCsvSniff } from '@assay/engine-duckdb'
import {
  CSV_HEADER_HEAD_BYTES,
  decodeSniffedDialectChar,
  decodeSniffedNewLine,
  deriveHeaderRenames,
  readHeaderRenames,
  renamedHeaderNames,
  scanHeaderRecord,
  sniffedDialect,
  trimHeaderName,
} from './header-renames'
import type { CsvHeaderDialect, CsvHeaderRenames, CsvHeaderScan } from './header-renames'

/**
 * D3-1 — the single-record header scan and the rename rule, pinned against
 * evidence taken from the installed DuckDB v1.5.5 (`/tmp/duckdb`).
 *
 * Two classes of pin here:
 *
 * 1. **The rule table.** Every row of the module note's evidence table is a
 *    literal assertion: raw header fields in, the engine's own names out. If
 *    someone "simplifies" the zero-based empty name, the case-insensitive
 *    counter or the recursive re-suffix, a row of this table goes red.
 * 2. **Every limit.** Each bail-out is asserted with the reason AND with the
 *    absence of a list, because the row's contract is that a doubtful read
 *    shows nothing rather than something plausible.
 */

const COMMA: CsvHeaderDialect = {
  delimiter: ',',
  quote: '"',
  escape: '',
  newLineDelimiter: '\n',
}

/** The sniff payload's shape, reduced to what the derivation reads. */
function sniff(overrides: Partial<EngineCsvSniff> = {}): EngineCsvSniff {
  return {
    delimiter: ',',
    quote: '"',
    escape: '',
    newLineDelimiter: '\n',
    comment: '',
    skipRows: 0,
    hasHeader: true,
    columns: [
      { name: 'id', type: 'BIGINT' },
      { name: 'column1', type: 'VARCHAR' },
      { name: 'id_1', type: 'BIGINT' },
    ],
    dateFormat: null,
    timestampFormat: null,
    prompt: null,
    ...overrides,
  }
}

/** The engine's names for one header line, as `sniff_csv` reported them. */
function namesFor(fields: readonly string[]): string[] {
  const renamed = renamedHeaderNames(fields)
  if (renamed === null) throw new Error('the rule must terminate for this header')
  return renamed
}

describe('trimHeaderName', () => {
  it('trims the ASCII blank the reader trims, and nothing else', () => {
    expect(trimHeaderName(' a ')).toBe('a')
    expect(trimHeaderName('\tid\t')).toBe('id')
    expect(trimHeaderName('  ')).toBe('')
    // A name may hold internal spaces, and a non-breaking space is not blank.
    expect(trimHeaderName('a b')).toBe('a b')
    expect(trimHeaderName('\u00a0id')).toBe('\u00a0id')
  })
})

describe('renamedHeaderNames — the DuckDB v1.5.5 rule, from the evidence table', () => {
  const cases: readonly (readonly [readonly string[], readonly string[]])[] = [
    // The golden fixtures first: `dup-header.csv` is the D3 pin.
    [
      ['id', '', 'id'],
      ['id', 'column1', 'id_1'],
    ],
    // An empty name takes its ZERO-based position — `,a,b` is not `column1`.
    [
      ['', 'a', 'b'],
      ['column0', 'a', 'b'],
    ],
    [
      ['a', 'b', ''],
      ['a', 'b', 'column2'],
    ],
    [
      ['', '', ''],
      ['column0', 'column1', 'column2'],
    ],
    [
      ['id', 'id', 'id'],
      ['id', 'id_1', 'id_2'],
    ],
    // The counter is shared across spellings of one base name…
    [
      ['id', 'id', 'ID', 'ID'],
      ['id', 'id_1', 'ID_2', 'ID_3'],
    ],
    [
      ['a', 'A', 'a'],
      ['a', 'A_1', 'a_2'],
    ],
    [
      ['A', 'a', 'A'],
      ['A', 'a_1', 'A_2'],
    ],
    // …and a suffixed candidate that is taken is deduplicated again.
    [
      ['a', 'a_1', 'a'],
      ['a', 'a_1', 'a_1_1'],
    ],
    [
      ['a', 'a_1', 'a', 'a'],
      ['a', 'a_1', 'a_1_1', 'a_2'],
    ],
    [
      ['x', 'x_1', 'x', 'x'],
      ['x', 'x_1', 'x_1_1', 'x_2'],
    ],
    [
      ['a', 'a_2', 'a'],
      ['a', 'a_2', 'a_1'],
    ],
    // A generated name is an ordinary occupied name.
    [
      ['column1', '', 'x'],
      ['column1', 'column1_1', 'x'],
    ],
    [
      ['id', '', 'id', 'column1'],
      ['id', 'column1', 'id_1', 'column1_1'],
    ],
    // Names are trimmed before the emptiness and duplicate tests.
    [
      [' a ', ' b '],
      ['a', 'b'],
    ],
    [
      ['a ', 'a'],
      ['a', 'a_1'],
    ],
    // The quoted-newline fixture's header: quoted delimiter, quoted newline,
    // a duplicate and an empty name in one record.
    [
      ['a,b', 'id', 'line\none', 'id', ''],
      ['a,b', 'id', 'line\none', 'id_1', 'column4'],
    ],
    // Nothing to rename.
    [
      ['id', 'note'],
      ['id', 'note'],
    ],
    [[], []],
  ]

  it.each(cases)('%j ⇒ %j', (fields, expected) => {
    expect(namesFor(fields)).toEqual(expected)
  })

  it('terminates on a pathological nested-collision header instead of hanging', () => {
    // Each suffixed candidate is itself taken, so the rule walks one level
    // deeper per name (`a_1`, `a_1_1`, `a_1_1_1`, …); the depth guard turns
    // that into "no answer" instead of an unbounded walk.
    const taken = Array.from({ length: 80 }, (_, index) => `a${'_1'.repeat(index + 1)}`)
    expect(renamedHeaderNames(['a', ...taken, 'a'])).toBeNull()
  })
})

const DECODE_CASES: readonly (readonly [string, () => unknown, unknown])[] = [
  // `hex(Quote)` = 28656D70747929 on the installed build: seven characters.
  [
    'decodes the sniffer unset marker as (empty) -> empty string',
    () => decodeSniffedDialectChar('(empty)'),
    '',
  ],
  ['keeps a real quote character', () => decodeSniffedDialectChar('"'), '"'],
  ['keeps a comma delimiter', () => decodeSniffedDialectChar(','), ','],
  // A real backslash quote is kept: only the unset MARKER is special.
  ['keeps a real backslash quote', () => decodeSniffedDialectChar('\\'), '\\'],
  // `hex(NewLineDelimiter)` = 5C6E / 5C725C6E on the installed build.
  ['decodes the escape-TEXT \\n to a real newline', () => decodeSniffedNewLine('\\n'), '\n'],
  ['decodes the escape-TEXT \\n\\n to two newlines', () => decodeSniffedNewLine('\\n\\n'), '\n\n'],
  ['decodes the escape-TEXT \\r\\n to a real CRLF', () => decodeSniffedNewLine('\\r\\n'), '\r\n'],
  ['decodes the escape-TEXT \\t to a real tab', () => decodeSniffedNewLine('\\t'), '\t'],
  ['decodes the unset marker as an empty terminator', () => decodeSniffedNewLine('(empty)'), ''],
  // Already-real characters pass through unchanged (the RTL fakes' shape).
  ['passes already-real characters through unchanged', () => decodeSniffedNewLine('\n'), '\n'],
  // An unknown escape is kept verbatim, which can only tighten the scan.
  ['keeps an unknown escape verbatim', () => decodeSniffedNewLine('\\x'), '\\x'],
  ['keeps a trailing escaping backslash verbatim', () => decodeSniffedNewLine('\\'), '\\'],
  [
    'translates the whole sniffed dialect in one place',
    () =>
      sniffedDialect({
        delimiter: ',',
        quote: '(empty)',
        escape: '(empty)',
        newLineDelimiter: '\\r\\n',
      }),
    { delimiter: ',', quote: '', escape: '', newLineDelimiter: '\r\n' },
  ],
]

describe('the sniffed dialect is option TEXT and is decoded before scanning', () => {
  it.each(DECODE_CASES)('%s', (_label, actual, expected) => {
    expect(actual()).toEqual(expected)
  })
})

const SCAN_CASES: readonly (readonly [string, string, Partial<CsvHeaderDialect>, CsvHeaderScan])[] =
  [
    // The display adapter renders the payload's escape text as the two visible
    // characters `\\n`. Feeding that text to the scan finds no record terminator
    // (the bytes hold a real LF), so the rename list would be silently lost —
    // which is exactly why the display adapter is not parser input.
    [
      'does not accept display text in place of the decoded terminator (B02 boundary)',
      'id,,id\n1,x,2\n3,y,4\n',
      { quote: '', newLineDelimiter: '\\n' },
      { kind: 'limit', limit: 'incomplete-record' },
    ],
    // The decoded value is what the scan reads.
    [
      'reads the decoded terminator where display text is not accepted',
      'id,,id\n1,x,2\n3,y,4\n',
      { quote: '' },
      { kind: 'fields', fields: ['id', '', 'id'] },
    ],
    // A CRLF file whose terminator the sniffer reports as escaped text.
    [
      'scans a CRLF file whose terminator the sniffer reports as escaped text',
      'id,name\r\n1,a\r\n',
      { quote: '(empty)', escape: '(empty)', newLineDelimiter: decodeSniffedNewLine('\\r\\n') },
      { kind: 'fields', fields: ['id', 'name'] },
    ],
    [
      'reads a plain header and stops at the record terminator',
      'id,,id\n1,x,2\n',
      {},
      { kind: 'fields', fields: ['id', '', 'id'] },
    ],
    [
      'unquotes a quoted delimiter instead of splitting on it',
      '"a,b",c\n1,2\n',
      {},
      { kind: 'fields', fields: ['a,b', 'c'] },
    ],
    [
      'keeps a quoted newline inside its field — the fixture shape',
      '"a,b",id,"line\none",id,\n1,alpha,3,4,5\n',
      {},
      { kind: 'fields', fields: ['a,b', 'id', 'line\none', 'id', ''] },
    ],
    [
      'reads doubled-quote escaping when the sniff reports escape = quote',
      '"a""b",c\n1,2\n',
      { escape: '"' },
      { kind: 'fields', fields: ['a"b', 'c'] },
    ],
    [
      'reads a distinct escape character when the sniff reports one',
      '"a\\"b",c\n1,2\n',
      { escape: '\\' },
      { kind: 'fields', fields: ['a"b', 'c'] },
    ],
    [
      'treats every character literally when the sniff reports no quote',
      'a"b,"c\n1,2\n',
      { quote: '' },
      { kind: 'fields', fields: ['a"b', '"c'] },
    ],
    [
      'honours a sniffed CRLF terminator',
      'id,name\r\n1,a\r\n',
      { newLineDelimiter: '\r\n' },
      { kind: 'fields', fields: ['id', 'name'] },
    ],
    [
      'honours a sniffed multi-character delimiter',
      'a;;b\n1;;2\n',
      { delimiter: ';;' },
      { kind: 'fields', fields: ['a', 'b'] },
    ],
    [
      'strips one leading BOM from the head',
      '\uFEFFid,name\n1,a\n',
      {},
      { kind: 'fields', fields: ['id', 'name'] },
    ],
    [
      'is bounded: a head with no record terminator is incomplete, not partial',
      'id,name',
      {},
      { kind: 'limit', limit: 'incomplete-record' },
    ],
    [
      'is bounded: an empty head is incomplete, not partial',
      '',
      {},
      { kind: 'limit', limit: 'incomplete-record' },
    ],
    [
      'refuses a quoted run left open at the end of the window',
      '"a,b,c\n1,2\n',
      {},
      { kind: 'limit', limit: 'unterminated-quote' },
    ],
    [
      'refuses an escape on the window edge, where the next character is unknown',
      '"a\\',
      { escape: '\\' },
      { kind: 'limit', limit: 'escape-at-window-edge' },
    ],
    // The first half of a doubled quote is the same unknowable edge.
    [
      'refuses the first half of a doubled quote at the window edge',
      '"a"',
      { escape: '"' },
      { kind: 'limit', limit: 'escape-at-window-edge' },
    ],
    // A quote in the middle of an unquoted field.
    [
      'refuses a quote in the middle of an unquoted field',
      'a"b,c\n1,2\n',
      {},
      { kind: 'limit', limit: 'ambiguous-shape' },
    ],
    // An escape character outside quotes.
    [
      'refuses an escape character outside quotes',
      'a\\,b\n1,2\n',
      { escape: '\\' },
      { kind: 'limit', limit: 'ambiguous-shape' },
    ],
    // No delimiter or no terminator to scan with.
    [
      'refuses an empty delimiter to scan with',
      'id,name\n',
      { delimiter: '' },
      { kind: 'limit', limit: 'ambiguous-shape' },
    ],
    [
      'refuses an empty record terminator to scan with',
      'id,name\n',
      { newLineDelimiter: '' },
      { kind: 'limit', limit: 'ambiguous-shape' },
    ],
  ]

describe('scanHeaderRecord — exactly one record, with the sniffed dialect', () => {
  it.each(SCAN_CASES)('%s', (_label, head, patch, expected) => {
    expect(scanHeaderRecord(head, { ...COMMA, ...patch })).toEqual(expected)
  })
})

const DERIVE_CASES: readonly (readonly [
  string,
  string,
  Partial<EngineCsvSniff>,
  boolean,
  CsvHeaderRenames,
])[] = [
  [
    'scans a header with the engine real payload: (empty) quote, escaped newline',
    'id,,id\n1,x,2\n3,y,4\n',
    // Exactly what the shipped browser build reports for `dup-header.csv`.
    { delimiter: ',', quote: '(empty)', escape: '(empty)', newLineDelimiter: '\\n' },
    false,
    {
      kind: 'derived',
      renames: [
        { original: '', renamed: 'column1' },
        { original: 'id', renamed: 'id_1' },
      ],
    },
  ],
  [
    'scans the quoted-newline fixture with the engine real payload',
    '"a,b",id,"line\none",id,\n1,alpha,3,4,5\n2,beta,6,7,8\n',
    {
      delimiter: ',',
      quote: '"',
      escape: '(empty)',
      newLineDelimiter: '\\n',
      columns: [
        { name: 'a,b', type: 'BIGINT' },
        { name: 'id', type: 'VARCHAR' },
        { name: 'line\none', type: 'BIGINT' },
        { name: 'id_1', type: 'BIGINT' },
        { name: 'column4', type: 'BIGINT' },
      ],
    },
    false,
    {
      kind: 'derived',
      renames: [
        { original: 'id', renamed: 'id_1' },
        { original: '', renamed: 'column4' },
      ],
    },
  ],
  [
    'derives an empty list for a header with nothing to rename',
    'id,note\n1,alpha\n',
    {
      columns: [
        { name: 'id', type: 'BIGINT' },
        { name: 'note', type: 'VARCHAR' },
      ],
    },
    false,
    { kind: 'derived', renames: [] },
  ],
  [
    'refuses a reconstruction that disagrees with the engine in a NAME',
    'id,,id\n1,x,2\n',
    // The engine said `id`, `column2`, `id_1` — one digit away from the
    // reconstruction. Nothing is shown.
    {
      columns: [
        { name: 'id', type: 'BIGINT' },
        { name: 'column2', type: 'VARCHAR' },
        { name: 'id_1', type: 'BIGINT' },
      ],
    },
    false,
    { kind: 'unavailable', limit: 'name-mismatch' },
  ],
  [
    'refuses a reconstruction that disagrees with the engine in ORDER',
    'id,,id\n1,x,2\n',
    {
      columns: [
        { name: 'id_1', type: 'BIGINT' },
        { name: 'column1', type: 'VARCHAR' },
        { name: 'id', type: 'BIGINT' },
      ],
    },
    false,
    { kind: 'unavailable', limit: 'name-mismatch' },
  ],
  [
    'refuses a field count that disagrees with the disclosed columns',
    'id,,id\n1,x,2\n',
    {
      columns: [
        { name: 'id', type: 'BIGINT' },
        { name: 'column1', type: 'VARCHAR' },
      ],
    },
    false,
    { kind: 'unavailable', limit: 'column-count' },
  ],
  [
    'has no list when there is no header row to rename',
    'id,,id\n1,x,2\n',
    {
      hasHeader: false,
      columns: [
        { name: 'column0', type: 'VARCHAR' },
        { name: 'column1', type: 'VARCHAR' },
        { name: 'column2', type: 'VARCHAR' },
      ],
    },
    false,
    { kind: 'unavailable', limit: 'no-header' },
  ],
  [
    'has no list when the reader skips rows before the header',
    'id,,id\n1,x,2\n',
    { skipRows: 1 },
    false,
    { kind: 'unavailable', limit: 'skipped-rows' },
  ],
  [
    'has no list when a declared column map replaces the reader names',
    'id,,id\n1,x,2\n',
    {},
    true,
    { kind: 'unavailable', limit: 'declared-columns' },
  ],
  [
    'carries every scanner limit straight through',
    'id,name',
    {},
    false,
    { kind: 'unavailable', limit: 'incomplete-record' },
  ],
]

describe('deriveHeaderRenames — reconstruct, then require exact equality', () => {
  it.each(DERIVE_CASES)('%s', (_label, head, overrides, declaredColumns, expected) => {
    expect(deriveHeaderRenames({ head, sniff: sniff(overrides), declaredColumns })).toEqual(
      expected,
    )
  })
})

describe('readHeaderRenames — the bounded head read', () => {
  interface HeadSource {
    getFile(): Promise<File>
    slices: [number, number][]
  }

  /** A file-like seam recording what was sliced out of it. */
  function fakeFile(text: string): HeadSource {
    const slices: [number, number][] = []
    const file = new File([text], 'picked.csv')
    return {
      slices,
      getFile: () => {
        const sliced = file.slice.bind(file)
        Object.defineProperty(file, 'slice', {
          value: (start?: number, end?: number) => {
            slices.push([start ?? 0, end ?? file.size])
            return sliced(start, end)
          },
        })
        return Promise.resolve(file)
      },
    }
  }

  const READ_CASES: readonly (readonly [
    string,
    () => HeadSource,
    Partial<EngineCsvSniff>,
    boolean,
    CsvHeaderRenames,
    readonly (readonly [number, number])[] | null,
  ])[] = [
    [
      'reads at most the documented 64 KiB bound, then derives',
      () => fakeFile('id,,id\n1,x,2\n'),
      {},
      false,
      {
        kind: 'derived',
        renames: [
          { original: '', renamed: 'column1' },
          { original: 'id', renamed: 'id_1' },
        ],
      },
      [[0, CSV_HEADER_HEAD_BYTES]],
    ],
    [
      'reads nothing at all when there is no header row',
      () => fakeFile('id,,id\n1,x,2\n'),
      { hasHeader: false },
      false,
      { kind: 'unavailable', limit: 'no-header' },
      [],
    ],
    [
      'reads nothing at all when the reader skipped rows before the header',
      () => fakeFile('   \nid,,id\n1,x,2\n'),
      { skipRows: 1 },
      false,
      { kind: 'unavailable', limit: 'skipped-rows' },
      [],
    ],
    [
      'reports an unreadable file as a limit, never as an error carrying a name',
      () => ({
        getFile: () => Promise.reject(new Error('picked.csv could not be read')),
        slices: [],
      }),
      {},
      false,
      { kind: 'unavailable', limit: 'unreadable-file' },
      null,
    ],
    [
      'reports a failed head decode as a limit too',
      () => ({
        getFile: () =>
          Promise.resolve({
            slice: () => ({
              text: () => Promise.reject(new Error('picked.csv')),
            }),
          } as unknown as File),
        slices: [],
      }),
      {},
      false,
      { kind: 'unavailable', limit: 'unreadable-file' },
      null,
    ],
  ]

  it.each(READ_CASES)(
    '%s',
    async (_label, makeSource, overrides, declaredColumns, expected, expectedSlices) => {
      const source = makeSource()
      expect(await readHeaderRenames(source, sniff(overrides), declaredColumns)).toEqual(expected)
      expect(CSV_HEADER_HEAD_BYTES).toBe(65536)
      if (expectedSlices !== null) expect(source.slices).toEqual(expectedSlices)
    },
  )
})
