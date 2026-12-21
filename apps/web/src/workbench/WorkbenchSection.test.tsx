// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkbenchSection } from './WorkbenchSection'

/**
 * D02a: the section-shell contract asserted directly on the extracted
 * component. The full shell behaviour is still pinned through the real App
 * composition root (`App.headings`, `App.section-purposes`,
 * `App.section-summaries`, `App.shell`, `App.panel-boundary`); these cases
 * only cover what App cannot reach because it never calls the component that
 * way — an `inner`-disclosure section being handed a summary — plus the
 * mounted-while-collapsed rule that makes the persistent grid possible
 * (ADR 0044). The managed open/collapsed shapes share one named table: the
 * accessible name, purpose description, mounted body and `hidden` state are
 * checked for each open state. No render-count or engine seam is involved:
 * this component has no hooks and no engine/session access.
 */

afterEach(cleanup)

const MANAGED_ROWS: readonly {
  readonly name: string
  readonly open: boolean
  readonly expanded: 'true' | 'false'
  readonly label: string
  readonly hidden: boolean
}[] = [
  { name: 'open', open: true, expanded: 'true', label: 'Collapse History', hidden: false },
  { name: 'collapsed', open: false, expanded: 'false', label: 'Expand History', hidden: true },
]

describe('WorkbenchSection', () => {
  it.each(MANAGED_ROWS)(
    'managed + $name: one toggle, aria-expanded $expanded, purpose as description, body mounted',
    ({ open, expanded, label, hidden }) => {
      render(
        <WorkbenchSection id="history" open={open} onToggle={() => undefined}>
          <p>body</p>
        </WorkbenchSection>,
      )
      const section = document.getElementById('section-history')
      expect(section).not.toBeNull()
      expect(section?.getAttribute('data-section')).toBe('history')
      expect(section?.getAttribute('data-task')).toBe('change')
      const toggle = screen.getByTestId('section-toggle-history')
      expect(toggle.getAttribute('aria-expanded')).toBe(expanded)
      // The accessible name stays `Expand/Collapse <Title>`; the purpose line is
      // the DESCRIPTION (ug-13/R-14), never part of the name.
      expect(toggle.getAttribute('aria-label')).toBe(label)
      expect(toggle.getAttribute('aria-controls')).toBe('section-history-content')
      expect(toggle.getAttribute('aria-describedby')).toBe('section-history-purpose')
      expect(screen.getByTestId('section-purpose-history').textContent).toBe(
        'Review and undo staged edits',
      )
      const content = document.getElementById('section-history-content')
      expect(content?.hasAttribute('hidden')).toBe(hidden)
      // Mounted, not unmounted: the grid/panel keeps its fetch and local state
      // (the ADR 0044 persistent-grid / ADR 0022 rendering-position rule).
      expect(content?.querySelector('p')?.textContent).toBe('body')
      expect(screen.getByText('body')).not.toBeNull()
    },
  )

  it('managed: the summary is a SECOND description while it exists and nothing at null', () => {
    const { rerender } = render(
      <WorkbenchSection id="validation" open={false} summary="Validation · 2 failing">
        <p>body</p>
      </WorkbenchSection>,
    )
    const toggle = screen.getByTestId('section-toggle-validation')
    expect(toggle.getAttribute('aria-describedby')).toBe(
      'section-validation-purpose section-validation-summary',
    )
    expect(screen.getByTestId('section-summary-validation').textContent).toBe(
      'Validation · 2 failing',
    )

    rerender(
      <WorkbenchSection id="validation" open={false} summary={null}>
        <p>body</p>
      </WorkbenchSection>,
    )
    expect(toggle.getAttribute('aria-describedby')).toBe('section-validation-purpose')
    expect(screen.queryByTestId('section-summary-validation')).toBeNull()
  })

  it('inner: no shell toggle, purpose line above the body, and a summary is IGNORED', () => {
    render(
      <WorkbenchSection id="schema" disclosure="inner" open summary="ignored by inner">
        <p>body</p>
      </WorkbenchSection>,
    )
    // Schema/Profile/Filters own their `aria-expanded` control; a second shell
    // toggle never exists (ux-3/ux-4), and their collapsed idiom is their own.
    expect(screen.queryByTestId('section-toggle-schema')).toBeNull()
    const purpose = screen.getByTestId('section-purpose-schema')
    expect(purpose.tagName).toBe('P')
    expect(purpose.id).toBe('section-schema-purpose')
    expect(purpose.textContent).toBe('Fields and types')
    expect(screen.queryByTestId('section-summary-schema')).toBeNull()
  })

  it('managed: clicking the toggle reports THIS section id and nothing else', () => {
    const onToggle = vi.fn()
    render(
      <WorkbenchSection id="history" open={false} onToggle={onToggle}>
        <p>body</p>
      </WorkbenchSection>,
    )
    fireEvent.click(screen.getByTestId('section-toggle-history'))
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(onToggle).toHaveBeenCalledWith('history')
  })
})
