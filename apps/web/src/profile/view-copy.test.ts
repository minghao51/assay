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

const CURRENT = 'Current edited dataset'
const OPENED = 'Statistics describe the file as opened.'
const NEXT_CURRENT = 'Current edited dataset'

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
  it.each<[string, ProfileLabelInput, { label: string; note: string | null }]>([
    [
      'names the next run: the current dataset view is the default subject',
      { shown: null, next: 'current', stagedCount: 0 },
      { label: NEXT_CURRENT, note: null },
    ],
    [
      'names the next run: file as opened when the opened view is the subject',
      { shown: null, next: 'opened', stagedCount: 0 },
      { label: 'Statistics will describe the file as opened.', note: null },
    ],
    [
      'says staged changes WILL be included when the current view is the subject (singular)',
      { shown: null, next: 'current', stagedCount: 1 },
      { label: NEXT_CURRENT, note: '1 staged change will be included in these statistics.' },
    ],
    [
      'says staged changes WILL be included when the current view is the subject (plural)',
      { shown: null, next: 'current', stagedCount: 3 },
      { label: NEXT_CURRENT, note: '3 staged changes will be included in these statistics.' },
    ],
    [
      'says staged changes are NOT included when the file is the subject',
      { shown: null, next: 'opened', stagedCount: 2 },
      {
        label: 'Statistics will describe the file as opened.',
        note: '2 staged changes are not included in these statistics.',
      },
    ],
  ])('%s', (_label, input, expected) => {
    expect(copy(input)).toEqual(expected)
  })
})

describe('profileLabelCopy — the label follows the stamp, not live history', () => {
  it.each<[string, ProfileLabelInput, { label: string; note: string | null }]>([
    [
      'keeps describing the current view after an edit is staged post-run',
      { shown: currentStamp(0), next: 'current', stagedCount: 1 },
      { label: CURRENT, note: '1 staged change is not included in these statistics.' },
    ],
    [
      'keeps the run count after an undo (the numbers still include it)',
      { shown: currentStamp(2), next: 'current', stagedCount: 1 },
      {
        label: CURRENT,
        note: '2 staged changes were applied when these statistics were computed.',
      },
    ],
    [
      'states the run count for a current-view run that included edits',
      { shown: currentStamp(1), next: 'current', stagedCount: 1 },
      {
        label: CURRENT,
        note: '1 staged change was applied when these statistics were computed.',
      },
    ],
    [
      'renders no note for a current-view run with no staged entries on either side',
      { shown: currentStamp(0), next: 'current', stagedCount: 0 },
      { label: CURRENT, note: null },
    ],
    [
      'file-as-opened numbers say the staged entries are not in them',
      { shown: openedStamp(1), next: 'opened', stagedCount: 1 },
      { label: OPENED, note: '1 staged change is not included in these statistics.' },
    ],
  ])('%s', (_label, input, expected) => {
    expect(copy(input)).toEqual(expected)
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
