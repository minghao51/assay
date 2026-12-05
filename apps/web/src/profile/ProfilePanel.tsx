// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useRef, useState } from 'react'
import type {
  EngineCategoricalTopKEntry,
  EngineNumericColumnStats,
  EngineOverlay,
  EngineProfileColumn,
  EngineTableHandle,
} from '@assay/engine-duckdb'
import { bucketColumnCount } from '@assay/telemetry'
import { engineErrorMessage } from '../edit/session'
import type { FilterFailureRecovery } from '../grid/filter-failure'
import { engineClient } from '../lib/engine'
import { runGuarded } from '../sql/guarded-run'
import { RunGuard } from '../sql/run-guard'
import { loadCurrentViewProfile } from './current-view-profile'
import { formatStat, quantileStripLabel, topKChartLabel } from './format-stats'
import { quantileStrip } from './quantile-strip'
import type { ProfileData, ProfileRunRequest, ProfileState, ProfileStamp } from './profile-state'
import { reduceProfileState } from './profile-state'
import type { ProfileShownView, ProfileView } from './view-copy'
import { profileLabelCopy } from './view-copy'
import { scaleTopKBars } from './topk-bars'

/**
 * Profile panel (m2-6): per-column statistics of the opened table from the
 * engine's `profile()` op (m2-5) — null/distinct counts for every column,
 * numeric stats + quantiles for `numeric` columns, categorical top-k for
 * `categorical` ones, and a graceful degraded display (no payloads) for
 * `other` columns.
 *
 * Design decisions:
 *
 * - **Trigger + running state.** `profile()` is one engine op on the single
 *   FIFO OpChannel, shared with grid windows and SQL queries, and can take
 *   seconds to tens of seconds on large files — so the run is explicit
 *   (user-triggered button) and the running state is a polite live region
 *   (`role="status"`) that says what is happening and why it may take a
 *   while (including the queued-behind-a-busy-engine case).
 * - **Guarded delivery (two layers, stated honestly).** Today's operative
 *   mechanism is structural: App's phase machine unmounts the whole panel
 *   composition during `ready → opening → ready`, so a re-open destroys
 *   this component instance together with its in-flight promise tail — a
 *   late profile of a *previous* table has nothing to render into. The
 *   generation guard (`RunGuard` + `runGuarded` — the SQL pane's, imported
 *   not forked) plus the handle-change effect below are the defensive
 *   second layer: they are inert while the remount exists and become
 *   operative only if the panel is ever kept mounted across re-opens (a
 *   plausible refactor to avoid the grid remount). The re-open e2e in
 *   tests/e2e/profile-panel.spec.ts pins the property under both
 *   structures. Honest limitation, identical to the SQL pane's cancel: the
 *   engine has no op interrupt, so the abandoned profile still occupies the
 *   FIFO until it completes.
 * - **Charts are dependency-free SVG** built from Node-tested geometry
 *   modules: categorical top-k → horizontal bars scaled to the largest
 *   count (`topk-bars.ts`); numeric → a *quantile distribution* strip over
 *   the exact m2-5 boundaries min→p50→p90→p95→p99→max (`quantile-strip.ts`
 *   — the engine delivers quantiles, not row samples, so a true histogram
 *   is not honestly drawable and this is labeled as what it is).
 * - **A11y (definition-of-done).** Charts carry `role="img"` with a complete
 *   text alternative as the accessible name (every bar/boundary value), plus
 *   per-bar `<title>`s and visible text labels; stats are definition lists;
 *   errors are `role="alert"` and retryable. All rendering is React text
 *   interpolation — profile outputs and engine errors are untrusted *content*
 *   (ADR 0007 spirit), and nothing about the data or file name is logged
 *   (ADR 0025; the panel never receives the file name).
 */

interface ProfilePanelProps {
  /** Handle of the currently opened table (re-opens invalidate in-flight runs). */
  readonly handle: EngineTableHandle
  /**
   * R-7 (was R-16): active history entries — `activeOps(history).length`, a
   * count of staged operations, NOT a net-difference measure. A
   * cast-then-revert or delete-then-restore is legitimately > 0, which is why
   * the copy never says "differs". It drives three things now: whether a
   * current-view run needs the overlay at all, whether the other view is worth
   * offering, and the note's staged count.
   */
  readonly stagedCount: number
  /**
   * ug-16 click-to-act: a top-k value was clicked. `column` is the profile's
   * BASE column name (the statistics are base-derived); App resolves it
   * against the effective schema before compiling anything.
   */
  readonly onFilterValue: (column: string, value: string) => void
  /** ug-16 click-to-act: the null count of `column` was clicked. */
  readonly onFilterNull: (column: string) => void
  /**
   * ug-16 refusal slot: a single-line, value-free message from App (renamed /
   * unresolved / builder rejection). It never replaces the R-16 hint or note.
   */
  readonly filterRefusal: string | null
  /**
   * ug-16 engine-rejection slot: the existing framed `filter` error after a
   * successful compile whose apply was rejected (with rollback). Kept apart
   * from the refusal slot, which is value-free (design §4.3).
   */
  readonly filterError: string | null
  /**
   * C02 parity (A3): the recovery control `filterError`'s phase offers —
   * `{kind:'retry'}` renders the filter bar's `Retry` (reload the view) and
   * `{kind:'clear'}` its `Clear filters`; `null`/absent renders nothing (the
   * `refused-before-change` phase and a non-transaction rejection offer none).
   * Same elements and classes as the bar, so no new CSS, and the sentence
   * above is unchanged — no location hint, no new live region.
   */
  readonly filterRecovery?: FilterFailureRecovery | null
  /** The recovery the user activated; the host dispatches it. */
  readonly onFilterRecover?: (recovery: FilterFailureRecovery) => void
  /**
   * ug-16 apply in flight (round 2, single-flight): the filter-affording
   * controls are disabled while App's bridge owns the transition, the same
   * posture as the FilterBar's `pending` gate. Accessible names are unchanged.
   */
  readonly filterPending: boolean
  /** Clear both slots (another profile run; App also clears on click/undo/new data). */
  readonly onClearFilterFeedback: () => void
  /**
   * R-7: the **active overlay snapshot** — read synchronously at run time (the
   * same posture the export path takes), so a run profiles the overlay the grid
   * is showing, not one captured on an earlier render. `current` is `null`
   * before a table is ready; a current-view run then falls back to the
   * file-as-opened statistics and says so.
   */
  readonly overlayRef: { readonly current: EngineOverlay | null }
}

/**
 * R-7 (ADR 0012 amendment 2026-12-05): the copy that keeps the panel honest
 * about which view the numbers belong to lives in `view-copy.ts` — the label
 * follows the run's stamp, the staged-count sentence follows the live history,
 * and the overlay-unavailable fallback is disclosed rather than hidden.
 */

function errorMessage(error: unknown): string {
  // UG-30: one framed, single-line message per failed profile run.
  return engineErrorMessage('profile', error)
}

/** The opposite view (`current` ⇄ `opened`). */
function otherView(view: ProfileView): ProfileView {
  return view === 'current' ? 'opened' : 'current'
}

/** Numeric stat rows in display order: label, value, per-stat test id. */
const NUMERIC_STAT_ROWS: ReadonlyArray<{
  label: string
  value: (stats: EngineNumericColumnStats) => number | null
  testId: string
}> = [
  { label: 'Min', value: (stats) => stats.min, testId: 'profile-stat-min' },
  { label: 'Max', value: (stats) => stats.max, testId: 'profile-stat-max' },
  { label: 'Mean', value: (stats) => stats.mean, testId: 'profile-stat-mean' },
  { label: 'Stddev', value: (stats) => stats.stddev, testId: 'profile-stat-stddev' },
  { label: 'p50', value: (stats) => stats.quantiles.p50, testId: 'profile-stat-p50' },
  { label: 'p90', value: (stats) => stats.quantiles.p90, testId: 'profile-stat-p90' },
  { label: 'p95', value: (stats) => stats.quantiles.p95, testId: 'profile-stat-p95' },
  { label: 'p99', value: (stats) => stats.quantiles.p99, testId: 'profile-stat-p99' },
]

/** Numeric stats as a definition list — nulls render honestly as '—'. */
function NumericStats({ stats }: { stats: EngineNumericColumnStats }) {
  return (
    <>
      {NUMERIC_STAT_ROWS.map((row) => (
        <div className="profile-stat" key={row.label} data-testid="profile-stat-row">
          <dt>{row.label}</dt>
          <dd data-testid={row.testId}>{formatStat(row.value(stats))}</dd>
        </div>
      ))}
    </>
  )
}

/**
 * Quantile distribution strip (numeric columns): proportional segments over
 * the exact engine quantile boundaries, boundary ticks as visible text under
 * the strip, `role="img"` with the full text alternative as its name.
 */
function QuantileStripChart({ name, stats }: { name: string; stats: EngineNumericColumnStats }) {
  const strip = quantileStrip(stats)
  if (strip.segments.length === 0) {
    return (
      <p className="profile-strip-empty" data-testid="profile-strip-empty" data-col-name={name}>
        No non-null values — no quantile distribution to draw.
      </p>
    )
  }
  const ticks: ReadonlyArray<{ tick: string; value: number | null }> = [
    { tick: 'min', value: stats.min },
    { tick: 'p50', value: stats.quantiles.p50 },
    { tick: 'p90', value: stats.quantiles.p90 },
    { tick: 'p95', value: stats.quantiles.p95 },
    { tick: 'p99', value: stats.quantiles.p99 },
    { tick: 'max', value: stats.max },
  ]
  return (
    <figure className="profile-strip" data-testid="profile-strip" data-col-name={name}>
      <svg
        className="profile-strip-svg"
        role="img"
        aria-label={quantileStripLabel(name, stats)}
        viewBox="0 0 100 10"
        preserveAspectRatio="none"
        data-testid="profile-strip-svg"
      >
        {strip.segments.map((segment) => (
          <rect
            key={segment.name}
            className="profile-strip-segment"
            data-testid="profile-strip-segment"
            data-seg-name={segment.name}
            x={segment.fromFraction * 100}
            y={0}
            width={(segment.toFraction - segment.fromFraction) * 100}
            height={10}
          >
            <title>{`${segment.name}: ${formatStat(segment.from)} – ${formatStat(segment.to)}`}</title>
          </rect>
        ))}
      </svg>
      <figcaption className="profile-strip-ticks" data-testid="profile-strip-ticks">
        {ticks.map(({ tick, value }) => (
          <span
            key={tick}
            className="profile-strip-tick"
            data-testid="profile-strip-tick"
            data-tick={tick}
          >
            <span className="profile-strip-tick-name">{tick}</span> {formatStat(value)}
          </span>
        ))}
      </figcaption>
    </figure>
  )
}

/**
 * Categorical top-k chart: one horizontal bar per entry (value label, bar
 * scaled to the largest count, count). The chart's complete text alternative
 * stays a named `role="img"` (every value and count) — but the rows themselves
 * are real filter buttons (ug-16), so the image is the summary element and the
 * controls sit outside it: a `role="img"` subtree is presentational and must
 * not contain focusable controls.
 */
function TopKChart({
  name,
  topK,
  distinctCount,
  filterPending,
  onFilterValue,
}: {
  name: string
  topK: readonly EngineCategoricalTopKEntry[]
  distinctCount: number
  filterPending: boolean
  onFilterValue: (column: string, value: string) => void
}) {
  const bars = scaleTopKBars(topK)
  if (bars.length === 0) {
    return (
      <p className="profile-topk-empty" data-testid="profile-topk-empty" data-col-name={name}>
        No non-null values — nothing to rank.
      </p>
    )
  }
  return (
    <div className="profile-topk" data-testid="profile-topk" data-col-name={name}>
      <div
        className="profile-topk-chart"
        data-testid="profile-topk-chart"
        role="img"
        aria-label={topKChartLabel(name, topK, distinctCount)}
      >
        <p className="profile-topk-caption" data-testid="profile-topk-caption">
          Top {bars.length} of {distinctCount} distinct non-null values
        </p>
      </div>
      <ul className="profile-topk-list" data-testid="profile-topk-list">
        {bars.map((bar) => (
          <li
            key={bar.value}
            className="profile-topk-row"
            data-testid="profile-topk-row"
            data-topk-value={bar.value}
          >
            <button
              type="button"
              className="profile-filter-button profile-topk-filter"
              data-testid="profile-topk-filter"
              data-topk-value={bar.value}
              disabled={filterPending}
              aria-label={`Filter ${name} to ${bar.value}`}
              onClick={() => {
                onFilterValue(name, bar.value)
              }}
            >
              <span className="profile-topk-value" data-testid="profile-topk-value">
                {bar.value}
              </span>
              <span className="profile-topk-track" aria-hidden="true">
                <svg
                  className="profile-topk-bar-svg"
                  viewBox="0 0 100 10"
                  preserveAspectRatio="none"
                >
                  <rect
                    className="profile-topk-bar"
                    data-testid="profile-topk-bar"
                    data-bar-fraction={bar.fraction}
                    x={0}
                    y={0}
                    width={bar.fraction * 100}
                    height={10}
                  >
                    <title>{`${bar.value}: ${String(bar.count)}`}</title>
                  </rect>
                </svg>
              </span>
              <span className="profile-topk-count" data-testid="profile-topk-count">
                {bar.count}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** One profiled column: identity, kind badge, shared counts, kind-specific display. */
function ProfileColumnView({
  column,
  filterPending,
  onFilterValue,
  onFilterNull,
}: {
  column: EngineProfileColumn
  filterPending: boolean
  onFilterValue: (column: string, value: string) => void
  onFilterNull: (column: string) => void
}) {
  return (
    <li
      className="profile-column"
      data-testid="profile-column"
      data-col-name={column.name}
      data-col-kind={column.kind}
    >
      <span className="profile-col-name" data-testid="profile-col-name">
        {column.name}
      </span>
      <span className="profile-badge" data-testid="profile-col-type">
        {column.type}
      </span>
      <span className="profile-badge profile-badge-kind" data-testid="profile-col-kind">
        {column.kind}
      </span>
      <dl className="profile-stats" data-testid="profile-stats">
        <div className="profile-stat" data-testid="profile-stat-row">
          <dt>Nulls</dt>
          <dd>
            {/* ug-16: the null count is a real control — it filters the grid
                to this column's NULL rows through the same bridge as top-k. */}
            <button
              type="button"
              className="profile-filter-button"
              data-testid="profile-null-count"
              disabled={filterPending}
              aria-label={`Filter ${column.name} where null`}
              onClick={() => {
                onFilterNull(column.name)
              }}
            >
              {column.nullCount}
            </button>
          </dd>
        </div>
        <div className="profile-stat" data-testid="profile-stat-row">
          <dt>Distinct</dt>
          <dd data-testid="profile-distinct-count">{column.distinctCount}</dd>
        </div>
        {column.numeric !== undefined && <NumericStats stats={column.numeric} />}
      </dl>
      {/* `other` columns stop here by design: the degraded fields only. */}
      {column.numeric !== undefined && (
        <QuantileStripChart name={column.name} stats={column.numeric} />
      )}
      {column.categorical !== undefined && (
        <TopKChart
          name={column.name}
          topK={column.categorical.topK}
          distinctCount={column.distinctCount}
          filterPending={filterPending}
          onFilterValue={onFilterValue}
        />
      )}
    </li>
  )
}

/**
 * The other view's trigger: its accessible name states the view the click will
 * describe, so the control can never be mistaken for a "refresh these numbers"
 * affordance (R-16's rule, kept by R-7).
 */
function OtherViewButton({
  view,
  onRun,
}: {
  view: ProfileView
  onRun: (view: ProfileView) => void
}) {
  return (
    <button
      type="button"
      className="profile-run"
      data-testid="profile-run-other"
      onClick={() => {
        onRun(view)
      }}
    >
      {view === 'opened'
        ? 'Compute for the file as opened'
        : 'Compute for the current dataset view'}
    </button>
  )
}

function ProfileTable({
  profile,
  filterPending,
  onFilterValue,
  onFilterNull,
}: {
  profile: ProfileData
  filterPending: boolean
  onFilterValue: (column: string, value: string) => void
  onFilterNull: (column: string) => void
}) {
  return (
    <>
      <p className="profile-rowcount" data-testid="profile-rowcount">
        <span data-testid="profile-rowcount-value">{profile.rowCount}</span> rows ·{' '}
        {profile.columns.length} columns
      </p>
      <ul className="profile-columns" data-testid="profile-columns">
        {profile.columns.map((column) => (
          <ProfileColumnView
            key={column.name}
            column={column}
            filterPending={filterPending}
            onFilterValue={onFilterValue}
            onFilterNull={onFilterNull}
          />
        ))}
      </ul>
    </>
  )
}

/**
 * Disclosure panel. Slice 2 (q-15) starts it COLLAPSED so the two-pane tool
 * pane opens with exactly one tool section expanded (Schema — the spec §3
 * "one section expanded at a time by default" discipline); the profile itself
 * only runs when the user triggers it — it is the one op that can take tens of
 * seconds on multi-GB files.
 */
import { useTelemetry } from '../telemetry/TelemetryContext'
import { durationSince, profileOutcome } from '../telemetry/emit'

export function ProfilePanel({
  handle,
  stagedCount,
  onFilterValue,
  onFilterNull,
  filterRefusal,
  filterError,
  filterRecovery = null,
  onFilterRecover,
  filterPending,
  onClearFilterFeedback,
  overlayRef,
}: ProfilePanelProps) {
  const telemetry = useTelemetry()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<ProfileState>({ kind: 'idle' })
  /**
   * The view the next run describes. R-7/ADR 0012: the **current (edited)
   * dataset view** is the default, because that is the view the user is
   * working on; the file as opened stays one click away and is always named.
   */
  const [selection, setSelection] = useState<ProfileView>('current')
  const guard = useRef(new RunGuard())
  const lastTableId = useRef<string | null>(null)
  const startedAtRef = useRef<number | null>(null)

  /**
   * Defensive second layer only: today the App phase machine unmounts this
   * panel during `ready → opening → ready`, so while a profile is in flight
   * this effect cannot fire — the remount is what actually protects (see
   * the "Guarded delivery" note above). Should the panel ever be kept
   * mounted across a re-open, a handle change invalidates the in-flight
   * run's generation token (the guard then discards the previous table's
   * late result when it arrives) and drops any stale display. The abandoned
   * op still occupies the engine FIFO until it completes — same honest
   * UI-level-abandonment semantics as the SQL pane's cancel (no op
   * interrupt exists; m2-7 territory).
   */
  useEffect(() => {
    if (lastTableId.current === handle.id) return
    lastTableId.current = handle.id
    guard.current.invalidate()
    setState({ kind: 'idle' })
  }, [handle.id])

  /**
   * Run one profile for the requested view (R-7).
   *
   * The view decision is made **once, at run time** and frozen into the
   * result's stamp, so an edit staged afterwards cannot relabel numbers that
   * describe an earlier state (and nothing recomputes on its own):
   *
   * - `opened` → the engine's base `profile(handle)` op, byte-identical to the
   *   pre-R-7 request.
   * - `current` with staged operations → the composed effective relation, read
   *   through the existing `engine/query` op on the query lane (the engine's
   *   own composers; see `current-view-profile.ts`). The overlay is read from
   *   the synchronous ref *here*, so the run profiles the view the grid shows.
   * - `current` with no staged operations → the current view *is* the file, so
   *   the base op runs; sending an empty overlay through the composer would
   *   spend a scan to prove an identity.
   * - `current` with no overlay available (fail soft) → the base op runs and
   *   the stamp records the fallback, which the label/note disclose. The panel
   *   never shows nothing and never shows base numbers under a current label.
   */
  const runProfile = (view: ProfileView): void => {
    if (state.kind === 'running') return
    // ug-16: another profile run clears the click-to-act feedback (design §4.2).
    onClearFilterFeedback()
    startedAtRef.current = Date.now()
    setSelection(view)
    const overlay = overlayRef.current
    // The overlay is only *needed* when operations are staged: with none, the
    // current view IS the file, so the base op answers the same question.
    const needsOverlay = view === 'current' && stagedCount > 0
    const useOverlay = needsOverlay && overlay !== null
    const fellBackToOpened = needsOverlay && overlay === null
    const request: ProfileRunRequest = { view, stagedCount }
    const stamp: ProfileStamp = {
      // A fallback describes the file; otherwise the stamp names the view the
      // run was asked for (with no staged operations those views are equal).
      view: fellBackToOpened ? 'opened' : view,
      stagedCount,
      fellBackToOpened,
    }
    setState(reduceProfileState(state, { type: 'started', request }))
    const run =
      useOverlay && overlay !== null
        ? loadCurrentViewProfile(handle, overlay, (sql) =>
            engineClient.query(sql).then((result) => result.batch),
          )
        : engineClient.profile(handle)
    runGuarded(guard.current, run, {
      onResult: (profile) => {
        setState((current) => reduceProfileState(current, { type: 'succeeded', profile, stamp }))
        // `profile_run` (design §2/Appendix C): column-count/duration buckets
        // and outcome only — no column names, statistics or view (ADR 0025).
        telemetry.emit('profile_run', {
          column_count_bucket: bucketColumnCount(profile.columns.length),
          duration_bucket: durationSince(startedAtRef.current ?? Date.now()),
          outcome: profileOutcome('done'),
        })
      },
      onError: (cause: unknown) => {
        setState((current) =>
          reduceProfileState(current, {
            type: 'failed',
            message: errorMessage(cause),
            request,
          }),
        )
        telemetry.emit('profile_run', {
          column_count_bucket: 'zero',
          duration_bucket: durationSince(startedAtRef.current ?? Date.now()),
          outcome: profileOutcome('error'),
        })
      },
    })
  }

  /**
   * The one labeling contract (R-7): `shown` is the stamp of the numbers on
   * screen (never live history); `selection` is what the next run would
   * describe. Both sentences are plain text (ADR 0025: no values, no names).
   */
  const shown: ProfileShownView | null = state.kind === 'done' ? state.stamp : null
  const labelCopy = profileLabelCopy({ shown, next: selection, stagedCount })
  /**
   * The other view is reachable exactly when the two views can differ — i.e.
   * while staged operations are active. With none, the current view *is* the
   * file, so a second control would be a duplicate, not a distinction.
   */
  const described: ProfileView = shown === null ? selection : shown.view
  const canChooseView = stagedCount > 0
  const alternateView: ProfileView | null = canChooseView ? otherView(described) : null

  return (
    <section
      className="profile"
      data-testid="profile-section"
      aria-label="Column profile"
      data-state={state.kind}
    >
      <h2 className="visually-hidden">Profile</h2>
      <button
        type="button"
        className="profile-panel-toggle"
        data-testid="profile-toggle"
        aria-expanded={open}
        aria-controls="profile-panel"
        onClick={() => {
          setOpen((previous) => !previous)
        }}
      >
        <span className="schema-struct-marker" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        Profile
      </button>
      {open && (
        /* q-3 (pt0-4 residue): the outer `<section aria-label="Column profile">`
           is the panel landmark; this inner results region must have a distinct
           name or axe `landmark-unique` fires (two regions with the same
           role/name). */
        <div
          id="profile-panel"
          className="profile-panel"
          data-testid="profile-panel"
          role="region"
          aria-label="Column profile results"
        >
          {/* R-7: one labeling contract, state-independent. The label names
              the view the numbers on screen describe (or the view the next run
              will describe, while there are none); the note states the staged
              changes relative to those numbers and discloses an
              overlay-unavailable fallback. Never both at once, never a
              freshness/staleness claim, never a refresh-for-edits control. */}
          <p className="profile-standing-hint" data-testid="profile-standing-hint">
            {labelCopy.label}
          </p>
          {labelCopy.note !== null && (
            <p className="profile-staged-note" data-testid="profile-staged-note">
              {labelCopy.note}
            </p>
          )}
          {/* ug-16 click-to-act feedback. Both slots are additive: they never
              replace the R-16 hint/note above, and they are text-only. The
              refusal slot is value-free (renamed/unresolved/builder rejection
              copy — column names are schema, never cell values; ADR 0025);
              the engine-rejection slot keeps the existing framed `filter`
              error copy after a rollback. */}
          {filterRefusal !== null && (
            <p
              className="profile-filter-refusal"
              role="status"
              data-testid="profile-filter-refusal"
            >
              {filterRefusal}
            </p>
          )}
          {filterError !== null && (
            <p className="profile-filter-error" role="alert" data-testid="profile-filter-error">
              {filterError}
            </p>
          )}
          {/* C02 parity (A3): the phase's one recovery control, beside the
              alert and using the filter bar's exact elements and classes
              (`filter-error-retry` / `filter-error-clear`) — the same
              semantics, dispatched by App under `applyProfileFilter`'s
              attempt/session/model guards. Disabled while an apply is in
              flight, like every other filter-affording control here. */}
          {filterRecovery?.kind === 'retry' && (
            <button
              type="button"
              className="filter-error-retry"
              data-testid="profile-filter-error-retry"
              disabled={filterPending}
              onClick={() => {
                onFilterRecover?.({ kind: 'retry' })
              }}
            >
              Retry
            </button>
          )}
          {filterRecovery?.kind === 'clear' && (
            <button
              type="button"
              className="filter-error-clear"
              data-testid="profile-filter-error-clear"
              disabled={filterPending}
              onClick={() => {
                onFilterRecover?.({ kind: 'clear' })
              }}
            >
              Clear filters
            </button>
          )}
          {state.kind === 'idle' && (
            <>
              <p className="profile-hint" data-testid="profile-hint">
                Compute per-column statistics for table{' '}
                <code data-testid="profile-table-id">{handle.id}</code> — null and distinct counts,
                numeric stats with quantiles, categorical top-k. The profile runs on the engine and
                shares its queue with grid windows and SQL queries, so it can take a while on large
                files.
              </p>
              <button
                type="button"
                className="profile-run"
                data-testid="profile-run"
                onClick={() => {
                  runProfile(selection)
                }}
              >
                Compute profile
              </button>
              {/* The other view, offered only while it can differ (staged ops). */}
              {alternateView !== null && (
                <OtherViewButton view={alternateView} onRun={runProfile} />
              )}
            </>
          )}
          {state.kind === 'running' && (
            <p className="profile-running" role="status" data-testid="profile-running">
              Profiling table <code>{handle.id}</code>… the profile may be queued behind an
              in-flight engine operation and scans the whole dataset view — this can take seconds on
              large tables.
            </p>
          )}
          {state.kind === 'error' && (
            <>
              <p className="profile-error" role="alert" data-testid="profile-error">
                {state.message}
              </p>
              <button
                type="button"
                className="profile-run"
                data-testid="profile-retry"
                onClick={() => {
                  runProfile(state.request.view)
                }}
              >
                Retry
              </button>
            </>
          )}
          {state.kind === 'done' && (
            <>
              <ProfileTable
                profile={state.profile}
                filterPending={filterPending}
                onFilterValue={onFilterValue}
                onFilterNull={onFilterNull}
              />
              {/* The other view stays reachable from the results, labelled by
                  the view it will describe. */}
              {alternateView !== null && (
                <OtherViewButton view={alternateView} onRun={runProfile} />
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
