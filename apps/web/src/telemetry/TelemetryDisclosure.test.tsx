// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  WEB_DISCLOSURE_BODY,
  WEB_DISCLOSURE_KEEP_ON_LABEL,
  WEB_DISCLOSURE_TURN_OFF_LABEL,
} from '@assay/telemetry'
import { TelemetryProvider } from './TelemetryContext'
import { TelemetryDisclosure } from './TelemetryDisclosure'
import type { WebTelemetryRuntime } from './runtime'

function fakeRuntime(overrides: Partial<WebTelemetryRuntime> = {}): WebTelemetryRuntime {
  let pending = true
  return {
    surface: 'web',
    hardOff: false,
    endpointConfigured: true,
    emit: vi.fn(),
    flush: vi.fn(async () => undefined),
    getPreference: () => 'on',
    setPreference: vi.fn(),
    isEnabledNow: () => true,
    shouldShowDisclosure: () => pending,
    markDisclosureShown: vi.fn(() => {
      pending = false
    }),
    dispose: vi.fn(),
    ...overrides,
  }
}

afterEach(cleanup)

describe('TelemetryDisclosure — byte-exact §6.3 render + consent actions', () => {
  it('renders the exact disclosure copy and both affordances', () => {
    const runtime = fakeRuntime()
    render(
      <TelemetryProvider runtime={runtime}>
        <TelemetryDisclosure onDismiss={() => undefined} />
      </TelemetryProvider>,
    )
    expect(screen.getByTestId('telemetry-disclosure-copy').textContent).toBe(WEB_DISCLOSURE_BODY)
    expect(screen.getByText(WEB_DISCLOSURE_KEEP_ON_LABEL)).toBeTruthy()
    expect(screen.getByText(WEB_DISCLOSURE_TURN_OFF_LABEL)).toBeTruthy()
  })

  it('does not re-emit when the disclosure was already recorded', () => {
    const runtime = fakeRuntime({ shouldShowDisclosure: () => false })
    render(
      <TelemetryProvider runtime={runtime}>
        <TelemetryDisclosure onDismiss={() => undefined} />
      </TelemetryProvider>,
    )
    expect(runtime.emit).not.toHaveBeenCalled()
  })

  // The two explicit consent choices: each row names itself and pins whether
  // the choice writes the preference. The StrictMode once-only record/emit
  // assertion lives with the keyboard-lifecycle suite.
  const CONSENT_ROWS: readonly {
    readonly name: string
    readonly testId: string
    readonly expectedPreference: 'off' | null
  }[] = [
    {
      name: '"Turn it off" flips the preference and dismisses',
      testId: 'telemetry-turn-off',
      expectedPreference: 'off',
    },
    {
      name: '"Keep anonymous usage on" dismisses without flipping the preference',
      testId: 'telemetry-keep-on',
      expectedPreference: null,
    },
  ]

  it.each(CONSENT_ROWS)('$name', (row) => {
    const runtime = fakeRuntime()
    const onDismiss = vi.fn()
    render(
      <TelemetryProvider runtime={runtime}>
        <TelemetryDisclosure onDismiss={onDismiss} />
      </TelemetryProvider>,
    )
    fireEvent.click(screen.getByTestId(row.testId))
    if (row.expectedPreference === null) {
      expect(runtime.setPreference).not.toHaveBeenCalled()
    } else {
      expect(runtime.setPreference).toHaveBeenCalledWith(row.expectedPreference)
    }
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})
