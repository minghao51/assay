// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The shared telemetry runtime fixture for the web suites: an ENABLED runtime
 * (preference `on`, no disclosure pending) whose side-effecting methods are
 * inert `vi.fn()`s. `overrides` replaces individual members for the odd case
 * that needs one member different.
 *
 * Deliberately NOT a universal fake: a suite that needs a DISABLED runtime
 * (`getPreference: 'off'`, `isEnabledNow: false`), a pending disclosure with
 * its own state, or an `emit` that records into that file's hoisted array
 * keeps its own local fixture — those behaviours are the suite's contract and
 * differ per file. Nine suites previously carried byte-identical copies of
 * this body; they now import it.
 */

import { vi } from 'vitest'
import type { WebTelemetryRuntime } from '../telemetry/runtime'

export function fakeRuntime(overrides: Partial<WebTelemetryRuntime> = {}): WebTelemetryRuntime {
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
