// SPDX-License-Identifier: AGPL-3.0-or-later

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReplaceGuard } from './ReplaceGuard'

/**
 * WF-06 guard component pin (v5 §7, C1–C7). The browser leg lives in
 * `tests/e2e/replace-guard.spec.ts` (real top-layer inertness, real Escape);
 * these pins are the fast complement and the copy gate.
 *
 * Copy is asserted against independent literals, never the imported constants.
 */

const APPROVED = {
  title: 'Replace this session?',
  staged:
    'This session has staged changes that are not saved. Opening another dataset replaces the session, its staged edits, its undo history, and any validation or comparison results.',
  exportBody: 'Session changes are not saved automatically. Export a copy to keep them.',
  stays:
    'If you cancel the file chooser, or the file cannot be opened, this session stays as it is.',
  stay: 'Stay',
  export: 'Export a copy…',
  choose: 'Choose a replacement file…',
} as const

interface Handlers {
  onStay: ReturnType<typeof vi.fn>
  onExport: ReturnType<typeof vi.fn>
  onChoose: ReturnType<typeof vi.fn>
}

const HANDLER_KEYS = ['onStay', 'onExport', 'onChoose'] as const

const HANDLER_ROWS: readonly {
  readonly name: string
  readonly testId: string
  readonly handler: (typeof HANDLER_KEYS)[number]
}[] = [
  { name: 'Stay', testId: 'replace-stay', handler: 'onStay' },
  { name: 'Export', testId: 'replace-export', handler: 'onExport' },
  { name: 'Choose', testId: 'replace-choose', handler: 'onChoose' },
]

function mount(): Handlers {
  const handlers: Handlers = {
    onStay: vi.fn(),
    onExport: vi.fn(),
    onChoose: vi.fn(),
  }
  render(
    <ReplaceGuard
      onStay={handlers.onStay as never}
      onExport={handlers.onExport as never}
      onChoose={handlers.onChoose as never}
    />,
  )
  return handlers
}

function dialog(): HTMLDialogElement {
  const element = screen.getByTestId('replace-guard')
  if (!(element instanceof HTMLDialogElement)) {
    throw new Error(`the guard must be a native <dialog>, got <${element.tagName.toLowerCase()}>`)
  }
  return element
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('WF-06 ReplaceGuard — one native modal', () => {
  it('opens through showModal() with the approved accessible name', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    mount()
    expect(showModal).toHaveBeenCalledTimes(1)
    const surface = dialog()
    expect(surface.open).toBe(true)
    expect(surface.getAttribute('aria-labelledby')).toBe('replace-guard-title')
    expect(document.getElementById('replace-guard-title')?.textContent).toBe(APPROVED.title)
    expect(screen.getByRole('dialog', { name: APPROVED.title })).toBe(surface)
  })

  it('renders C2–C7 byte-exactly, in the approved order', () => {
    mount()
    const title = document.getElementById('replace-guard-title')
    expect(title).not.toBeNull()
    const ordered = [
      title as HTMLElement,
      screen.getByTestId('replace-guard-staged'),
      screen.getByTestId('replace-guard-export'),
      screen.getByTestId('replace-guard-stays'),
      screen.getByTestId('replace-stay'),
      screen.getByTestId('replace-export'),
      screen.getByTestId('replace-choose'),
    ]
    // Independent literals, in the approved reading order.
    expect(ordered.map((node) => node.textContent)).toEqual([
      APPROVED.title,
      APPROVED.staged,
      APPROVED.exportBody,
      APPROVED.stays,
      APPROVED.stay,
      APPROVED.export,
      APPROVED.choose,
    ])
    // The title is the dialog's first element, and each copy node precedes the
    // next in DOM order (document position, not substring index).
    expect(dialog().firstElementChild).toBe(ordered[0])
    for (let index = 0; index < ordered.length - 1; index += 1) {
      const current = ordered[index]!
      const next = ordered[index + 1]!
      expect(current.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
    }
  })

  it('prints no pending-change count and no filename/count vocabulary', () => {
    mount()
    const text = dialog().textContent ?? ''
    expect(text).not.toMatch(/\b\d+\b/)
    expect(text).not.toMatch(/\.(parquet|csv|jsonl|json)\b/)
  })

  it.each(HANDLER_ROWS)('invokes $name from its own control', ({ testId, handler }) => {
    const handlers = mount()
    act(() => {
      fireEvent.click(screen.getByTestId(testId))
    })
    for (const key of HANDLER_KEYS) {
      expect(handlers[key]).toHaveBeenCalledTimes(key === handler ? 1 : 0)
    }
  })

  it('treats the native cancel (Escape) as Stay and never closes itself', () => {
    const handlers = mount()
    const surface = dialog()
    const event = new Event('cancel', { cancelable: true })
    act(() => {
      surface.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
    expect(handlers.onStay).toHaveBeenCalledTimes(1)
    // The parent owns the open state: the dialog is still open after Escape.
    expect(surface.open).toBe(true)
  })

  it('starts focus on the title and contains Tab navigation', () => {
    mount()
    expect(document.activeElement).toBe(document.getElementById('replace-guard-title'))

    const stops = [
      screen.getByTestId('replace-stay'),
      screen.getByTestId('replace-export'),
      screen.getByTestId('replace-choose'),
    ]
    // Tab past the last stop wraps to the first (the app's existing pattern).
    ;(stops[2] as HTMLElement).focus()
    const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true, bubbles: true })
    act(() => {
      document.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(stops[0])
  })
})
