# Web audit follow-up — execution record (2026-12-05)

**Status:** every selected row is closed or explicitly deferred by the
maintainer. This record supplements the
[pickup and dispatch queue](20261205-web-audit-pickup.md); accepted ADRs and
the existing roadmap still take precedence. No human usability evidence or
wider browser-support claim was produced.

## Closed in this checkout

| Row                           | Commit(s)            | Outcome                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **WA-02a**                    | `0e8a4ec`            | Restored both isolated browser recovery scenarios with visible task controls; portable launcher builds the real App to a caller-owned/unique output and runs zero retries. Reviewer `VERDICT: approve` after full gates and mutation drills.                                                                                               |
| **WA-02b**                    | `2c04ee2`            | CI step invokes the launcher after stock e2e; assurance runner matrix now separates discovery from invocation and records prerequisites. Configured telemetry/Help lane and root e2e discovery unchanged. Reviewer `VERDICT: approve`; green run 2 pass / 0 retry, red setup mutation failed through the exact CI command.                 |
| **WA-05 (fixture lane only)** | `a6ec3a5`, `80c9597` | Deterministic R-19 generator adds 50k-row orders fact, 12-row dimension, JSONL sibling, J2 contract/dataset and J3 A/B pair; manifest `files` stays bidirectional for Parquet, `sidecarFiles` + `check-sidecars.mjs` cover the CSV/JSONL/YAML bytes. Reviewer first found a real sidecar-coverage gap, then `VERDICT: approve` on the fix. |
| **WA-04 (study only)**        | `9c26f7c`            | [Measured study](../../reviews/2026-12-05-wa04-narrow-layout-csv-study.md): six viewport/zoom cells × two schemes, six CSV-review cells and five extra fixture shapes. Recommendation stays a proposal; no runtime patch, no human-usability claim. Reviewer `VERDICT: approve`.                                                           |
| **WA-01**                     | `2292274`            | Best-effort native `beforeunload` warning from `hasAppliedChanges` only; no warning for drafts/no-ops/undo-to-zero; no disposal on cancellable unload or persisted `pagehide`; terminal `pagehide` disposes once. Chromium Stay/Leave/clean cases pass. Reviewer `VERDICT: approve` after stale-build attribution.                         |
| **WA-03 (parts 1–2)**         | `3a4324d`            | Exact approved Record hint copy and 1-based editor `aria-label` matching the gutter; Inspect affordance deferred. Reviewer `VERDICT: approve` after verifying the budget-driven pagehide handler equivalence.                                                                                                                              |
| **WA-04 CSV reorder**         | `a89f97d`            | Reorder-only: sample evidence and inferred options precede advanced reader settings; all copy, preview/adoption gating, sample scope and engine calls unchanged. Reviewer `VERDICT: approve`.                                                                                                                                              |
| **WA-06**                     | `387ebc7`            | Exact scope labels beside SQL, Profile, Compare, Validation and Export results; no query, computation, filter or delivery change. Reviewer `VERDICT: approve`.                                                                                                                                                                             |
| **WA-07 (approved subset)**   | `acef9f2`            | Ready-state drop notice “Use Open a data file… to replace the current dataset” with idle-only ingress unchanged; static original favicon served 200. Reviewer `VERDICT: approve`.                                                                                                                                                          |

## Final merged verification

- Baseline `f088dd5`; Node 24.13.0, pnpm 11.26.0, DuckDB CLI v1.5.5
  (`/tmp/duckdb`). Browser work used unused, per-checkout ports; no server was
  reused from another session.
- On the final tree: `format:check`, `lint`, `typecheck` (20/20), `test`
  (304 files / 4813 tests), `test:coverage`
  (86.37 / 81.70 / 87.92 / 87.85), `build` (12/12), `budgets:check` (all five
  hold; static-entry 1,048,856 B of 1,048,919 B), `docs:links:check` (213
  files), `current-state:check` (107 assertions), `adr:index:check` (54
  records) and `assurance-map:check` (46 paths) are all green.
- Final stock `pnpm test:e2e`: **308 passed, 1 skipped, 0 failed**. An earlier
  in-thread run had a transient `grid-row-range.spec.ts:106` DuckDB CLI
  internal error; it reproduced once at clean baseline `f088dd5` and passed
  8/8 isolated and in the final merged run. It was never weakened or removed.
- Focused recovery runner remains 2 pass / 0 retry / 0 skip through the CI
  entrypoint. WA-01/03/04/06/07 each passed their focused browser subsets and
  a load-bearing mutation drill; mutants were restored byte-for-byte and
  rebuilt before browser reruns.
- Regenerating `fixtures/parquet/generate.sh` twice produced byte-identical
  artefacts and manifest. J2 CLI validation reports exactly one failing scalar
  rule (`columns[0].min`, row `base:1`, value `-5`); J3 `diff --key order_id`
  reports added=1, removed=1, changed=1. Sidecar tampering is caught by the
  checker and by CI's zero-drift regeneration.
- Stale hashed chunks in `apps/web/dist` can inflate `lazy-chunk` after
  mutation rebuilds; every recorded budget result above was taken after a
  clean web build. No budget cap was raised.

## Maintainer decisions applied

1. **WA-01 = option A** — narrow applied-history predicate, no persistence or
   custom modal, terminal-only once disposal.
2. **WA-03** — approved hint copy and 1-based editor labels; Inspect affordance
   deferred.
3. **WA-04 CSV runtime = reorder only** — existing strings preserved; no new
   copy or reader-semantic change.
4. **WA-05 web slices deferred** — no reader diagnostics or CSV example action.
5. **WA-06** — all four proposed labels approved verbatim; guided onboarding
   remains deferred.
6. **WA-07** — ready-drop notice and static favicon approved; non-Chromium
   smoke lane and R-21 deferred.

## Carriers and limits

- `docs/product/14-web-interface-followup-spec.md` still contains the older
  “Profile remains File as opened” cell; correcting it is the document owner's
  separate task. WA-06 follows the recorded R-7 current-view reading.
- D-05 CDN autoload remains selected. The R-19 fixtures are synthetic study
  inputs, not an offline guarantee or a shipped demo.
- WF-09 remains blocked; no pane/centre/SQL-width redesign was attempted.
- R-21 still needs human recruitment, compensation and moderation. J2/J3
  fixtures are now ready for that session.
- The three uncommitted handoff documents from the previous thread and
  `docs/process/handoff.md` remain in the working tree; only new row artefacts
  were committed.
