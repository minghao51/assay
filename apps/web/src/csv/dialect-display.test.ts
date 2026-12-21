// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { EngineCsvEffectiveOptions } from '@assay/engine-duckdb'
import {
  displayEffectiveDialectOption,
  displaySniffDialect,
  displaySniffText,
} from './dialect-display'
import type { CsvDialectDisplay, CsvDialectField } from './dialect-display'

/**
 * B02 — the CSV dialect **display adapter** (ENG-3).
 *
 * Two classes of pin:
 *
 * 1. **The three display states**, in table form. `None` is reserved for a
 *    genuinely disabled setting (comments with no prefix, or an explicit
 *    empty-string option); a field the reader simply did not infer says
 *    `Not inferred`; a real value renders escaped. The old helper rendered the
 *    sniffer's literal sentinel `(empty)` on screen and said `None` for an
 *    unset field — both wrong.
 * 2. **The real payload.** One DuckDB CLI premise table (skipped when the
 *    pinned binary is absent, the `csv-options.test.ts` D15 pattern) proves
 *    what `sniff_csv` actually reports for quoting disabled, comments
 *    disabled, LF/CRLF and quoted newlines — `(empty)` is literal TEXT (`hex`
 *    = `28656D70747929`), `NewLineDelimiter` is ESCAPE TEXT — with the adapter
 *    rendering those payloads pinned by the display-state tables above. The
 *    browser build is exercised by the e2e leg.
 *
 * The last block is a module-boundary pin: this adapter is display only and
 * must never become the parser's input.
 */

const DUCKDB_CLI = process.env['DUCKDB'] ?? '/tmp/duckdb'
const hasDuckDbCli = existsSync(DUCKDB_CLI)

/** The sniff columns this row's contract is about, read for one file. */
interface SniffRow {
  Delimiter: string
  Quote: string
  Escape: string
  NewLineDelimiter: string
  Comment: string
  DateFormat: string | null
  TimestampFormat: string | null
  DelimiterHex: string
  QuoteHex: string
  EscapeHex: string
  NewLineDelimiterHex: string
  CommentHex: string
}

const SENTINEL_HEX = '28656D70747929' // the seven characters `(empty)`

const VALUE_CASES: readonly (readonly [string, CsvDialectField, string, string])[] = [
  ['renders a real delimiter unchanged', 'delimiter', ';', ';'],
  ['renders a real quote unchanged', 'quote', '"', '"'],
  ['renders a real comment prefix unchanged', 'comment', '#', '#'],
  // The payload, not the bytes: two characters `\` `n` for an LF file.
  ['renders the escape text \\n legibly, unchanged', 'newLineDelimiter', '\\n', '\\n'],
  ['renders the escape text \\r\\n legibly, unchanged', 'newLineDelimiter', '\\r\\n', '\\r\\n'],
  // Control characters are escaped so a value cannot reflow the disclosure.
  ['escapes a tab delimiter as \\t', 'delimiter', '\t', '\\t'],
  ['escapes a newline terminator as \\n', 'newLineDelimiter', '\n', '\\n'],
  ['escapes a CRLF delimiter as \\r\\n', 'delimiter', '\r\n', '\\r\\n'],
  ['escapes a NUL quote as \\0', 'quote', '\u0000', '\\0'],
  ['escapes a real newline inside a multi-character comment prefix', 'comment', '//\n', '//\\n'],
]

describe('displaySniffDialect — a value renders as the value, escaped for display', () => {
  it.each(VALUE_CASES)('%s', (_label, field, raw, expectedText) => {
    expect(displaySniffDialect(field, raw)).toEqual({ state: 'value', text: expectedText })
  })
})

const STATE_CASES: readonly (readonly [
  string,
  CsvDialectField,
  string,
  EngineCsvEffectiveOptions,
  CsvDialectDisplay,
])[] = [
  // `sniff_csv` reports no quote character for an unquoted file; the reader's
  // default quote still applies, so "None" would be a false claim.
  [
    'says Not inferred for an unset quote, never None',
    'quote',
    '(empty)',
    {},
    { state: 'not-inferred', text: 'Not inferred' },
  ],
  [
    'says Not inferred for an unset escape, never None',
    'escape',
    '(empty)',
    {},
    { state: 'not-inferred', text: 'Not inferred' },
  ],
  // The sentinel is never rendered literally for any field, and each exact
  // state is pinned rather than only "not the sentinel text".
  [
    'does not render the sentinel literally: delimiter is Not inferred',
    'delimiter',
    '(empty)',
    {},
    { state: 'not-inferred', text: 'Not inferred' },
  ],
  [
    'does not render the sentinel literally: newline is Not inferred',
    'newLineDelimiter',
    '(empty)',
    {},
    { state: 'not-inferred', text: 'Not inferred' },
  ],
  // The sniffer never infers a comment prefix; the default read has none.
  [
    'says None for a comment with no prefix: comments are genuinely off',
    'comment',
    '(empty)',
    {},
    { state: 'disabled', text: 'None' },
  ],
  // An explicit empty-string option means the setting was turned off.
  [
    'says None for an explicit empty quote option',
    'quote',
    '(empty)',
    { quote: '' },
    { state: 'disabled', text: 'None' },
  ],
  [
    'says None for an explicit empty escape option',
    'escape',
    '(empty)',
    { escape: '' },
    { state: 'disabled', text: 'None' },
  ],
  [
    'says None for an explicit empty comment option',
    'comment',
    '(empty)',
    { comment: '' },
    { state: 'disabled', text: 'None' },
  ],
  // A user may literally configure the comment prefix `(empty)`; the option
  // set disambiguates the wire text, so it is not decoded as "unset".
  [
    'treats an explicit literal (empty) option as a VALUE, not the sentinel',
    'comment',
    '(empty)',
    { comment: '(empty)' },
    { state: 'value', text: '(empty)' },
  ],
  // The engine never sends `''`; an older/faked payload must not claim a
  // disabled setting either.
  [
    'treats an empty raw string as no evidence at all, not as None',
    'quote',
    '',
    {},
    { state: 'not-inferred', text: 'Not inferred' },
  ],
]

describe('displaySniffDialect — the sentinel is never rendered literally', () => {
  it.each(STATE_CASES)('%s', (_label, field, raw, options, expected) => {
    expect(displaySniffDialect(field, raw, options)).toEqual(expected)
  })
})

const SNIFF_TEXT_CASES: readonly (readonly [string, string | null, CsvDialectDisplay])[] = [
  ['says Not inferred for a null format', null, { state: 'not-inferred', text: 'Not inferred' }],
  ['says Not inferred for a blank format', '', { state: 'not-inferred', text: 'Not inferred' }],
  ['renders a real format unchanged', '%Y-%m-%d', { state: 'value', text: '%Y-%m-%d' }],
]

describe('displaySniffText — an inferred format is not a disabled setting', () => {
  it.each(SNIFF_TEXT_CASES)('%s', (_label, value, expected) => {
    expect(displaySniffText(value)).toEqual(expected)
  })
})

describe('displayEffectiveDialectOption — an empty effective value is a disabled setting', () => {
  it('renders None for the empty string and the value otherwise', () => {
    expect(displayEffectiveDialectOption('')).toBe('None')
    expect(displayEffectiveDialectOption('"')).toBe('"')
    expect(displayEffectiveDialectOption('\t')).toBe('\\t')
  })
})

type SniffPremise = Readonly<Partial<Record<keyof SniffRow, string>>>

interface CliPremiseCase {
  /** The row's own name: the premise it pins. */
  readonly name: string
  readonly fixture: string
  readonly bytes: string
  readonly optionsSql: string
  readonly expect: SniffPremise
}

const CLI_PREMISE_CASES: readonly CliPremiseCase[] = [
  {
    name: 'reports (empty) as literal text and the terminator as escape text (unquoted LF)',
    fixture: 'plain.csv',
    bytes: 'a,b\n1,2\n',
    optionsSql: '',
    expect: {
      Delimiter: ',',
      Quote: '(empty)',
      Escape: '(empty)',
      Comment: '(empty)',
      NewLineDelimiter: '\\n',
      // Not a NULL and not an empty string: the seven ASCII characters.
      QuoteHex: SENTINEL_HEX,
      EscapeHex: SENTINEL_HEX,
      CommentHex: SENTINEL_HEX,
      NewLineDelimiterHex: '5C6E',
    },
  },
  {
    name: 'reports a CRLF terminator as the escape text \\r\\n',
    fixture: 'plain-crlf.csv',
    bytes: 'a,b\r\n1,2\r\n',
    optionsSql: '',
    expect: {
      NewLineDelimiter: '\\r\\n',
      NewLineDelimiterHex: '5C725C6E',
    },
  },
  {
    name: 'reports the quote/escape characters for a quoted file',
    fixture: 'quoted.csv',
    bytes: 'a,b\n"x""y",2\n',
    optionsSql: '',
    expect: {
      Quote: '"',
      QuoteHex: '22',
      Escape: '"',
    },
  },
  {
    name: 'reports a quoted newline without changing the terminator',
    fixture: 'quoted-newline.csv',
    bytes: 'a,b\n"line1\nline2",2\n',
    optionsSql: '',
    // The record terminator is the file's own, not the quoted newline's.
    expect: {
      NewLineDelimiter: '\\n',
      Quote: '"',
    },
  },
  {
    name: 'reports the SAME (empty) quote whether quoting was disabled or merely not inferred',
    fixture: 'plain-quote.csv',
    bytes: 'a,b\n1,2\n',
    optionsSql: "quote = ''",
    // The payload cannot distinguish the two; only the effective option set
    // can, which is exactly why the adapter takes it.
    expect: {
      Quote: '(empty)',
      QuoteHex: SENTINEL_HEX,
    },
  },
  {
    name: 'reports a configured comment prefix as a real value',
    fixture: 'hash.csv',
    bytes: 'a,b\n1,2\n',
    optionsSql: "comment = '#'",
    expect: {
      Comment: '#',
    },
  },
]

describe('the real sniffer payload (DuckDB CLI premise table; D15 comparison only)', () => {
  let root = ''
  function fixture(name: string, bytes: string): string {
    if (root === '') root = mkdtempSync(join(tmpdir(), 'assay-b02-'))
    const path = join(root, name)
    writeFileSync(path, bytes)
    return path
  }

  afterAll(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true })
  })

  function sniff(path: string, optionsSql = ''): SniffRow {
    const args = optionsSql === '' ? '' : `, ${optionsSql}`
    const sql =
      'select Delimiter, Quote, Escape, NewLineDelimiter, Comment, DateFormat, TimestampFormat, ' +
      'hex(Delimiter) as DelimiterHex, hex(Quote) as QuoteHex, hex(Escape) as EscapeHex, ' +
      'hex(NewLineDelimiter) as NewLineDelimiterHex, hex(Comment) as CommentHex ' +
      `from sniff_csv('${path}'${args})`
    const out = execFileSync(DUCKDB_CLI, ['-json', '-c', sql], { encoding: 'utf8' })
    const rows = JSON.parse(out) as SniffRow[]
    const row = rows[0]
    if (row === undefined) throw new Error('sniff_csv returned no row')
    return row
  }

  it.skipIf(!hasDuckDbCli).each(CLI_PREMISE_CASES)('%s', (row) => {
    const path = fixture(row.fixture, row.bytes)
    const sniffed = sniff(path, row.optionsSql)
    for (const [field, expected] of Object.entries(row.expect)) {
      expect(sniffed[field as keyof SniffRow]).toBe(expected)
    }
  })
})

describe('module boundary — the display adapter is not parser input', () => {
  const CSV_DIR = resolve(process.cwd(), 'apps', 'web', 'src', 'csv')
  const displaySource = readFileSync(join(CSV_DIR, 'dialect-display.ts'), 'utf8')
  const scanSource = readFileSync(join(CSV_DIR, 'header-renames.ts'), 'utf8')
  /** The module specifiers a source file imports (static imports only). */
  function importsOf(source: string): string[] {
    return [...source.matchAll(/^import[^\n]*from\s+'([^']+)'/gm)].map((match) => match[1] ?? '')
  }

  it('keeps the display adapter and the header scan out of each other, sharing only the wire sentinel', () => {
    const displayImports = importsOf(displaySource)
    const scanImports = importsOf(scanSource)

    // Neither module imports the other: the adapter is never parser input and
    // the scan never depends on display copy.
    expect(displayImports).not.toContain('./header-renames')
    expect(scanImports).not.toContain('./dialect-display')

    // The wire sentinel has one source shared by both consumers.
    expect(displayImports).toContain('./sniff-wire')
    expect(scanImports).toContain('./sniff-wire')

    // Neither imports a CSV decoder/parser: the scan's own decoder is the only
    // one, and the adapter never brings a second parser into the display path.
    const decoder = /(?:papaparse|csv[-_]?parse|csv[-_]?parser|d3-dsv|neat-csv|fast-csv|decoder)/i
    expect(displayImports.filter((specifier) => decoder.test(specifier))).toEqual([])
    expect(scanImports.filter((specifier) => decoder.test(specifier))).toEqual([])
  })
})
