// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { EngineExportFormat, EngineExportResult } from '@assay/engine-duckdb'
import {
  EXPORT_CANCELLED_MESSAGE,
  EXPORT_SAME_SOURCE_MESSAGE,
  exportErrorSummary,
  exportFailureMessage,
  exportReopenGuidance,
  exportSuccessMessage,
  exportViewSubsetNote,
  formatBytes,
  formatRowCount,
} from './messages'

describe('formatBytes — honest binary sizes', () => {
  it('renders bytes, KB with one decimal, and larger units', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(999)).toBe('999 B')
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB')
  })

  it('never fabricates a size for non-finite or negative input', () => {
    expect(formatBytes(Number.NaN)).toBe('unknown size')
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('unknown size')
    expect(formatBytes(-1)).toBe('unknown size')
  })
})

describe('formatRowCount — honest pluralization', () => {
  it('distinguishes one row from many', () => {
    expect(formatRowCount(1)).toBe('1 row')
    expect(formatRowCount(0)).toBe('0 rows')
    expect(formatRowCount(6)).toBe('6 rows')
  })
})

const SUCCESS_ROWS: readonly {
  readonly strategy: 'file-system-access' | 'download'
  readonly result: EngineExportResult
  readonly expected: string
}[] = [
  {
    strategy: 'file-system-access',
    result: { path: 'assay-exports/x.csv', format: 'csv', rowCount: 6, bytes: 1536 },
    expected: 'Exported 6 rows as CSV (1.5 KB) to a new file. The opened file is unchanged.',
  },
  {
    strategy: 'download',
    result: { path: 'assay-exports/x.jsonl', format: 'jsonl', rowCount: 1, bytes: 20 },
    expected:
      'Exported 1 row as JSON Lines (20 B) — your browser is downloading it as a new file. The opened file is unchanged.',
  },
]

const REOPEN_ROWS: readonly {
  readonly format: EngineExportFormat
  readonly includes: readonly string[]
  readonly excludes: readonly string[]
}[] = [
  {
    // The engine opens .parquet, .csv, .jsonl and .json — exactly these may
    // suggest the open flow as the way to view the copy.
    format: 'parquet',
    includes: ['Open a data file', 'choose the file you wrote'],
    excludes: [],
  },
  {
    format: 'csv',
    includes: ['Open a data file', 'choose the file you wrote'],
    excludes: [],
  },
  {
    format: 'jsonl',
    includes: ['Open a data file', 'choose the file you wrote'],
    excludes: [],
  },
  {
    format: 'json',
    includes: ['Open a data file', 'choose the file you wrote'],
    excludes: [],
  },
  {
    // The engine rejects .arrow on open ("unsupported dataset format"), so
    // the previous unconditional hint promised a journey that could not
    // happen. The arrow guidance must be honest instead.
    format: 'arrow',
    includes: [
      'interchange format for other tools',
      'Assay opens .parquet, .csv, .jsonl and .json files',
    ],
    excludes: ['Open a data file', 'view it here', 'choose the file you wrote'],
  },
]

const SUBSET_ROWS: readonly {
  readonly name: string
  readonly filtered: boolean
  readonly sorted: boolean
  readonly expected: string | null
  readonly includes: readonly string[]
  readonly excludes: readonly RegExp[]
}[] = [
  {
    name: 'plain view',
    filtered: false,
    sorted: false,
    expected: null,
    includes: [],
    excludes: [],
  },
  {
    name: 'filter-only view',
    filtered: true,
    sorted: false,
    expected: 'non-null',
    includes: ['filtered subset', 'the copy ignores the view’s filters', 'contains every row'],
    // Filter-only: no claim about sorting.
    excludes: [/sort/i],
  },
  {
    // Round-2 pin: a sort-only view used to produce the "filtered/sorted
    // subset" wording and refer to active filters that do not exist.
    name: 'sort-only view',
    filtered: false,
    sorted: true,
    expected: 'non-null',
    includes: [
      'The grid is currently sorted',
      'not applied to the copy',
      'every row in natural order',
    ],
    excludes: [/filter/i],
  },
  {
    name: 'both active view',
    filtered: true,
    sorted: true,
    expected: 'non-null',
    includes: [
      'filtered/sorted subset',
      'ignores the view’s filters and sorting',
      'contains every row',
    ],
    excludes: [],
  },
]

describe('exportSuccessMessage — copy, never rewrite (ADR 0012)', () => {
  it.each(SUCCESS_ROWS)(
    'names the engine format/rows/bytes for a $strategy write',
    ({ result, strategy, expected }) => {
      expect(exportSuccessMessage(result, strategy)).toBe(expected)
    },
  )

  it('never implies an in-place rewrite', () => {
    const messages = [
      exportSuccessMessage(
        { path: 'p', format: 'parquet', rowCount: 5, bytes: 10 },
        'file-system-access',
      ),
      exportSuccessMessage({ path: 'p', format: 'json', rowCount: 5, bytes: 10 }, 'download'),
      EXPORT_CANCELLED_MESSAGE,
      exportFailureMessage(new Error('boom')),
    ]
    for (const message of messages) {
      expect(message).not.toMatch(/overwrit|in place|in-place|update the source/i)
    }
    expect(EXPORT_CANCELLED_MESSAGE).toContain('no new file was written')
  })
})

describe('exportErrorSummary / exportFailureMessage — readable, never glue', () => {
  it('keeps only the first line of a multi-line engine error', () => {
    expect(exportErrorSummary(new Error('COPY failed\nline two\nline three'))).toBe('COPY failed')
  })

  it('degrades the opaque glue error and empty messages to a neutral summary', () => {
    expect(exportErrorSummary(new Error('_setThrew is not defined'))).toBe(
      'the engine could not write the copy',
    )
    expect(exportErrorSummary(new Error(''))).toBe('the engine could not write the copy')
    expect(exportErrorSummary('plain string failure')).toBe('plain string failure')
  })

  it('always states the source is unchanged', () => {
    expect(exportFailureMessage(new Error('disk full'))).toBe(
      'Export failed: disk full. No copy was written, and the opened file is unchanged.',
    )
  })
})

describe('exportReopenGuidance — per-format honesty (m4-5 fix round)', () => {
  it.each(REOPEN_ROWS)(
    'guidance for $format matches the journeys the engine can deliver',
    ({ format, includes, excludes }) => {
      const guidance = exportReopenGuidance(format)
      for (const expected of includes) expect(guidance).toContain(expected)
      for (const unexpected of excludes) expect(guidance).not.toContain(unexpected)
    },
  )
})

describe('EXPORT_SAME_SOURCE_MESSAGE — same-source refusal (m4-5 fix round)', () => {
  it('names the problem and the way out, states nothing was written, and never implies an in-place rewrite', () => {
    expect(EXPORT_SAME_SOURCE_MESSAGE).toContain('That is the opened file')
    expect(EXPORT_SAME_SOURCE_MESSAGE).toContain('would change the source')
    expect(EXPORT_SAME_SOURCE_MESSAGE).toContain('Choose a different name or location')
    expect(EXPORT_SAME_SOURCE_MESSAGE).toContain('Nothing was written')
    expect(EXPORT_SAME_SOURCE_MESSAGE).toContain('the opened file is unchanged')
    expect(EXPORT_SAME_SOURCE_MESSAGE).not.toMatch(/overwrit|in place|in-place/i)
  })
})

describe('exportViewSubsetNote — filters and sorting described separately (m4-5 fix round 2)', () => {
  it.each(SUBSET_ROWS)(
    'describes the $name accurately',
    ({ filtered, sorted, expected, includes, excludes }) => {
      const note = exportViewSubsetNote(filtered, sorted)
      if (expected === null) {
        expect(note).toBeNull()
        return
      }
      expect(note).not.toBeNull()
      const text = note ?? ''
      for (const expectedText of includes) expect(text).toContain(expectedText)
      for (const pattern of excludes) expect(text).not.toMatch(pattern)
    },
  )
})
