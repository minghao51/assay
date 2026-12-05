// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { ProfileLabelInput, ProfileShownView } from './view-copy'
import { FELL_BACK_NOTE, profileLabelCopy } from './view-copy'

/**
 * R-7 labeling rules (ADR 0012 amendment 2026-12-05) — pure pins, byte-exact:
 *
 * - the **label** follows the run's stamp, never live history (a staged edit
 *   after a run cannot relabel numbers that describe an earlier state);
 * - with no numbers on screen the label names what the *next* run describes, and
 *   the note says what that run will do with the staged changes;
 * - the staged count is an active-entry count, so a net-zero (`cast`-then-
 *   `revert`) history is legitimately N > 0 and the copy never claims
 *   divergence;
 * - the fail-soft fallback is disclosed in the note, and the label names the
 *   file — base numbers never wear a current-view label.
 */

const CURRENT = 'Statistics describe the current dataset view.'
const OPENED = 'Statistics describe the file as opened.'
const NEXT_CURRENT = 'Statistics will describe the current dataset view.'

const currentStamp = (stagedCount: number): ProfileShownView => ({
  view: 'current',
  stagedCount,
  fellBackToOpened: false,
})

const openedStamp = (stagedCount: number): ProfileShownView => ({
  view: 'opened',
  stagedCount,
  fellBackToOpened: false,
})

function copy(input: ProfileLabelInput) {
  return profileLabelCopy(input)
}

describe('profileLabelCopy — pre-run states', () => {
  it('names the next run: the current dataset view is the default subject', () => {
    expect(copy({ shown: null, next: 'current', stagedCount: 0 })).toEqual({
      label: NEXT_CURRENT,
      note: null,
    })
    expect(copy({ shown: null, next: 'opened', stagedCount: 0 })).toEqual({
      label: 'Statistics will describe the file as opened.',
      note: null,
    })
  })

  it('says staged changes WILL be included when the current view is the subject', () => {
    expect(copy({ shown: null, next: 'current', stagedCount: 1 })).toEqual({
      label: NEXT_CURRENT,
      note: '1 staged change will be included in these statistics.',
    })
    expect(copy({ shown: null, next: 'current', stagedCount: 3 }).note).toBe(
      '3 staged changes will be included in these statistics.',
    )
  })

  it('says staged changes are NOT included when the file is the subject', () => {
    expect(copy({ shown: null, next: 'opened', stagedCount: 2 }).note).toBe(
      '2 staged changes are not included in these statistics.',
    )
  })
})

describe('profileLabelCopy — the label follows the stamp, not live history', () => {
  it('keeps describing the current view after an edit is staged post-run', () => {
    // The run had zero staged entries; one is staged afterwards. The label must
    // still name the view the NUMBERS describe, and the note must disclose the
    // entry that is not in them.
    expect(copy({ shown: currentStamp(0), next: 'current', stagedCount: 1 })).toEqual({
      label: CURRENT,
      note: '1 staged change is not included in these statistics.',
    })
  })

  it('keeps the run count after an undo (the numbers still include it)', () => {
    expect(copy({ shown: currentStamp(2), next: 'current', stagedCount: 1 })).toEqual({
      label: CURRENT,
      note: '2 staged changes were applied when these statistics were computed.',
    })
  })

  it('states the run count for a current-view run that included edits', () => {
    expect(copy({ shown: currentStamp(1), next: 'current', stagedCount: 1 })).toEqual({
      label: CURRENT,
      note: '1 staged change was applied when these statistics were computed.',
    })
    expect(copy({ shown: currentStamp(0), next: 'current', stagedCount: 0 })).toEqual({
      label: CURRENT,
      note: null,
    })
  })

  it('file-as-opened numbers say the staged entries are not in them', () => {
    expect(copy({ shown: openedStamp(1), next: 'opened', stagedCount: 1 })).toEqual({
      label: OPENED,
      note: '1 staged change is not included in these statistics.',
    })
  })
})

describe('profileLabelCopy — fail soft is disclosed', () => {
  it('names the file as opened and says the current view could not be profiled', () => {
    const fellBack: ProfileShownView = {
      view: 'opened',
      stagedCount: 2,
      fellBackToOpened: true,
    }
    expect(copy({ shown: fellBack, next: 'current', stagedCount: 2 })).toEqual({
      label: OPENED,
      note: `${FELL_BACK_NOTE} 2 staged changes are not included in these statistics.`,
    })
  })
})

describe('profileLabelCopy — no forbidden vocabulary', () => {
  it('never claims staleness, divergence or a refresh affordance', () => {
    const showns: Array<ProfileShownView | null> = [
      null,
      currentStamp(0),
      currentStamp(3),
      openedStamp(3),
      { view: 'opened', stagedCount: 3, fellBackToOpened: true },
    ]
    for (const shown of showns) {
      for (const next of ['current', 'opened'] as const) {
        for (const stagedCount of [0, 1, 3]) {
          const { label, note } = copy({ shown, next, stagedCount })
          const text = `${label} ${note ?? ''}`
          expect(text).not.toMatch(/stale|differ|diverg|re-?run|recompute|not reflected/i)
        }
      }
    }
  })
})
