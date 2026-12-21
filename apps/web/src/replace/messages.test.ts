// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import * as messages from './messages'

/**
 * WF-06 copy pin (v5 §8, C1–C16). Every string is asserted against an
 * INDEPENDENT literal here — never against another implementation constant —
 * so a reworded or partially reworded string fails instead of passing on a
 * substring (the `export/messages.test` precedent). Each constant is its own
 * named row, so a failure names the copy slot.
 *
 * Truth constraints checked structurally per exported constant: no count
 * interpolation, no "saved" promise, no duration promise, no filename/path
 * vocabulary (including standalone filenames like `orders.csv`).
 */

const APPROVED = {
  C1: 'Replace this session?',
  C2: 'This session has staged changes that are not saved. Opening another dataset replaces the session, its staged edits, its undo history, and any validation or comparison results.',
  C3: 'Session changes are not saved automatically. Export a copy to keep them.',
  C4: 'If you cancel the file chooser, or the file cannot be opened, this session stays as it is.',
  C5: 'Stay',
  C6: 'Export a copy…',
  C7: 'Choose a replacement file…',
  C8: 'Nothing was opened. This session is unchanged.',
  C9: 'Opening the new file… The current session stays open until it is ready.',
  C11: 'Choose a different file…',
  C12: 'Finish the current opening first.',
  C13: 'Finish or cancel the cell you are editing first.',
  C15: 'This session is still finishing a change. Replacement stays unavailable until it finishes.',
  C16: 'A column type check is still running. Replacement stays unavailable until it finishes.',
} as const

const PINNED_ROWS: readonly {
  readonly name: string
  readonly actual: string
  readonly expected: string
}[] = [
  { name: 'REPLACE_GUARD_TITLE (C1)', actual: messages.REPLACE_GUARD_TITLE, expected: APPROVED.C1 },
  {
    name: 'REPLACE_GUARD_BODY_STAGED (C2)',
    actual: messages.REPLACE_GUARD_BODY_STAGED,
    expected: APPROVED.C2,
  },
  {
    name: 'REPLACE_GUARD_BODY_EXPORT (C3)',
    actual: messages.REPLACE_GUARD_BODY_EXPORT,
    expected: APPROVED.C3,
  },
  {
    name: 'REPLACE_GUARD_BODY_STAYS (C4)',
    actual: messages.REPLACE_GUARD_BODY_STAYS,
    expected: APPROVED.C4,
  },
  { name: 'REPLACE_STAY_LABEL (C5)', actual: messages.REPLACE_STAY_LABEL, expected: APPROVED.C5 },
  {
    name: 'REPLACE_EXPORT_LABEL (C6)',
    actual: messages.REPLACE_EXPORT_LABEL,
    expected: APPROVED.C6,
  },
  {
    name: 'REPLACE_CHOOSE_LABEL (C7)',
    actual: messages.REPLACE_CHOOSE_LABEL,
    expected: APPROVED.C7,
  },
  {
    name: 'REPLACE_PICKER_NOTICE (C8)',
    actual: messages.REPLACE_PICKER_NOTICE,
    expected: APPROVED.C8,
  },
  {
    name: 'REPLACE_PROGRESS_TEXT (C9)',
    actual: messages.REPLACE_PROGRESS_TEXT,
    expected: APPROVED.C9,
  },
  {
    name: 'REPLACE_RETRY_LABEL (C11)',
    actual: messages.REPLACE_RETRY_LABEL,
    expected: APPROVED.C11,
  },
  {
    name: 'REPLACE_BUSY_NOTICE (C12)',
    actual: messages.REPLACE_BUSY_NOTICE,
    expected: APPROVED.C12,
  },
  {
    name: 'REPLACE_DRAFT_NOTICE (C13)',
    actual: messages.REPLACE_DRAFT_NOTICE,
    expected: APPROVED.C13,
  },
  {
    name: 'REPLACE_SETTLING_NOTICE (C15)',
    actual: messages.REPLACE_SETTLING_NOTICE,
    expected: APPROVED.C15,
  },
  {
    name: 'REPLACE_CAST_NOTICE (C16)',
    actual: messages.REPLACE_CAST_NOTICE,
    expected: APPROVED.C16,
  },
  // C10's constant tail and C9/C14's fixed labels.
  {
    name: 'REPLACE_FAILURE_SUFFIX (C10 tail)',
    actual: messages.REPLACE_FAILURE_SUFFIX,
    expected: ' Nothing in this session changed.',
  },
  {
    name: 'REPLACE_PROGRESS_LABEL (C9 label)',
    actual: messages.REPLACE_PROGRESS_LABEL,
    expected: 'Opening progress',
  },
  {
    name: 'REPLACE_TECHNICAL_SUMMARY (C14)',
    actual: messages.REPLACE_TECHNICAL_SUMMARY,
    expected: 'Technical detail',
  },
]

const TRUTH_ROWS = Object.entries(messages).map(([name, value]) => ({
  name,
  text: String(value),
}))

describe('WF-06 copy — C1–C16 byte-exact', () => {
  it.each(PINNED_ROWS)('pins $name byte-exactly', ({ actual, expected }) => {
    expect(actual).toBe(expected)
  })
})

describe('WF-06 copy — truth constraints per exported constant', () => {
  it.each(TRUTH_ROWS)(
    '$name: no save/duration promise or filename/count vocabulary',
    ({ text }) => {
      // "not saved"/"are not saved automatically" is the only "saved" usage,
      // and it is a NEGATION; an affirmative save claim would be a new promise.
      const saved = text.match(/saved/gi) ?? []
      for (const hit of saved) {
        const at = text.toLowerCase().indexOf(hit.toLowerCase())
        expect(text.slice(Math.max(0, at - 8), at)).toMatch(/not\s*$/)
      }
      for (const forbidden of ['saved automatically in', 'we saved', 'your changes are saved']) {
        expect(text.toLowerCase()).not.toContain(forbidden)
      }
      // No duration promise (the waits are unbounded, §3.5).
      expect(text).not.toMatch(/\bin a moment\b|\bshortly\b|\bwithin \d/i)

      // No count, filename/path or dataset value anywhere in the copy. The
      // standalone-filename pattern catches `orders.csv` (no "name/file" word
      // after the extension) as well as the older extension+word shape.
      expect(text).not.toMatch(/\b\d+\s+(changes?|rows?|columns?)\b/i)
      expect(text).not.toMatch(/\.(parquet|csv|jsonl|json)\b.*(?:name|file)/i)
      expect(text).not.toMatch(/[A-Za-z0-9_-]+\.(parquet|csv|jsonl|json)\b/i)
      expect(text).not.toMatch(/\/(tmp|home|Users|var)\//)
    },
  )
})
