// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * R-7 — the profile panel's labeling contract, pure and Node-tested.
 *
 * ADR 0012's amendment (2026-12-05) makes the current (edited) dataset view the
 * default subject of the panel's statistics. This module owns the two sentences
 * that keep the panel honest about *which* view the numbers on screen belong to:
 *
 * - **the label** names the view the **displayed numbers** describe, taken from
 *   the run's stamp (never from live history) — so staging an edit after a run
 *   can never relabel numbers that describe an earlier state. With no numbers on
 *   screen the label names what the *next* run will describe, which is what the
 *   trigger actually does.
 * - **the note** states the relationship between the staged changes and those
 *   numbers, from the stamp's own count plus the live active-entry count. The
 *   count is an active-history *entry* count (`activeOps(history).length`), not
 *   a net difference: a cast-then-revert history is legitimately > 0, which is
 *   why the copy never says "differs".
 *
 * Copy rules inherited from R-16 and kept (each pinned by replacement tests): no
 * freshness or staleness claim, no re-run affordance, never both labeling
 * contracts at once (one label + at most one note), and byte-stable singular /
 * plural grammar. All strings are plain text — nothing here is markup, and
 * nothing here carries a value, a column name, a row count or a file name
 * (ADR 0025).
 */

/** The two views the panel can describe. */
export type ProfileView = 'current' | 'opened'

/** A delivered profile's stamp: the view it describes and the run's edit count. */
export interface ProfileShownView {
  readonly view: ProfileView
  /** Active-history entries at the moment the run started. */
  readonly stagedCount: number
  /** True when a current-view run could not use the overlay and ran base. */
  readonly fellBackToOpened: boolean
}

export interface ProfileLabelInput {
  /** The stamp of the numbers on screen; `null` while there are none. */
  readonly shown: ProfileShownView | null
  /** The view the next run would describe (the panel's current selection). */
  readonly next: ProfileView
  /** The live active-history entry count at the history cursor. */
  readonly stagedCount: number
}

export interface ProfileLabelCopy {
  readonly label: string
  /** The staged-changes sentence, or `null` when there is nothing to add. */
  readonly note: string | null
}

/** The label for numbers on screen. */
const LABEL_CURRENT = 'Statistics describe the current dataset view.'
const LABEL_OPENED = 'Statistics describe the file as opened.'

/** The label before any run: what the trigger will describe. */
const NEXT_CURRENT = 'Statistics will describe the current dataset view.'
const NEXT_OPENED = 'Statistics will describe the file as opened.'

/** Fail-soft disclosure (the overlay was unavailable for a current-view run). */
export const FELL_BACK_NOTE =
  'The current dataset view could not be profiled, so these statistics describe the file as opened.'

/** "N staged change(s) is/are not included in these statistics." */
function excludedNote(count: number): string {
  const noun = count === 1 ? 'staged change is' : 'staged changes are'
  return `${String(count)} ${noun} not included in these statistics.`
}

/** "N staged change(s) will be included in these statistics." (pre-run) */
function pendingNote(count: number): string {
  const noun = count === 1 ? 'staged change will' : 'staged changes will'
  return `${String(count)} ${noun} be included in these statistics.`
}

/** "N staged change(s) was/were applied when these statistics were computed." */
function includedNote(count: number): string {
  const noun = count === 1 ? 'staged change was' : 'staged changes were'
  return `${String(count)} ${noun} applied when these statistics were computed.`
}

/**
 * The one labeling contract, derived from the stamp (I-1/I-3/I-4 of the R-7
 * consistency rule): the label follows the run, the note's count follows the
 * stage.
 */
export function profileLabelCopy(input: ProfileLabelInput): ProfileLabelCopy {
  const { shown, next, stagedCount } = input

  // The label follows the stamp when there are numbers, else the selection.
  let label = NEXT_OPENED
  if (shown === null) {
    label = next === 'current' ? NEXT_CURRENT : NEXT_OPENED
  } else {
    label = shown.view === 'current' ? LABEL_CURRENT : LABEL_OPENED
  }

  const parts: string[] = []
  if (shown?.fellBackToOpened === true) parts.push(FELL_BACK_NOTE)
  if (shown === null) {
    // Nothing on screen yet: state what the next run will do with the staged
    // changes, which is the only honest claim available.
    if (stagedCount > 0) {
      parts.push(next === 'current' ? pendingNote(stagedCount) : excludedNote(stagedCount))
    }
  } else if (shown.view === 'current') {
    if (stagedCount > shown.stagedCount) {
      // Entries staged after the run are not in the numbers on screen.
      parts.push(excludedNote(stagedCount - shown.stagedCount))
    } else if (shown.stagedCount > 0) {
      // The numbers include the run's staged entries; entries undone since the
      // run stay in them, which the past tense states honestly.
      parts.push(includedNote(shown.stagedCount))
    }
  } else if (stagedCount > 0) {
    // File-as-opened numbers: the staged entries are not in them.
    parts.push(excludedNote(stagedCount))
  }

  return { label, note: parts.length === 0 ? null : parts.join(' ') }
}
