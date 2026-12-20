// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { StrictMode } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CapabilityTour } from './CapabilityTour'
import {
  CAPABILITY_TOUR_CLOSE_LABEL,
  CAPABILITY_TOUR_ENTRIES,
  CAPABILITY_TOUR_INTRO,
  CAPABILITY_TOUR_NOT_READY_HINT,
  CAPABILITY_TOUR_TITLE,
} from './tour'

/**
 * ADR 0057 — the capability tour dialog, pinned at the component level. The
 * browser leg (`tests/e2e/capability-tour.spec.ts`) proves top-layer
 * inertness, Tab containment, Escape and focus return in Chromium; these fast
 * pins cover the rendered content, the ready-only target buttons, the
 * navigation callback contract and the structural no-engine/no-telemetry rule.
 */

const TARGETED = CAPABILITY_TOUR_ENTRIES.filter(
  (entry) => entry.target !== undefined && entry.actionLabel !== undefined,
)

function dialog(): HTMLDialogElement {
  const element = screen.getByTestId('capability-tour')
  if (!(element instanceof HTMLDialogElement)) {
    throw new Error(`the tour must be a native <dialog>, got <${element.tagName.toLowerCase()}>`)
  }
  return element
}

function sourceWithoutComments(relativePath: string): string {
  const source = readFileSync(resolve(process.cwd(), relativePath), 'utf8')
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

function importSpecifiers(relativePath: string): string[] {
  const code = sourceWithoutComments(relativePath)
  return [...code.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] as string)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ADR 0057 CapabilityTour — native dialog and static content', () => {
  it('opens as a native <dialog> with the tour title as its accessible name', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    render(
      <CapabilityTour canNavigate={false} onClose={() => undefined} onNavigate={() => undefined} />,
    )

    const surface = dialog()
    expect(surface.tagName).toBe('DIALOG')
    expect(showModal).toHaveBeenCalledTimes(1)
    expect(surface.open).toBe(true)
    expect(surface.getAttribute('aria-labelledby')).toBe('capability-tour-title')
    expect(document.getElementById('capability-tour-title')?.textContent).toBe(
      CAPABILITY_TOUR_TITLE,
    )
    expect(screen.getByRole('dialog', { name: CAPABILITY_TOUR_TITLE })).toBe(surface)
  })

  it('starts focus on its title (a tabindex="-1" reading start), not on a control', () => {
    render(<CapabilityTour canNavigate onClose={() => undefined} onNavigate={() => undefined} />)
    const title = screen.getByTestId('capability-tour-title')
    expect(title.getAttribute('tabindex')).toBe('-1')
    expect(document.activeElement).toBe(title)
    expect(document.activeElement).not.toBe(screen.getByTestId('capability-tour-close'))
  })

  it('renders the intro and every capability entry in order, as plain React text', () => {
    render(<CapabilityTour canNavigate onClose={() => undefined} onNavigate={() => undefined} />)

    expect(screen.getByTestId('capability-tour-intro').textContent).toBe(CAPABILITY_TOUR_INTRO)
    expect(screen.getByTestId('capability-tour-close').textContent).toBe(
      CAPABILITY_TOUR_CLOSE_LABEL,
    )
    const entries = screen.getByTestId('capability-tour-entries')
    expect(entries.querySelectorAll('li')).toHaveLength(CAPABILITY_TOUR_ENTRIES.length)

    for (const entry of CAPABILITY_TOUR_ENTRIES) {
      const item = screen.getByTestId(`capability-tour-entry-${entry.id}`)
      const text = item.textContent ?? ''
      expect(text).toContain(entry.title)
      expect(text).toContain(entry.summary)
    }
    const renderedTitles = [...entries.querySelectorAll('h3')].map((heading) => heading.textContent)
    expect(renderedTitles).toEqual(CAPABILITY_TOUR_ENTRIES.map((entry) => entry.title))

    // No markup or resource injection: the overview is text plus native buttons.
    expect(dialog().querySelectorAll('script, img, iframe, a, form, input')).toHaveLength(0)
    const source = sourceWithoutComments('apps/web/src/showcase/CapabilityTour.tsx')
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/)
  })

  it('renders no target buttons and shows the hint when the workbench is not ready', () => {
    render(
      <CapabilityTour canNavigate={false} onClose={() => undefined} onNavigate={() => undefined} />,
    )

    expect(screen.getByTestId('capability-tour-not-ready').textContent).toBe(
      CAPABILITY_TOUR_NOT_READY_HINT,
    )
    for (const entry of TARGETED) {
      expect(screen.queryByTestId(`capability-tour-action-${entry.id}`)).toBeNull()
      expect(screen.queryByRole('button', { name: entry.actionLabel })).toBeNull()
    }
    // Only the Close control is a button while not ready — no disabled dead controls.
    const buttons = dialog().querySelectorAll('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]?.getAttribute('data-testid')).toBe('capability-tour-close')
  })

  it('renders one native target button per targeted entry only when ready', () => {
    render(<CapabilityTour canNavigate onClose={() => undefined} onNavigate={() => undefined} />)

    expect(screen.queryByTestId('capability-tour-not-ready')).toBeNull()
    for (const entry of TARGETED) {
      const button = screen.getByTestId(`capability-tour-action-${entry.id}`)
      expect(button.tagName).toBe('BUTTON')
      expect(button.textContent).toBe(entry.actionLabel)
    }
    for (const entry of CAPABILITY_TOUR_ENTRIES) {
      if (entry.target !== undefined) continue
      expect(screen.queryByTestId(`capability-tour-action-${entry.id}`)).toBeNull()
    }
    expect(dialog().querySelectorAll('button')).toHaveLength(TARGETED.length + 1)
  })

  it('calls onNavigate(sectionId) and nothing else when a target button is clicked', () => {
    const onClose = vi.fn()
    const onNavigate = vi.fn()
    render(<CapabilityTour canNavigate onClose={onClose} onNavigate={onNavigate} />)

    const validation = TARGETED.find((entry) => entry.target === 'validation')
    expect(validation).toBeDefined()
    if (validation === undefined) return
    fireEvent.click(screen.getByTestId(`capability-tour-action-${validation.id}`))

    expect(onNavigate).toHaveBeenCalledTimes(1)
    expect(onNavigate).toHaveBeenCalledWith('validation')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('invokes the latest callbacks even when the parent passes fresh ones', () => {
    const firstClose = vi.fn()
    const firstNavigate = vi.fn()
    const secondClose = vi.fn()
    const secondNavigate = vi.fn()
    const { rerender } = render(
      <CapabilityTour canNavigate onClose={firstClose} onNavigate={firstNavigate} />,
    )
    rerender(<CapabilityTour canNavigate onClose={secondClose} onNavigate={secondNavigate} />)

    fireEvent.click(screen.getByTestId('capability-tour-close'))
    expect(firstClose).not.toHaveBeenCalled()
    expect(secondClose).toHaveBeenCalledTimes(1)

    const target = TARGETED[0]
    if (target === undefined) throw new Error('expected a targeted entry')
    fireEvent.click(screen.getByTestId(`capability-tour-action-${target.id}`))
    expect(firstNavigate).not.toHaveBeenCalled()
    expect(secondNavigate).toHaveBeenCalledTimes(1)
    expect(secondNavigate).toHaveBeenCalledWith(target.target)
  })

  it('calls onClose for Close and for the native cancel (Escape) event', () => {
    const onClose = vi.fn()
    render(<CapabilityTour canNavigate onClose={onClose} onNavigate={() => undefined} />)

    fireEvent.click(screen.getByTestId('capability-tour-close'))
    expect(onClose).toHaveBeenCalledTimes(1)

    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(dialog(), cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('closes through Close and returns focus to the opener on unmount', () => {
    const opener = document.createElement('button')
    opener.type = 'button'
    document.body.append(opener)
    opener.focus()
    expect(document.activeElement).toBe(opener)

    const { rerender } = render(
      <CapabilityTour canNavigate onClose={() => undefined} onNavigate={() => undefined} />,
    )
    expect(document.activeElement).not.toBe(opener)

    rerender(<div />)
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('wraps Tab and Shift+Tab inside the dialog at both boundaries', () => {
    render(<CapabilityTour canNavigate onClose={() => undefined} onNavigate={() => undefined} />)
    const body = screen.getByTestId('capability-tour-body')
    const close = screen.getByTestId('capability-tour-close')
    const firstTarget = screen.getByTestId(`capability-tour-action-${TARGETED[0]?.id ?? ''}`)

    // Tab on the last stop (Close) wraps to the first stop (the body).
    close.focus()
    expect(fireEvent.keyDown(close, { key: 'Tab' })).toBe(false)
    expect(document.activeElement).toBe(body)

    // Shift+Tab on the first stop wraps to the last (Close).
    body.focus()
    expect(fireEvent.keyDown(body, { key: 'Tab', shiftKey: true })).toBe(false)
    expect(document.activeElement).toBe(close)

    // Shift+Tab from the reading-start title lands on the last stop.
    const title = screen.getByTestId('capability-tour-title')
    title.focus()
    expect(fireEvent.keyDown(title, { key: 'Tab', shiftKey: true })).toBe(false)
    expect(document.activeElement).toBe(close)

    // A Tab that stays inside is never consumed.
    body.focus()
    expect(fireEvent.keyDown(body, { key: 'Tab' })).toBe(true)
    expect(document.activeElement).toBe(body)

    // The target buttons sit between the body and Close in document order.
    firstTarget.focus()
    expect(fireEvent.keyDown(firstTarget, { key: 'Tab' })).toBe(true)
  })

  it('survives StrictMode’s double effect (one modal, one focus restore)', () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const { unmount } = render(
      <StrictMode>
        <CapabilityTour canNavigate onClose={() => undefined} onNavigate={() => undefined} />
      </StrictMode>,
    )
    expect(dialog().tagName).toBe('DIALOG')
    unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })
})

describe('ADR 0057 CapabilityTour — no engine, storage or telemetry surface', () => {
  it('imports only React, the tour constants and a type from workbench/tasks', () => {
    expect(importSpecifiers('apps/web/src/showcase/CapabilityTour.tsx').sort()).toEqual(
      ['../workbench/tasks', './tour', 'react'].sort(),
    )
    expect(importSpecifiers('apps/web/src/showcase/tour.ts')).toEqual(['../workbench/tasks'])
  })

  it('contains no request, engine, storage or telemetry call in its source', () => {
    for (const path of [
      'apps/web/src/showcase/CapabilityTour.tsx',
      'apps/web/src/showcase/tour.ts',
    ]) {
      const code = sourceWithoutComments(path)
      expect(code, path).not.toMatch(
        /\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|engineClient|useTelemetry|TelemetryProvider|@assay\//,
      )
    }
  })
})
