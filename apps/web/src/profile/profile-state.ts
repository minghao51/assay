// SPDX-License-Identifier: AGPL-3.0-or-later

import type { EngineDatasetProfile } from '@assay/engine-duckdb'
import type { ProfileShownView, ProfileView } from './view-copy'

/**
 * Panel lifecycle state machine for the profile run (m2-6, R-7) — pure and
 * Node-tested, so the error/retry path is pinned without a DOM (the repo's
 * convention: thin components over tested pure modules, like m2-3's
 * `query-state.ts`).
 *
 * Delivery ordering is NOT this module's job: the run's promise tail is
 * guarded by `runGuarded` (generation guard, shared with the SQL pane), so
 * a cancelled or superseded run's late result/rejection never reaches the
 * reducer at all. The reducer only pins the observable states: a failed
 * profile is a readable, *retryable* error (never terminal), and a done
 * state always carries the delivered profile **and its view stamp** — the view
 * those numbers describe, which is what the panel's label is derived from
 * (ADR 0012 amendment 2026-12-05: a profile number belongs to exactly one
 * view, and the panel names it).
 */

/**
 * The profile payload the panel keeps — the engine's exported profile type
 * (m3-0 switch-over: an alias, not a local structural re-slice, so web
 * tracks the engine surface instead of mirroring it).
 */
export type ProfileData = EngineDatasetProfile

/** Which view a run asked for, and the active-entry count when it started. */
export interface ProfileRunRequest {
  readonly view: ProfileView
  readonly stagedCount: number
}

/**
 * The stamp of a delivered profile: the request plus whether a current-view
 * run had to fall back to the base op because the overlay was unavailable. A
 * fallback is recorded, never hidden — the panel discloses it and the label
 * names the file as opened.
 */
export type ProfileStamp = ProfileShownView

export type ProfileState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly request: ProfileRunRequest }
  | { readonly kind: 'done'; readonly profile: ProfileData; readonly stamp: ProfileStamp }
  | { readonly kind: 'error'; readonly message: string; readonly request: ProfileRunRequest }

export type ProfileEvent =
  | { readonly type: 'started'; readonly request: ProfileRunRequest }
  | { readonly type: 'succeeded'; readonly profile: ProfileData; readonly stamp: ProfileStamp }
  | { readonly type: 'failed'; readonly message: string; readonly request: ProfileRunRequest }
  | { readonly type: 'reset' }

export function reduceProfileState(_state: ProfileState, event: ProfileEvent): ProfileState {
  switch (event.type) {
    case 'started':
      return { kind: 'running', request: event.request }
    case 'succeeded':
      return { kind: 'done', profile: event.profile, stamp: event.stamp }
    case 'failed':
      return { kind: 'error', message: event.message, request: event.request }
    case 'reset':
      return { kind: 'idle' }
  }
}
