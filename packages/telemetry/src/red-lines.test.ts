// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  EVENTS,
  bucketDuration,
  createTelemetryCore,
  generateInstallToken,
  generateSessionToken,
  validateEndpoint,
  validateEvent,
  type EventName,
} from './index.js'
import { validEventFor } from './test-support.js'

interface ImportMetaWithGlob {
  glob: (
    pattern: string,
    options: { query: string; import: string; eager: true },
  ) => Record<string, string>
}

const SOURCES = (import.meta as unknown as ImportMetaWithGlob).glob('./*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** Source tokens that would prove a network/fs/timer/child-process surface. */
const FORBIDDEN_SOURCE_TOKENS = [
  'fetch(',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'navigator.',
  'localStorage',
  'sessionStorage',
  'setTimeout(',
  'setInterval(',
  'queueMicrotask(',
  'process.',
  'child_process',
  'readFile',
  'writeFile',
  'createHash',
  'createHmac',
] as const

function nonTestSources(): readonly [string, string][] {
  return Object.entries(SOURCES).filter(([path]) => !path.endsWith('.test.ts'))
}

interface UnknownFieldCase {
  readonly name: string
  readonly event: EventName
  readonly overrides: Readonly<Record<string, unknown>>
  readonly expected: 'unknown-field' | 'ok'
}

const UNKNOWN_FIELD_CASES: readonly UnknownFieldCase[] = [
  {
    name: 'D1 raw SQL/driver error text',
    event: 'dataset_open_failed',
    overrides: { driver_error: 'SELECT 1 -- secret' },
    expected: 'unknown-field',
  },
  {
    name: 'D5 contract rule text/allowed values',
    event: 'validation_run',
    overrides: { rule_text: 'not null allowed values' },
    expected: 'unknown-field',
  },
  {
    name: 'D5 valid checks_run still accepted',
    event: 'validation_run',
    overrides: { checks_run: 7 },
    expected: 'ok',
  },
  {
    name: 'D7 path-derived field',
    event: 'dataset_opened',
    overrides: { path_kind: 'nested' },
    expected: 'unknown-field',
  },
  {
    name: 'D12 raw argv blob',
    event: 'app_boot',
    overrides: { argv: ['assay', '--key', 'patient_id'] },
    expected: 'unknown-field',
  },
]

interface KeyFieldCase {
  readonly name: string
  readonly overrides: Readonly<Record<string, unknown>>
  readonly expected: 'unknown-field' | 'ok'
}

const KEY_FIELD_CASES: readonly KeyFieldCase[] = [
  {
    name: 'R4 key column names',
    overrides: { key_columns: ['patient_id'] },
    expected: 'unknown-field',
  },
  {
    name: 'D4 --key column names',
    overrides: { key: 'patient_id' },
    expected: 'unknown-field',
  },
  {
    name: 'R4 key_mode remains representable',
    overrides: { key_mode: 'inferred' },
    expected: 'ok',
  },
]

describe('§7 red lines — t-1-applicable', () => {
  it('R5: no raw user-agent/URL/hostname field is representable', () => {
    for (const field of ['user_agent', 'url', 'referrer', 'hostname', 'username', 'email']) {
      expect(validateEvent(validEventFor('app_boot', { [field]: 'raw-value' }))).toEqual({
        ok: false,
        error: 'unknown-field',
      })
    }
  })

  it('R6/R12/R13: every source module imports only relative modules (no SDK/fs/network)', () => {
    const sources = nonTestSources()
    // Guard against a vacuous scan (the glob must actually see the modules).
    expect(sources.length).toBeGreaterThanOrEqual(8)
    expect(sources.map(([path]) => path).join(',')).toContain('schema.ts')
    expect(sources.map(([path]) => path).join(',')).toContain('sampling.ts')
    const offenders: string[] = []
    for (const [path, source] of sources) {
      const specifiers = [
        ...[...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((match) => match[1] as string),
        ...[...source.matchAll(/\bimport\s+['"]([^'"]+)['"]/g)].map((match) => match[1] as string),
      ]
      for (const specifier of specifiers) {
        if (!specifier.startsWith('./')) offenders.push(`${path} imports ${specifier}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('R6/R12/R13: no non-test source contains a network/fs/timer/child-process token', () => {
    const offenders: string[] = []
    for (const [path, source] of nonTestSources()) {
      for (const token of FORBIDDEN_SOURCE_TOKENS) {
        if (source.includes(token)) offenders.push(`${path} contains ${token}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('R6/R12: the module performs zero egress even with fetch armed to throw', async () => {
    const key = 'fetch'
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: () => {
        throw new Error('network egress attempted')
      },
    })
    try {
      const core = createTelemetryCore({
        endpoint: 'https://collector.example',
        installToken: generateInstallToken(),
        sessionToken: generateSessionToken(),
      })
      await core.shouldEmit('query_run', { localSeq: 1 })
      validateEvent(validEventFor('validation_run'))
      validateEndpoint('https://collector.example')
      bucketDuration(123)
      await Promise.resolve()
    } finally {
      if (descriptor !== undefined) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })

  it('R7: a disabled core constructs or samples zero events (absorbs R6)', async () => {
    let constructions = 0
    const core = createTelemetryCore({
      endpoint: undefined,
      installToken: generateInstallToken(),
      sessionToken: generateSessionToken(),
    })
    expect(core.enabled).toBe(false)
    for (const event of EVENTS) {
      const emitted = await core.shouldEmit(event, { localSeq: constructions })
      if (emitted) constructions += 1
    }
    expect(constructions).toBe(0)
  })
})

describe('Appendix A leak drills — the t-1-applicable subset', () => {
  it.each(KEY_FIELD_CASES)('key identity privacy: $name', ({ overrides, expected }) => {
    const result = validateEvent(validEventFor('diff_run', overrides))
    if (expected === 'ok') expect(result.ok).toBe(true)
    else expect(result).toEqual({ ok: false, error: expected })
  })

  it.each(UNKNOWN_FIELD_CASES)(
    'rejects non-representable field values: $name',
    ({ event, overrides, expected }) => {
      const result = validateEvent(validEventFor(event, overrides))
      if (expected === 'ok') expect(result.ok).toBe(true)
      else expect(result).toEqual({ ok: false, error: expected })
    },
  )

  it('D2: no filename/path field exists; unknown format is an enum, not the extension', () => {
    expect(validateEvent(validEventFor('dataset_opened', { filename: 'a.parquet' }))).toEqual({
      ok: false,
      error: 'unknown-field',
    })
    expect(validateEvent(validEventFor('dataset_opened', { format_kind: '.parquet' }))).toEqual({
      ok: false,
      error: 'invalid-enum',
    })
    expect(validateEvent(validEventFor('dataset_opened', { format_kind: 'unknown' })).ok).toBe(true)
  })

  it('D3: version is three bounded integers — a version string is rejected', () => {
    expect(validateEvent(validEventFor('app_boot', { app_version: '1.2.3-beta' }))).toEqual({
      ok: false,
      error: 'unknown-field',
    })
    expect(validateEvent(validEventFor('app_boot', { app_version_patch: '3' })).ok).toBe(false)
  })
})
