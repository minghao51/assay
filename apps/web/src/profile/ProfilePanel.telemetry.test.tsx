// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineTableHandle } from '@assay/engine-duckdb'
import { TelemetryProvider } from '../telemetry/TelemetryContext'
import { ProfilePanel } from './ProfilePanel'
import { fakeRuntime } from '../testing/fake-runtime'

const h = vi.hoisted(() => ({ profile: vi.fn() }))

vi.mock('../lib/engine', () => ({
  engineClient: { profile: h.profile },
}))

const FILTER_PROPS = {
  onFilterValue: () => undefined,
  onFilterNull: () => undefined,
  filterRefusal: null,
  filterError: null,
  filterPending: false,
  onClearFilterFeedback: () => undefined,
  // R-7: no active overlay snapshot in these unit renders (the base op path);
  // the current-view path is pinned in ProfilePanel.view.test.tsx.
  overlayRef: { current: null },
} as const

const HANDLE: EngineTableHandle = { kind: 'table', id: 't1' }

afterEach(cleanup)
beforeEach(() => {
  h.profile.mockReset()
})

describe('ProfilePanel telemetry — profile_run (design §2/Appendix C)', () => {
  it.each<[string, 'success' | 'error', string]>([
    ['emits success with the column-count bucket', 'success', '1_10'],
    ['emits error with the zero bucket', 'error', 'zero'],
  ])('%s', async (_label, outcome, bucket) => {
    if (outcome === 'success') {
      h.profile.mockResolvedValue({
        rowCount: 1,
        columns: [{ name: 'id', type: 'BIGINT', kind: 'other', nullCount: 0, distinctCount: 1 }],
      })
    } else {
      h.profile.mockRejectedValue(new Error('engine down'))
    }
    const runtime = fakeRuntime()
    render(
      <TelemetryProvider runtime={runtime}>
        <ProfilePanel handle={HANDLE} stagedCount={0} {...FILTER_PROPS} />
      </TelemetryProvider>,
    )
    fireEvent.click(screen.getByTestId('profile-toggle'))
    fireEvent.click(screen.getByTestId('profile-run'))
    await waitFor(() => {
      expect(runtime.emit).toHaveBeenCalledWith('profile_run', {
        column_count_bucket: bucket,
        duration_bucket: 'lt_50ms',
        outcome,
      })
    })
  })
})
