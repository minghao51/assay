// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { reduceProfileState } from './profile-state'
import type { ProfileData, ProfileRunRequest, ProfileStamp, ProfileState } from './profile-state'

/**
 * Pins for the profile panel's lifecycle reducer (m2-6). Delivery ordering
 * is the generation guard's job (`runGuarded` — pinned there); this pins the
 * observable states: running is visible, done carries the profile, and an
 * error is readable and *retryable* — never terminal (the m2-6 brief's
 * "retryable error state", unit-covered because no cheap e2e error path
 * exists for a valid in-app table handle).
 */
describe('reduceProfileState', () => {
  const profile: ProfileData = { rowCount: 5, columns: [] }
  const currentRequest: ProfileRunRequest = { view: 'current', stagedCount: 2 }
  const currentStamp: ProfileStamp = {
    view: 'current',
    stagedCount: 2,
    fellBackToOpened: false,
  }
  const openedStamp: ProfileStamp = { view: 'opened', stagedCount: 0, fellBackToOpened: false }

  it('idle → started → running', () => {
    expect(
      reduceProfileState({ kind: 'idle' }, { type: 'started', request: currentRequest }),
    ).toEqual({ kind: 'running', request: currentRequest })
  })

  it('running → succeeded → done carrying the delivered profile AND its view stamp', () => {
    // R-7: a done state always names the view its numbers describe; the panel's
    // label is derived from the stamp, never from live history.
    const next = reduceProfileState(
      { kind: 'running', request: currentRequest },
      { type: 'succeeded', profile, stamp: currentStamp },
    )
    expect(next).toEqual({ kind: 'done', profile, stamp: currentStamp })
  })

  it('a base-op delivery carries the opened stamp', () => {
    const next = reduceProfileState(
      { kind: 'running', request: { view: 'opened', stagedCount: 0 } },
      { type: 'succeeded', profile, stamp: openedStamp },
    )
    expect(next).toEqual({ kind: 'done', profile, stamp: openedStamp })
  })

  it('running → failed → error carrying the readable message and the request', () => {
    const next = reduceProfileState(
      { kind: 'running', request: currentRequest },
      { type: 'failed', message: 'boom', request: currentRequest },
    )
    expect(next).toEqual({ kind: 'error', message: 'boom', request: currentRequest })
  })

  it('an error is retryable: started from error goes back to running', () => {
    const errored: ProfileState = {
      kind: 'error',
      message: 'unknown table handle',
      request: currentRequest,
    }
    expect(reduceProfileState(errored, { type: 'started', request: currentRequest })).toEqual({
      kind: 'running',
      request: currentRequest,
    })
  })

  it('reset returns to idle (a re-opened table drops the stale display)', () => {
    expect(
      reduceProfileState({ kind: 'done', profile, stamp: currentStamp }, { type: 'reset' }),
    ).toEqual({ kind: 'idle' })
    expect(
      reduceProfileState(
        { kind: 'error', message: 'x', request: currentRequest },
        { type: 'reset' },
      ),
    ).toEqual({ kind: 'idle' })
  })

  it('a success delivered on top of an error state still resolves to done (guard-verified deliveries only)', () => {
    // The guard discards stale deliveries, so any success that reaches the
    // reducer belongs to the active run and must win over the stale error.
    const next = reduceProfileState(
      { kind: 'error', message: 'stale', request: currentRequest },
      { type: 'succeeded', profile, stamp: currentStamp },
    )
    expect(next).toEqual({ kind: 'done', profile, stamp: currentStamp })
  })
})
