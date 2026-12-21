// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  classifyHistoryShortcut,
  isEditableTarget,
  shouldAutoExpandHistory,
} from './history-shortcut'
import type { HistoryShortcutEvent } from './history-shortcut'

/**
 * ug-6 / UG-10 unit pins for the pure rules behind the shell's Undo/Redo
 * shortcuts and the first-append History cue. No React, no App — just the
 * classifier, the editable-target predicate and the cue transition, so a
 * mutation in any of them fails here.
 */

/** A plain (non-DOM) keydown stub — the shape a real `KeyboardEvent` satisfies. */
function keydown(init: Partial<HistoryShortcutEvent> & { key: string }): HistoryShortcutEvent {
  return {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    target: null,
    ...init,
  }
}

/**
 * A duck-typed element stub: exactly the surface `isEditableTarget` probes
 * (`tagName`, `closest`, optional `isContentEditable`). Using stubs keeps the
 * predicate's contract explicit — a nested child of a `contenteditable` host
 * is an element whose `closest('[contenteditable]')` is non-null.
 */
function elementStub(
  tagName: string,
  options: { readonly inContentEditable?: boolean; readonly isContentEditable?: boolean } = {},
): EventTarget {
  const host = options.inContentEditable === true ? { tagName: 'DIV' } : null
  return {
    tagName,
    isContentEditable: options.isContentEditable,
    closest: (selector: string) =>
      selector === '[contenteditable]' && host !== null ? host : null,
  } as unknown as EventTarget
}

describe('ug-6 — undo/redo shortcut classification', () => {
  const CLASSIFY_ROWS: readonly {
    readonly name: string
    readonly event: HistoryShortcutEvent
    readonly expected: 'undo' | 'redo' | null
  }[] = [
    {
      name: 'ctrl+z → undo',
      event: keydown({ key: 'z', ctrlKey: true }),
      expected: 'undo',
    },
    {
      name: 'meta+z → undo',
      event: keydown({ key: 'z', metaKey: true }),
      expected: 'undo',
    },
    {
      name: 'ctrl+shift+z → redo',
      event: keydown({ key: 'z', ctrlKey: true, shiftKey: true }),
      expected: 'redo',
    },
    {
      name: 'meta+shift+Z (uppercase) → redo',
      event: keydown({ key: 'Z', metaKey: true, shiftKey: true }),
      expected: 'redo',
    },
    {
      name: 'ctrl+y → redo (the non-macOS convention)',
      event: keydown({ key: 'y', ctrlKey: true }),
      expected: 'redo',
    },
    {
      name: 'meta+Y (uppercase) → redo',
      event: keydown({ key: 'Y', metaKey: true }),
      expected: 'redo',
    },
    {
      name: 'plain z → null',
      event: keydown({ key: 'z' }),
      expected: null,
    },
    {
      name: 'plain y → null',
      event: keydown({ key: 'y' }),
      expected: null,
    },
    {
      name: 'ctrl+alt+z → null',
      event: keydown({ key: 'z', ctrlKey: true, altKey: true }),
      expected: null,
    },
    {
      name: 'meta+alt+shift+z → null',
      event: keydown({ key: 'z', metaKey: true, altKey: true, shiftKey: true }),
      expected: null,
    },
    // Ctrl+Shift+Y is NOT the redo gesture (it is browser history/DevTools in
    // common browsers); only the documented combinations are claimed.
    {
      name: 'ctrl+shift+y → null',
      event: keydown({ key: 'y', ctrlKey: true, shiftKey: true }),
      expected: null,
    },
    {
      name: 'ctrl+c → null',
      event: keydown({ key: 'c', ctrlKey: true }),
      expected: null,
    },
    {
      name: 'already prevented ctrl+z → null',
      event: keydown({ key: 'z', ctrlKey: true, defaultPrevented: true }),
      expected: null,
    },
  ]

  it.each(CLASSIFY_ROWS)('$name', ({ event, expected }) => {
    expect(classifyHistoryShortcut(event)).toBe(expected)
  })
})

describe('ug-6 — editable and non-editable targets', () => {
  type TargetRow =
    | {
        readonly kind: 'classify'
        readonly name: string
        readonly event: HistoryShortcutEvent
        readonly expected: 'undo' | 'redo' | null
      }
    | {
        readonly kind: 'editable'
        readonly name: string
        readonly target: EventTarget | null | undefined
        readonly expected: boolean
      }

  const TARGET_ROWS: readonly TargetRow[] = [
    {
      kind: 'classify',
      name: 'INPUT target returns null (native text undo wins)',
      event: keydown({ key: 'z', ctrlKey: true, target: elementStub('INPUT') }),
      expected: null,
    },
    {
      kind: 'classify',
      name: 'TEXTAREA target returns null (native text undo wins)',
      event: keydown({ key: 'z', ctrlKey: true, target: elementStub('TEXTAREA') }),
      expected: null,
    },
    {
      kind: 'classify',
      name: 'SELECT target returns null (native text undo wins)',
      event: keydown({ key: 'z', metaKey: true, target: elementStub('SELECT') }),
      expected: null,
    },
    // A contenteditable host…
    {
      kind: 'classify',
      name: 'DIV contenteditable host returns null',
      event: keydown({
        key: 'z',
        ctrlKey: true,
        target: elementStub('DIV', { isContentEditable: true }),
      }),
      expected: null,
    },
    // …and a nested child of one (no own contenteditable attribute).
    {
      kind: 'classify',
      name: 'SPAN inside contenteditable host returns null',
      event: keydown({
        key: 'z',
        ctrlKey: true,
        shiftKey: true,
        target: elementStub('SPAN', { inContentEditable: true }),
      }),
      expected: null,
    },
    {
      kind: 'classify',
      name: 'TD cell target classifies as undo',
      event: keydown({ key: 'z', ctrlKey: true, target: elementStub('TD') }),
      expected: 'undo',
    },
    {
      kind: 'classify',
      name: 'null target classifies as undo',
      event: keydown({ key: 'z', ctrlKey: true, target: null }),
      expected: 'undo',
    },
    // `window`/`document`/text nodes carry no `closest`, so they are not
    // editable targets (and must not throw).
    {
      kind: 'editable',
      name: 'empty object target is not editable',
      target: {} as unknown as EventTarget,
      expected: false,
    },
    {
      kind: 'editable',
      name: 'closest-only stub with tagName TD is not editable',
      target: { closest: () => null, tagName: 'TD' } as unknown as EventTarget,
      expected: false,
    },
    {
      kind: 'editable',
      name: 'input tag is editable',
      target: elementStub('input'),
      expected: true,
    },
    {
      kind: 'editable',
      name: 'TEXTAREA tag is editable',
      target: elementStub('TEXTAREA'),
      expected: true,
    },
    {
      kind: 'editable',
      name: 'Select tag is editable',
      target: elementStub('Select'),
      expected: true,
    },
    {
      kind: 'editable',
      name: 'DIV contenteditable host is editable',
      target: elementStub('DIV', { isContentEditable: true }),
      expected: true,
    },
    {
      kind: 'editable',
      name: 'SPAN inside contenteditable host is editable',
      target: elementStub('SPAN', { inContentEditable: true }),
      expected: true,
    },
    {
      kind: 'editable',
      name: 'TD cell is not editable',
      target: elementStub('TD'),
      expected: false,
    },
    {
      kind: 'editable',
      name: 'null target is not editable',
      target: null,
      expected: false,
    },
    {
      kind: 'editable',
      name: 'undefined target is not editable',
      target: undefined,
      expected: false,
    },
  ]

  it.each(TARGET_ROWS)('$name', (row) => {
    if (row.kind === 'classify') {
      expect(classifyHistoryShortcut(row.event)).toBe(row.expected)
    } else {
      expect(isEditableTarget(row.target)).toBe(row.expected)
    }
  })
})

describe('ug-6 — first-append History cue transition', () => {
  const CUE_ROWS: readonly {
    readonly previousEntries: number
    readonly nextEntries: number
    readonly alreadyCued: boolean
    readonly expected: boolean
  }[] = [
    { previousEntries: 0, nextEntries: 1, alreadyCued: false, expected: true },
    { previousEntries: 0, nextEntries: 4, alreadyCued: false, expected: true },
    // Later appends (previous > 0) never re-fire.
    { previousEntries: 1, nextEntries: 2, alreadyCued: false, expected: false },
    // Undo/redo leave the length alone; a dataset open/reset moves it to 0.
    { previousEntries: 3, nextEntries: 3, alreadyCued: false, expected: false },
    { previousEntries: 3, nextEntries: 0, alreadyCued: false, expected: false },
    { previousEntries: 0, nextEntries: 0, alreadyCued: false, expected: false },
    { previousEntries: 0, nextEntries: 1, alreadyCued: true, expected: false },
    { previousEntries: 0, nextEntries: 5, alreadyCued: true, expected: false },
  ]

  it.each(CUE_ROWS)(
    'cue from $previousEntries → $nextEntries entries (alreadyCued $alreadyCued) is $expected',
    ({ previousEntries, nextEntries, alreadyCued, expected }) => {
      expect(shouldAutoExpandHistory({ previousEntries, nextEntries, alreadyCued })).toBe(expected)
    },
  )
})
