// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  MAX_BATCH_BYTES,
  MAX_BATCH_EVENTS,
  MAX_BUFFERED_BYTES,
  MAX_BUFFERED_EVENTS,
  createEventBuffer,
  splitIntoBatches,
  validateEvent,
} from './index.js'
import type { BatchOptions, EventBufferOptions, TelemetryEvent } from './index.js'
import { validEventFor } from './test-support.js'

function event(name: Parameters<typeof validEventFor>[0]): TelemetryEvent {
  const result = validateEvent(validEventFor(name))
  if (!result.ok) throw new Error(`fixture invalid: ${name}`)
  return result.value
}

interface EvictionCase {
  readonly name: string
  readonly options: EventBufferOptions
  readonly expectedPatches: readonly number[]
  readonly expectedBytes: number | null
}

const EVICTION_CASES: readonly EvictionCase[] = [
  { name: 'event cap', options: { maxEvents: 3 }, expectedPatches: [2, 3, 4], expectedBytes: null },
  {
    name: 'byte cap',
    options: { maxBytes: 25, byteLength: () => 10 },
    expectedPatches: [3, 4],
    expectedBytes: 20,
  },
]

describe('event buffer — §5.2 caps (oldest dropped first)', () => {
  it('retains everything under the caps', () => {
    const buffer = createEventBuffer()
    for (let index = 0; index < 5; index++) {
      expect(buffer.add(event('app_boot'))).toBe(true)
    }
    expect(buffer.size).toBe(5)
    expect(buffer.byteSize).toBeGreaterThan(0)
  })

  it.each(EVICTION_CASES)(
    'drops the OLDEST event once the $name is exceeded',
    ({ options, expectedPatches, expectedBytes }) => {
      const buffer = createEventBuffer(options)
      const events = [1, 2, 3, 4].map((seq) => {
        const built = event('app_boot')
        return { ...built, app_version_patch: seq } as TelemetryEvent
      })
      for (const built of events) buffer.add(built)
      expect(buffer.size).toBe(expectedPatches.length)
      if (expectedBytes !== null) expect(buffer.byteSize).toBe(expectedBytes)
      expect(buffer.drain().map((item) => item.app_version_patch)).toEqual([...expectedPatches])
    },
  )

  it('refuses a single event above the byte cap', () => {
    const buffer = createEventBuffer({ byteLength: () => 1_000_000 })
    expect(buffer.add(event('app_boot'))).toBe(false)
    expect(buffer.size).toBe(0)
  })

  it('clear() empties the buffer synchronously (mid-session opt-out, §6.5)', () => {
    const buffer = createEventBuffer()
    buffer.add(event('app_boot'))
    buffer.add(event('query_run'))
    buffer.clear()
    expect(buffer.size).toBe(0)
    expect(buffer.byteSize).toBe(0)
    expect(buffer.drain()).toEqual([])
  })

  it('pins the design cap constants', () => {
    expect(MAX_BUFFERED_EVENTS).toBe(32)
    expect(MAX_BUFFERED_BYTES).toBe(256 * 1024)
    expect(MAX_BATCH_EVENTS).toBe(32)
    expect(MAX_BATCH_BYTES).toBe(256 * 1024)
  })
})

const appBoots = (count: number): TelemetryEvent[] =>
  Array.from({ length: count }, () => event('app_boot'))

interface BatchCase {
  readonly name: string
  readonly events: readonly TelemetryEvent[]
  readonly options: BatchOptions | undefined
  readonly expectedLengths: readonly number[]
}

const BATCH_CASES: readonly BatchCase[] = [
  {
    name: 'no batches for an empty input',
    events: [],
    options: undefined,
    expectedLengths: [],
  },
  {
    name: 'event cap boundary',
    events: appBoots(33),
    options: { maxEvents: 32, maxBytes: 1_000_000 },
    expectedLengths: [32, 1],
  },
  {
    name: 'byte cap boundary',
    events: appBoots(5),
    options: { maxEvents: 32, maxBytes: 25, byteLength: () => 10 },
    expectedLengths: [2, 2, 1],
  },
  {
    name: 'an oversized single event in its own batch',
    events: appBoots(1),
    options: { maxEvents: 32, maxBytes: 1, byteLength: () => 10 },
    expectedLengths: [1],
  },
]

describe('batch splitter — §8.3 (≤32 events / ≤256 KiB)', () => {
  it.each(BATCH_CASES)('splits batches: $name', ({ events, options, expectedLengths }) => {
    const batches = splitIntoBatches(events, options)
    expect(batches.map((batch) => batch.length)).toEqual([...expectedLengths])
  })

  it('preserves insertion order across batches', () => {
    const events = [1, 2, 3, 4, 5].map(
      (seq) => ({ ...event('app_boot'), app_version_patch: seq }) as TelemetryEvent,
    )
    const batches = splitIntoBatches(events, { maxEvents: 2, maxBytes: 1_000_000 })
    expect(batches.flat().map((item) => item.app_version_patch)).toEqual([1, 2, 3, 4, 5])
  })
})
