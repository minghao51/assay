// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Capability tour (ADR 0057) — a static, navigation-only overview of what the
 * workbench can do and where each capability lives.
 *
 * Same native-`<dialog>` pattern as `WorkbenchHelp`: `showModal()` makes the
 * page behind it inert, initial focus is the title (`tabindex="-1"` reading
 * start), `Escape` is the native `cancel` event handled by the parent's
 * `onClose`, Tab wraps explicitly inside the dialog, and unmounting returns
 * focus to the control that opened it.
 *
 * Every target action is a native button rendered ONLY when `canNavigate` is
 * true (the workbench is ready). When it is not ready the dialog renders the
 * entries and a short hint instead of disabled controls. A target click calls
 * `onNavigate(sectionId)` and nothing else: this component has no engine,
 * session, storage or telemetry import and performs no request.
 */

import { useEffect, useRef } from 'react'
import type { WorkbenchSectionId } from '../workbench/tasks'
import {
  CAPABILITY_TOUR_CLOSE_LABEL,
  CAPABILITY_TOUR_ENTRIES,
  CAPABILITY_TOUR_INTRO,
  CAPABILITY_TOUR_NOT_READY_HINT,
  CAPABILITY_TOUR_TITLE,
} from './tour'

export interface CapabilityTourProps {
  /** True only in the ready phase: sections exist and can be revealed. */
  readonly canNavigate: boolean
  /** Called by Close and by the native cancel (Escape); the parent unmounts. */
  readonly onClose: () => void
  /** Called with the entry's section id when a target button is activated. */
  readonly onNavigate: (section: WorkbenchSectionId) => void
}

/**
 * Sequential-navigation stops in document order: the scrollable body
 * (`tabindex="0"`), any rendered target buttons inside it, and the Close
 * control. The title is the `tabindex="-1"` reading start, not a tab stop.
 */
function focusableStops(dialog: HTMLDialogElement): HTMLElement[] {
  return Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    ),
  )
}

export function CapabilityTour({ canNavigate, onClose, onNavigate }: CapabilityTourProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const titleRef = useRef<HTMLHeadingElement | null>(null)
  /** Latest callbacks in refs so the mount effect never re-runs on fresh props. */
  const onCloseRef = useRef(onClose)
  const onNavigateRef = useRef(onNavigate)
  useEffect(() => {
    onCloseRef.current = onClose
    onNavigateRef.current = onNavigate
  }, [onClose, onNavigate])

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null) return
    // Captured BEFORE the modal takes focus, so Close, Escape and navigation
    // all return focus to the header control that opened the tour.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!dialog.open) dialog.showModal()
    titleRef.current?.focus()
    const cancel = (event: Event): void => {
      event.preventDefault()
      onCloseRef.current()
    }
    dialog.addEventListener('cancel', cancel)
    const wrapTab = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') return
      const stops = focusableStops(dialog)
      const first = stops[0]
      const last = stops[stops.length - 1]
      if (first === undefined || last === undefined) return
      const current = document.activeElement
      const outside = current === null || !dialog.contains(current)
      if (event.shiftKey && (outside || current === first || current === titleRef.current)) {
        event.preventDefault()
        last.focus()
        return
      }
      if (!event.shiftKey && (outside || current === last)) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', wrapTab)
    return () => {
      document.removeEventListener('keydown', wrapTab)
      dialog.removeEventListener('cancel', cancel)
      if (dialog.open) dialog.close()
      if (opener !== null && opener !== document.body && opener.isConnected) {
        opener.focus()
      }
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="workbench-help-dialog"
      aria-labelledby="capability-tour-title"
      aria-describedby="capability-tour-intro"
      data-testid="capability-tour"
    >
      <h2
        id="capability-tour-title"
        ref={titleRef}
        className="workbench-help-title"
        tabIndex={-1}
        data-testid="capability-tour-title"
      >
        {CAPABILITY_TOUR_TITLE}
      </h2>
      <div className="workbench-help-body" tabIndex={0} data-testid="capability-tour-body">
        <p
          id="capability-tour-intro"
          className="workbench-help-paragraph"
          data-testid="capability-tour-intro"
        >
          {CAPABILITY_TOUR_INTRO}
        </p>
        {!canNavigate && (
          <p className="workbench-help-paragraph" data-testid="capability-tour-not-ready">
            {CAPABILITY_TOUR_NOT_READY_HINT}
          </p>
        )}
        <ol className="workbench-help-tasks" data-testid="capability-tour-entries">
          {CAPABILITY_TOUR_ENTRIES.map((entry) => (
            <li
              key={entry.id}
              className="workbench-help-task"
              data-testid={`capability-tour-entry-${entry.id}`}
            >
              <h3 className="workbench-help-heading">{entry.title}</h3>
              <p className="workbench-help-paragraph">{entry.summary}</p>
              {canNavigate && entry.target !== undefined && entry.actionLabel !== undefined && (
                <button
                  type="button"
                  className="workbench-help-close capability-tour-action"
                  data-testid={`capability-tour-action-${entry.id}`}
                  onClick={() => {
                    onNavigateRef.current(entry.target)
                  }}
                >
                  {entry.actionLabel}
                </button>
              )}
            </li>
          ))}
        </ol>
      </div>
      <div className="workbench-help-actions">
        <button
          type="button"
          className="workbench-help-close"
          data-testid="capability-tour-close"
          onClick={() => {
            onCloseRef.current()
          }}
        >
          {CAPABILITY_TOUR_CLOSE_LABEL}
        </button>
      </div>
    </dialog>
  )
}
