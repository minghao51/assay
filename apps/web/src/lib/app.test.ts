// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  APP_NAME,
  IDLE_CAPABILITY,
  IDLE_ENGINE_LINE,
  IDLE_ENGINE_NOTE,
  IDLE_EXAMPLE_ACTION,
  IDLE_EXAMPLE_HELPER,
  IDLE_FORMATS,
  OPEN_CANCEL_LABEL,
  OPEN_PROGRESS_LABEL,
  TAGLINE,
  openStatusCopy,
} from './app'

// R-03 (ug-2): the first-run idle screen states what the product does and
// which formats it opens. These constants are the exact copy the component
// renders; the scaffold/roadmap constants that used to live here are gone so
// no milestone or docs-oriented claim can return through this module.
// R-12 (uxv-4): the idle engine explanation is static copy. Both strings are
// pinned byte-exactly in this table.
const COPY_ROWS: readonly {
  readonly name: string
  readonly value: string
  readonly expected: string
}[] = [
  { name: 'APP_NAME', value: APP_NAME, expected: 'Assay' },
  { name: 'TAGLINE', value: TAGLINE, expected: 'The local-first data workbench' },
  {
    name: 'IDLE_CAPABILITY',
    value: IDLE_CAPABILITY,
    expected: 'Inspect, query, validate, compare, and repair local datasets.',
  },
  {
    name: 'IDLE_FORMATS',
    value: IDLE_FORMATS,
    expected: 'Opens .parquet · .csv · .jsonl · .json',
  },
  {
    name: 'IDLE_EXAMPLE_ACTION',
    value: IDLE_EXAMPLE_ACTION,
    expected: 'Try with example data',
  },
  {
    name: 'IDLE_EXAMPLE_HELPER',
    value: IDLE_EXAMPLE_HELPER,
    expected: 'Explore nested fields with a small synthetic example.',
  },
  {
    name: 'IDLE_ENGINE_LINE',
    value: IDLE_ENGINE_LINE,
    expected: 'Powered by DuckDB-WASM · local query execution',
  },
  {
    name: 'IDLE_ENGINE_NOTE',
    value: IDLE_ENGINE_NOTE,
    expected: 'Dataset contents are processed locally. Edits are staged; export writes a copy.',
  },
]

describe('app idle copy', () => {
  it.each(COPY_ROWS)('pins $name exactly', ({ value, expected }) => {
    expect(value).toBe(expected)
  })
})

// R-12 (uxv-4): the idle engine explanation is static copy and stays value-free
// and free of live-status/benchmark wording — the engine is named, its live
// state is not (ADR 0025: no filenames, counts, cell values or metrics).
describe('app idle engine explanation', () => {
  it('keeps the engine copy free of live status, benchmark, memory and version claims', () => {
    // Deliberately word-level, not substring-of-a-sentence: these are the claim
    // kinds the spec forbids, so a reworded live badge or metric still trips it.
    const forbidden = [
      'connected',
      'connecting',
      'online',
      'offline',
      'ready',
      'status',
      'benchmark',
      'latency',
      'throughput',
      'performance',
      'memory',
      'RAM',
      'faster',
      'runs in',
      'version',
      'v1.',
      'v2.',
    ]
    for (const copy of [IDLE_ENGINE_LINE, IDLE_ENGINE_NOTE]) {
      const lower = copy.toLowerCase()
      for (const claim of forbidden) {
        expect(lower).not.toContain(claim.toLowerCase())
      }
    }
  })
})

// ug-21: the opening-only affordances are named for assistive tech and the
// copy is value-free (no percentage, bytes, filename or row count; ADR 0025).
describe('app opening affordance copy', () => {
  type StatusKind = Parameters<typeof openStatusCopy>[0]
  type StatusCopyRow =
    | {
        readonly kind: 'status'
        readonly name: string
        readonly status: StatusKind
        readonly expected: string | null
      }
    | {
        readonly kind: 'label'
        readonly name: string
        readonly value: string
        readonly expected: string
      }

  const STATUS_COPY_ROWS: readonly StatusCopyRow[] = [
    { kind: 'status', name: 'openStatusCopy(idle)', status: 'idle', expected: 'No file open' },
    { kind: 'status', name: 'openStatusCopy(opening)', status: 'opening', expected: 'Opening…' },
    { kind: 'status', name: 'openStatusCopy(ready)', status: 'ready', expected: null },
    { kind: 'status', name: 'openStatusCopy(error)', status: 'error', expected: null },
    {
      kind: 'label',
      name: 'OPEN_PROGRESS_LABEL',
      value: OPEN_PROGRESS_LABEL,
      expected: 'Opening progress',
    },
    {
      kind: 'label',
      name: 'OPEN_CANCEL_LABEL',
      value: OPEN_CANCEL_LABEL,
      expected: 'Cancel opening',
    },
  ]

  it.each(STATUS_COPY_ROWS)('$name', (row) => {
    if (row.kind === 'status') {
      expect(openStatusCopy(row.status)).toBe(row.expected)
    } else {
      expect(row.value).toBe(row.expected)
    }
  })
})
