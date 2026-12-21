// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, test } from 'vitest'
import { detectFormatFromFileName } from './detect-format'

describe('detectFormatFromFileName', () => {
  test.each([
    // Every supported extension maps to its canonical format.
    { name: 'data.parquet', expected: 'parquet' },
    { name: 'events.jsonl', expected: 'jsonl' },
    { name: 'config.json', expected: 'json' },
    { name: 'customers.csv', expected: 'csv' },
    { name: 'metrics.arrow', expected: 'arrow' },
    { name: 'table.feather', expected: 'feather' },
    // Case-insensitive, only the last extension.
    { name: 'DATA.PARQUET', expected: 'parquet' },
    { name: 'My-Table.CsV', expected: 'csv' },
    { name: '2026.01.events.jsonl', expected: 'jsonl' },
    { name: 'archive.bak.csv', expected: 'csv' },
    // Unknown for missing, empty, or unrecognized extensions.
    { name: 'README', expected: 'unknown' },
    { name: '.gitignore', expected: 'unknown' },
    { name: '.csv', expected: 'unknown' },
    { name: 'data.', expected: 'unknown' },
    { name: 'blob.bin', expected: 'unknown' },
    { name: 'data.parquet.gz', expected: 'unknown' },
  ] as const)('detects format for $name', ({ name, expected }) => {
    expect(detectFormatFromFileName(name)).toBe(expected)
  })
})
