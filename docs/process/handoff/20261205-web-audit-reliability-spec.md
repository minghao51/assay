# Web audit reliability follow-up — WA-01 and WA-02

**Status:** proposed implementation contracts, not selected or implemented. Start with the
[pickup](20261205-web-audit-pickup.md). These are two separately reviewable changes. The audited
revision is `f088dd5`; line numbers from the audit are evidence, not stable anchors.

## WA-01 — Warn before leaving a session with applied edits

### Problem and decision to confirm

**Observed:** on the built web app in Chromium, stage a cell edit, confirm `1 staged operation`,
then reload. No native prompt appeared and the app returned to `No file open`. The normal
in-app **Open a data file…** flow _does_ guard replacement of a dirty session. The source file was
never overwritten; the lost work was the in-memory overlay/history. The synthetic before/after
screenshots in the audit bundle are `12-before-reload.png` and `13-after-reload.png`.

**Select before implementation:** a **best-effort native browser warning**, only for applied
session changes. It does not persist any data, does not guarantee a prompt on every client, and
does not replace in-app safeguards. This is consistent with the
[WF-06 no-beforeunload/autosave guarantee](../../product/14-web-interface-followup-spec.md#45-wf-0506--replacement-safety-design-before-runtime)
only if copy avoids promising browser behavior. Check the accepted session/lifecycle design before
coding, including [ADR 0047](../../adr/0047-web-session-replacement-retains-retired-tables.md)'s
worker-owned lifetime. If this needs a new durable decision, stop and obtain it first. Do not add a
custom unload modal, navigate automatically, prompt on all navigation, or save files/overlays/handles
to storage.

### Proposed behavior contract

1. Use the same meaning of applied work as the replacement guard:
   [`hasAppliedChanges`](../../../apps/web/src/edit/session.ts) over the active history prefix.
   Do not reimplement it as cursor, entry count, `activeOps().length`, overlay revision, or
   displayed staged count: those differ for no-ops and undo. Read committed state in time for a
   user's immediate navigation after an acknowledged edit. Choose the hook/ref seam after reading
   the current `useEditingSession` ownership, not by introducing another editing store.
2. With applied changes, request the native warning on `beforeunload`, using the browser-supported
   cancellation contract. Attach the prompt listener only while dirty where safely possible;
   remove it for clean state and on teardown. Do not depend on a custom string, on async work in
   the handler, or on Playwright's default dialog auto-dismiss behavior. Browsers may require a
   prior interaction or omit this event entirely (especially mobile).
3. **Do not dispose the engine on the cancellable event.** A cancelled unload does not leave the
   document. Request disposal once at a confirmed terminal lifecycle event, preserving idempotence.
   Review the existing `pagehide` listener and `PageTransitionEvent.persisted`: a cached page that
   can resume must not come back with a disposed engine. Prefer preserving the live session for a
   persisted transition; if worker/cache behavior cannot honor this, stop and propose a separately
   reviewed restore/recovery contract. Do not claim the page always enters BFCache. Keep the
   independent telemetry `pagehide` flush unchanged.
4. Session rows, filters, history, and focus should still work after **Stay**. **Leave** may discard
   in-memory work and start a fresh session by design. Successful export does not clear live edits
   or certify that a fallback download reached disk. Leave existing picker, copy-export, undo/redo,
   error recovery, and telemetry contracts unchanged.
5. Drafts that have not been applied (editor text, filter/SQL input), a first in-flight edit with no
   applied history yet, and unsaved contracts/reports are outside the proposed warning predicate.
   Do not commit/cancel a draft to force it into the predicate. If broader protection is desired,
   take an explicit draft/busy policy decision first. An old applied edit still warrants the warning
   while another operation runs.

| Setup                                                                                     | Required outcome                                                                                                                          |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Clean, rejected-only, logged no-op-only, or undo-to-zero with a redo tail                 | No dirty warning.                                                                                                                         |
| Settled edit or redo reinstates an applied outcome; edit A→B→A is still logged as applied | Eligible for a native warning.                                                                                                            |
| Successful export with staged operations still active                                     | Still eligible; unchanged source and live history semantics.                                                                              |
| Dirty warning dismissed                                                                   | Original dataset/history live; subsequent grid operation and undo work; no engine disposal.                                               |
| Dirty warning accepted                                                                    | Fresh session after a real reload; no change to the source.                                                                               |
| Confirmed non-persisted leave / repeated terminal notifications                           | At most one engine disposal, as before.                                                                                                   |
| Persisted `pagehide` then restore                                                         | No destructive disposal of the cached session; confirm on a supported browser where reproducible, and pin the event branch in unit tests. |

### Scope, tests and review

- Read [`App.tsx`](../../../apps/web/src/App.tsx), [`replace/gate.ts`](../../../apps/web/src/replace/gate.ts),
  [`edit/session.ts`](../../../apps/web/src/edit/session.ts),
  [`useEditingSession.ts`](../../../apps/web/src/sessions/useEditingSession.ts),
  [`App.lifecycle.test.tsx`](../../../apps/web/src/App.lifecycle.test.tsx), and
  [`replace-guard.spec.ts`](../../../tests/e2e/replace-guard.spec.ts). Scope: App lifecycle/edit-state
  read seam and focused web tests/changeset. No new package API, disposal operation, telemetry event,
  persistent data, export behavior, or VS Code change. Serialize with R-14 and any other web writer.
- Replace the obsolete **event expectation** in the AR-W5 lifecycle pin: synthetic cancellable
  `beforeunload` does not dispose, confirmed terminal `pagehide` does and is idempotent. Exercise
  clean and dirty paths, persisted transition, and listener cleanup. Do not weaken the once-only pin.
- Add a real browser test with a trusted UI gesture to stage the edit. Arm an explicit `beforeunload`
  dialog handler before reload. In separate paths dismiss it and verify the worker can serve a new
  grid action, then accept it and verify the empty shell; also check clean reload without a prompt.
  Await the dialog/state transitions rather than sleeping, relying on implicit auto-dismiss, or
  matching browser-native wording. Existing replacement/export/undo journeys must remain green.
- Reviewer mutation: disable the warning and show the dirty browser case fails; reintroduce disposal
  on cancellable unload and show Stay or the lifecycle test fails. Rebuild before browser mutation
  tests, revert mutants, and run the full gates in the pickup. If a bundle budget moves, report the
  attribution; do not raise a ceiling to make this slice green.

## WA-02 — Restore and gate the isolated browser panel-recovery proof

### Observed failures and scope

The assurance map documents a recovery command, but it previews a custom output that ordinary
`pnpm build` does not produce. After explicitly making that output, **both cases** (Filters and
History) failed inside the initial helper in
[`panel-recovery.spec.ts`](../../../tests/visual/panel-recovery.spec.ts): Editing exists in the DOM
but is hidden under the desktop Explore task. The shorter diagnostic run used `--timeout=7000` only
to collect both failures; the Filters case also failed at the normal 30-second cap. This is **not**
evidence that the app's actual recovery is broken; no crash assertion was reached. The root E2E
runner discovers `tests/e2e`, not this harness; the configured telemetry CI step runs its own config.

Split delivery into **WA-02a** (harness/setup/portable command), then **WA-02b** (CI wiring and
assurance docs, orchestrator-owned shared files). No production behavior or package dependency is
needed for the setup fix. If valid UI navigation reaches a new runtime failure, report that
separately with reproducible evidence; do not absorb a production fix into this test/CI task.

### WA-02a — Harness acceptance

1. Stage edits under **Change** via real task controls. Return to **Explore** before the Filters fault;
   stay under **Change** for History. Reveal the target through the intended UI. A CSS-hidden
   History counter is not a visible continuity assertion while Explore is active: check visible grid
   or context state during recovery and inspect History again under Change. Preserve the original
   two staged row inserts, not just `ready` or a generic unchanged label.
2. Preserve both scenarios and the real App, ErrorBoundary, grid and worker. A panel fault shows the
   local fallback, not a whole-app restart; fallback owns focus; keyboard Close restores section-link
   focus; reopen reveals the same fallback without rerunning; explicit keyboard Retry restores the
   panel; staged edits and a usable grid survive. History and Filters must remain distinct coverage
   (managed section versus inner disclosure). Keep harness fault details out of user-visible text.
3. Preserve non-local request blocking, synthetic CSV fixture and harness-only injection. No force
   clicks, hidden control activation, arbitrary sleeps, blanket retry/timeout expansion, source pins
   removed for convenience, or production environment switches that arm fault injection.
4. Provide one documented clean-checkout entrypoint that first runs or explicitly consumes the
   standard build prerequisites, builds the **isolated** Vite web artifact to a caller-owned or unique
   temporary output, and invokes the matching Playwright runner. Support port overrides; leave
   regular `apps/web/dist` intact; avoid a hard-coded historical worker directory. Check that a
   missing/incorrect configured output fails quickly and that cleanup only touches owned assets.
   Prefer a test-local launcher; any new root package script/config belongs in the orchestrator's
   separate shared-file diff.

For a repro before the new entrypoint exists (standard workspace build and Chromium already
available; run in a reserved checkout with free ports):

```bash
scratch=$(mktemp -d)
export ASSAY_PANEL_RECOVERY_OUT_DIR="$scratch/dist"
export ASSAY_E2E_PORT_WEB=4473 ASSAY_E2E_PORT_ENGINE=4479 ASSAY_E2E_PORT_DS=4480
pnpm --filter @assay/web exec vite build --config ../../tests/visual/vite.panel-recovery.config.ts
pnpm exec playwright test -c tests/visual/playwright.panel-recovery.config.ts \
  --retries=0 --output="$scratch/results"
```

Keep the output path in the returned evidence and remove only the owned scratch directory when
finished. Source paths:
[`playwright.panel-recovery.config.ts`](../../../tests/visual/playwright.panel-recovery.config.ts),
[`vite.panel-recovery.config.ts`](../../../tests/visual/vite.panel-recovery.config.ts), and
[`panel-recovery.spec.ts`](../../../tests/visual/panel-recovery.spec.ts).

### WA-02b — CI and closure

- Wire the new entrypoint into an existing browser lane with its stock build/Chromium prerequisites
  or an explicitly approved dedicated step. Do not replace or alter the configured telemetry/Help
  runner or broaden root E2E discovery. Keep recovery independent of configured collector assets.
- Update the [assurance runner matrix](../../engineering/11-assurance-coverage-map.md#3-runner-matrix)
  to distinguish “runner discovers these tests” from “this CI step invokes the runner” and record the
  exact command/prerequisites. `assurance-map:check` alone does not prove invocation or assertions.
- Done when a clean build runs both scenarios (2 pass, 0 skip/retry), a setup-only mutation fails at
  the hidden-control boundary, and a targeted faulty recovery behavior gets caught after injection.
  Confirm the CI entrypoint actually runs both cases and fails on a red run. Record the independent
  review verdict and CI evidence, not just workflow syntax or a local pass.
- Follow-on assurance, not bundled: explicitly require the same pinned `DUCKDB` binary that tests
  resolve, record version and required-suite skip count, and fail when a required native agreement
  suite is skipped. Existing installer and declared optional perf skips are not an observed failure;
  this hardens against a future false-green. Do not introduce a blanket no-skips rule for intentionally
  opt-in benchmark lanes.
