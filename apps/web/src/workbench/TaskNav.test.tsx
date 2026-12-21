// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { TaskNav } from './TaskNav'
import type { WorkbenchSectionId, WorkbenchTaskId } from './tasks'

function Harness({
  onReveal = () => undefined,
  initial = 'explore',
}: {
  readonly onReveal?: (id: WorkbenchSectionId) => void
  readonly initial?: WorkbenchTaskId
}) {
  const [task, setTask] = useState<WorkbenchTaskId>(initial)
  return <TaskNav activeTask={task} onSelectTask={setTask} onRevealSection={onReveal} />
}

afterEach(cleanup)

const PURPOSE_ROWS: readonly {
  readonly task: WorkbenchTaskId
  readonly purpose: string
}[] = [
  {
    task: 'explore',
    purpose: 'Understand what is in the file: fields, filters, query and statistics.',
  },
  {
    task: 'check',
    purpose: 'Find quality issues or explain differences between two versions.',
  },
  {
    task: 'change',
    purpose: 'Make a reversible repair, review staged operations and deliver a copy.',
  },
  {
    task: 'prepare',
    purpose: 'Run deterministic steps and inspect gate and delivery evidence.',
  },
]

const GROUP_ROWS: readonly {
  readonly group: string
  readonly sections: readonly WorkbenchSectionId[]
}[] = [
  { group: 'explore', sections: ['schema', 'filters', 'sql', 'profile'] },
  { group: 'check', sections: ['validation', 'compare'] },
  { group: 'change', sections: ['editing', 'history', 'export'] },
  { group: 'prepare', sections: ['pipeline'] },
  { group: 'workspace', sections: ['grid', 'record'] },
]

const LINK_ROWS: readonly {
  readonly name: string
  readonly section: WorkbenchSectionId
  readonly href: string
}[] = [
  { name: 'tool section link', section: 'sql', href: '#section-sql' },
  { name: 'workspace grid anchor', section: 'grid', href: '#section-grid' },
  { name: 'workspace record anchor', section: 'record', href: '#section-record' },
]

describe('TaskNav — radio-group semantics', () => {
  it('renders four radio choices and never claims tabs', () => {
    const { container } = render(<Harness />)
    const radios = screen.getAllByRole('radio')
    expect(radios.map((radio) => radio.textContent)).toEqual([
      'Explore',
      'Check',
      'Change',
      'Prepare',
    ])
    expect(container.querySelector('[role="tab"]')).toBeNull()
    expect(container.querySelector('[role="tabpanel"]')).toBeNull()
    expect(screen.getByRole('radiogroup', { name: 'Workbench task' })).toBeTruthy()
  })

  it('checks exactly one choice and roves the tab stop', () => {
    render(<Harness />)
    const radios = screen.getAllByRole('radio')
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ])
    expect(radios.map((radio) => radio.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1'])
  })

  it('moves and selects with Arrow keys, and Home/End', () => {
    render(<Harness />)
    const explore = screen.getByRole('radio', { name: 'Explore' })
    explore.focus()
    fireEvent.keyDown(explore, { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: 'Check' }).getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Check' }))

    const check = screen.getByRole('radio', { name: 'Check' })
    fireEvent.keyDown(check, { key: 'End' })
    expect(screen.getByRole('radio', { name: 'Prepare' }).getAttribute('aria-checked')).toBe('true')

    const prepare = screen.getByRole('radio', { name: 'Prepare' })
    fireEvent.keyDown(prepare, { key: 'Home' })
    expect(screen.getByRole('radio', { name: 'Explore' }).getAttribute('aria-checked')).toBe('true')
  })

  it('ignores unrelated keys', () => {
    render(<Harness />)
    const explore = screen.getByRole('radio', { name: 'Explore' })
    explore.focus()
    // Tab must leave the group freely: the key handler neither selects a
    // choice nor prevents the browser's default focus move.
    const event = createEvent.keyDown(explore, { key: 'Tab' })
    fireEvent(explore, event)
    expect(event.defaultPrevented).toBe(false)
    expect(explore.getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(explore)
  })

  it.each(PURPOSE_ROWS)('adapts the purpose line to the $task task', ({ task, purpose }) => {
    render(<Harness initial={task} />)
    expect(screen.getByTestId('task-purpose').textContent).toBe(purpose)
  })
})

describe('TaskNav — section reachability', () => {
  it('renders one section link group per task plus the workspace anchors', () => {
    render(<Harness />)
    for (const { group, sections } of GROUP_ROWS) {
      const links = Array.from(
        screen.getByTestId(`section-nav-group-${group}`).querySelectorAll('a'),
      ).map((link) => link.getAttribute('data-testid'))
      expect(links).toEqual(sections.map((id) => `section-nav-${id}`))
    }
  })

  it('marks the active task group with data-active and keeps every group exposed', () => {
    render(<Harness initial="check" />)
    expect(screen.getByTestId('section-nav-group-explore').getAttribute('data-active')).toBe(
      'false',
    )
    expect(screen.getByTestId('section-nav-group-check').getAttribute('data-active')).toBe('true')
    // Conditional exposure is a deferred slice: every group stays in the DOM
    // and exposed, and `data-active` is a marker only.
    for (const task of ['explore', 'check', 'change', 'prepare'] as const) {
      expect(screen.getByTestId(`section-nav-group-${task}`)).toBeTruthy()
    }
  })

  it.each(LINK_ROWS)(
    '$name ($section) keeps its href and reveals on click',
    ({ section, href }) => {
      const onReveal = vi.fn()
      render(<Harness onReveal={onReveal} />)
      const link = screen.getByTestId(`section-nav-${section}`)
      expect(link.getAttribute('href')).toBe(href)
      link.click()
      expect(onReveal).toHaveBeenCalledWith(section)
    },
  )

  it('describes each section link with that section purpose', () => {
    render(<Harness />)
    expect(screen.getByTestId('section-nav-schema').getAttribute('aria-describedby')).toBe(
      'section-schema-purpose',
    )
  })
})
