// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { EXPORT_FORMATS, exportFormatInfo } from './formats'

/**
 * Format-metadata pins (m4-5 fix round). The advertised metadata must be
 * honest about the bytes the engine actually writes and the journeys the app
 * can actually deliver: the arrow export is an Arrow IPC *stream* (the
 * engine's worker assembles it with apache-arrow's `tableToIPC` default,
 * `RecordBatchStreamWriter` — no `ARROW1` file magic), and it is the one
 * format the open flow cannot read back.
 *
 * The per-format advertisement (MIME, description, stable order, extension)
 * is pinned as literal rows so each format names itself on a failure.
 */
const FORMAT_ROWS: readonly {
  readonly format: 'parquet' | 'csv' | 'jsonl' | 'json' | 'arrow'
  readonly mime: string
  readonly descriptionContains: readonly string[]
}[] = [
  {
    format: 'parquet',
    mime: 'application/vnd.apache.parquet',
    descriptionContains: ['Columnar binary'],
  },
  {
    format: 'csv',
    mime: 'text/csv',
    descriptionContains: ['apostrophe'],
  },
  {
    format: 'jsonl',
    mime: 'application/x-ndjson',
    descriptionContains: ['One JSON object per line'],
  },
  {
    format: 'json',
    mime: 'application/json',
    descriptionContains: ['single JSON array'],
  },
  {
    format: 'arrow',
    mime: 'application/vnd.apache.arrow.stream',
    descriptionContains: ['stream', 'other tools', 'cannot re-open'],
  },
]

describe('export format metadata — honest advertisement', () => {
  it.each(FORMAT_ROWS)(
    'advertises $format with its honest MIME type and description',
    ({ format, mime, descriptionContains }) => {
      const info = exportFormatInfo(format)
      expect(info.mimeType).toBe(mime)
      for (const expected of descriptionContains) expect(info.description).toContain(expected)
    },
  )

  it('covers every engine format, in stable display order, with matching extensions', () => {
    expect(EXPORT_FORMATS.map((info) => [info.format, info.extension])).toEqual([
      ['parquet', 'parquet'],
      ['csv', 'csv'],
      ['jsonl', 'jsonl'],
      ['json', 'json'],
      ['arrow', 'arrow'],
    ])
  })
})
