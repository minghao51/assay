// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TelemetryProvider } from './TelemetryContext'
import { TelemetrySettings } from './TelemetrySettings'
import type { WebTelemetryRuntime } from './runtime'

function fakeRuntime(overrides: Partial<WebTelemetryRuntime> = {}): WebTelemetryRuntime {
  return {
    surface: 'web',
    hardOff: false,
    endpointConfigured: true,
    emit: vi.fn(),
    flush: vi.fn(async () => undefined),
    getPreference: () => 'on',
    setPreference: vi.fn(),
    isEnabledNow: () => true,
    shouldShowDisclosure: () => false,
    markDisclosureShown: vi.fn(),
    dispose: vi.fn(),
    ...overrides,
  }
}

afterEach(cleanup)

describe('TelemetrySettings — the persistent web toggle (design §6.2/OQ6)', () => {
  it.each([
    { initial: 'on', expected: 'off', checkedAfter: false },
    { initial: 'off', expected: 'on', checkedAfter: true },
  ] as const)(
    // The re-enable row catches a setPreference constant-'off' mutant: turning
    // telemetry back on from 'off' must call setPreference('on').
    'opens the dialog and flips the preference to $expected when initially $initial',
    ({ initial, expected, checkedAfter }) => {
      const runtime = fakeRuntime({ getPreference: () => initial })
      render(
        <TelemetryProvider runtime={runtime}>
          <TelemetrySettings />
        </TelemetryProvider>,
      )
      fireEvent.click(screen.getByTestId('settings-toggle'))
      const toggle = screen.getByTestId('telemetry-toggle') as HTMLInputElement
      expect(toggle.checked).toBe(initial === 'on')
      fireEvent.click(toggle)
      expect(toggle.checked).toBe(checkedAfter)
      expect(runtime.setPreference).toHaveBeenCalledWith(expected)
    },
  )

  it('reflects an already-off preference on open', () => {
    const runtime = fakeRuntime({ getPreference: () => 'off' })
    render(
      <TelemetryProvider runtime={runtime}>
        <TelemetrySettings />
      </TelemetryProvider>,
    )
    fireEvent.click(screen.getByTestId('settings-toggle'))
    expect((screen.getByTestId('telemetry-toggle') as HTMLInputElement).checked).toBe(false)
  })

  it('disables the toggle under build-time hard off', () => {
    const runtime = fakeRuntime({ hardOff: true })
    render(
      <TelemetryProvider runtime={runtime}>
        <TelemetrySettings />
      </TelemetryProvider>,
    )
    fireEvent.click(screen.getByTestId('settings-toggle'))
    expect((screen.getByTestId('telemetry-toggle') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByTestId('telemetry-hard-off')).toBeTruthy()
  })
})
