// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  createViewSql,
  detectFileFormat,
  fileScanSql,
  quotedIdentifier,
  sqlStringLiteral,
} from './format-view'

describe('detectFileFormat (extension → DuckDB reader selection)', () => {
  it.each([
    { fileName: 'a.parquet', expected: 'parquet' },
    { fileName: 'B.PARQUET', expected: 'parquet' },
    { fileName: 'a.csv', expected: 'csv' },
    { fileName: 'a.jsonl', expected: 'jsonl' },
    { fileName: 'a.json', expected: 'json' },
    { fileName: 'multi.part.name.CSV', expected: 'csv' },
    { fileName: 'a.arrow', expected: null }, // deferred, not silently wrong
    { fileName: 'a.feather', expected: null },
    { fileName: 'a.parquet.gz', expected: null }, // compressed: later, explicit feature
    { fileName: 'blob.bin', expected: null },
    { fileName: 'noextension', expected: null },
    { fileName: '.gitignore', expected: null },
    { fileName: 'trailing.', expected: null },
    { fileName: '', expected: null },
  ])('maps $fileName to $expected', ({ fileName, expected }) => {
    expect(detectFileFormat(fileName)).toBe(expected)
  })
})

describe('SQL string building (engine-generated names only, but safe for any input)', () => {
  it('escapes identifiers and string literals', () => {
    expect(quotedIdentifier('plain')).toBe('"plain"')
    expect(quotedIdentifier('has "quote"')).toBe('"has ""quote"""')
    expect(sqlStringLiteral('plain')).toBe("'plain'")
    expect(sqlStringLiteral("it's")).toBe("'it''s'")
  })

  it.each([
    {
      name: 'selects read_parquet for parquet',
      fileName: 't1',
      format: 'parquet',
      expected: "read_parquet('t1')",
    },
    {
      name: 'selects read_csv for csv',
      fileName: 't2',
      format: 'csv',
      expected: "read_csv('t2')",
    },
    {
      name: 'selects read_json_auto with the newline_delimited dialect for jsonl',
      fileName: 't3',
      format: 'jsonl',
      expected: "read_json_auto('t3', format = 'newline_delimited')",
    },
    {
      name: 'selects read_json_auto for json',
      fileName: 't4',
      format: 'json',
      expected: "read_json_auto('t4')",
    },
  ] as const)('$name', ({ fileName, format, expected }) => {
    expect(fileScanSql(fileName, format)).toBe(expected)
  })

  it('builds a view bound to the generated names', () => {
    expect(createViewSql('assay_t1', 't1', 'parquet')).toBe(
      'CREATE VIEW "assay_t1" AS SELECT * FROM read_parquet(\'t1\')',
    )
    expect(createViewSql('assay_t2', 't2', 'jsonl')).toBe(
      "CREATE VIEW \"assay_t2\" AS SELECT * FROM read_json_auto('t2', format = 'newline_delimited')",
    )
  })
})
