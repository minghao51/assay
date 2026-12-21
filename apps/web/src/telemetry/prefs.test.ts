// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  readDisclosureShown,
  readInstallToken,
  readPreference,
  writeDisclosureShown,
  writeInstallToken,
  writePreference,
} from './prefs'
import type { StorageLike } from './prefs'

function mapStorage(initial: Record<string, string> = {}): StorageLike {
  const map = { ...initial }
  return {
    getItem: (key) => map[key] ?? null,
    setItem: (key, value) => {
      map[key] = value
    },
  }
}

const throwing: StorageLike = {
  getItem: () => {
    throw new Error('denied')
  },
  setItem: () => {
    throw new Error('denied')
  },
}

describe('telemetry preference persistence (design §6.2)', () => {
  it('defaults to on when absent and honors an explicit off', () => {
    expect(readPreference(mapStorage())).toBe('on')
    expect(readPreference(mapStorage({ 'assay.telemetry': 'off' }))).toBe('off')
    // Anything but the exact 'off' value keeps the default-on stance.
    expect(readPreference(mapStorage({ 'assay.telemetry': 'garbage' }))).toBe('on')
  })

  // One round-trip table for all three persisted values: each row checks the
  // absent default, writes its value, and reads it back.
  const ROUND_TRIP_ROWS: readonly {
    readonly name: string
    readonly read: (storage: StorageLike) => unknown
    readonly write: (storage: StorageLike) => void
    readonly defaultValue: unknown
    readonly storedValue: unknown
  }[] = [
    {
      name: 'the preference switched off',
      read: readPreference,
      write: (storage) => writePreference(storage, 'off'),
      defaultValue: 'on',
      storedValue: 'off',
    },
    // Re-enabling must persist too: a writePreference that hard-codes 'off'
    // would pass the off row but fail this one.
    {
      name: 'the preference re-enabled to on',
      read: readPreference,
      write: (storage) => writePreference(storage, 'on'),
      defaultValue: 'on',
      storedValue: 'on',
    },
    {
      name: 'the disclosure marker',
      read: readDisclosureShown,
      write: writeDisclosureShown,
      defaultValue: false,
      storedValue: true,
    },
    {
      name: 'the install token',
      read: readInstallToken,
      write: (storage) => writeInstallToken(storage, 'a'.repeat(32)),
      defaultValue: null,
      storedValue: 'a'.repeat(32),
    },
  ]

  it.each(ROUND_TRIP_ROWS)('persists and reads $name', (row) => {
    const storage = mapStorage()
    expect(row.read(storage)).toBe(row.defaultValue)
    row.write(storage)
    expect(row.read(storage)).toBe(row.storedValue)
  })

  it('degrades safely when storage throws (R9)', () => {
    expect(readPreference(throwing)).toBe('on')
    expect(readDisclosureShown(throwing)).toBe(false)
    expect(readInstallToken(throwing)).toBeNull()
    expect(() => writePreference(throwing, 'off')).not.toThrow()
    expect(() => writeDisclosureShown(throwing)).not.toThrow()
    expect(() => writeInstallToken(throwing, 'x')).not.toThrow()
  })
})
