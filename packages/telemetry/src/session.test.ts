// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { createSessionTracker, type SessionTrackerOptions } from './index.js'

interface CapCase {
  readonly name: string
  readonly options?: SessionTrackerOptions
  readonly cap: number
}

const CAP_CASES: readonly CapCase[] = [
  { name: 'default cap 50', cap: 50 },
  { name: 'injected cap 2', options: { datasetOpenedCap: 2 }, cap: 2 },
]

describe('session tracker — §5.1/§5.2 carry-overs', () => {
  it('increments localSeq monotonically from 1', () => {
    const tracker = createSessionTracker()
    expect([tracker.nextSeq(), tracker.nextSeq(), tracker.nextSeq()]).toEqual([1, 2, 3])
  })

  it('reports the first query of the session exactly once', () => {
    const tracker = createSessionTracker()
    expect(tracker.firstQueryOfSession()).toBe(true)
    expect(tracker.firstQueryOfSession()).toBe(false)
    expect(tracker.firstQueryOfSession()).toBe(false)
  })

  it.each(CAP_CASES)('caps dataset_opened at $name, then drops', ({ options, cap }) => {
    const tracker = createSessionTracker(options)
    for (let index = 0; index < cap; index++) {
      expect(tracker.noteDatasetOpened(), `open ${String(index)}`).toBe(true)
    }
    expect(tracker.noteDatasetOpened()).toBe(false)
    expect(tracker.noteDatasetOpened()).toBe(false)
  })
})
