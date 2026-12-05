# Web audit follow-up — execution record (2026-12-05)

**Status:** four dispatchable rows are closed; the rest are **blocked on the
maintainer selections below**, not merely unstarted. This record supplements
the [pickup and dispatch queue](20261205-web-audit-pickup.md); accepted ADRs
and the existing roadmap still take precedence. No human usability evidence or
wider browser-support claim was produced.

## Closed in this checkout

| Row                           | Commit               | Outcome                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **WA-02a**                    | `0e8a4ec`            | Restored both isolated browser recovery scenarios with visible task controls; portable launcher builds the real App to a caller-owned/unique output and runs zero retries. Reviewer `VERDICT: approve` after full gates and mutation drills.                                                                                               |
| **WA-02b**                    | `2c04ee2`            | CI step invokes the launcher after stock e2e; assurance runner matrix now separates discovery from invocation and records prerequisites. Configured telemetry/Help lane and root e2e discovery unchanged. Reviewer `VERDICT: approve`; green run 2 pass / 0 retry, red setup mutation failed through the exact CI command.                 |
| **WA-05 (fixture lane only)** | `a6ec3a5`, `80c9597` | Deterministic R-19 generator adds 50k-row orders fact, 12-row dimension, JSONL sibling, J2 contract/dataset and J3 A/B pair; manifest `files` stays bidirectional for Parquet, `sidecarFiles` + `check-sidecars.mjs` cover the CSV/JSONL/YAML bytes. Reviewer first found a real sidecar-coverage gap, then `VERDICT: approve` on the fix. |
| **WA-04 (study only)**        | `9c26f7c`            | [Measured study](../../reviews/2026-12-05-wa04-narrow-layout-csv-study.md): six viewport/zoom cells × two schemes, six CSV-review cells and five extra fixture shapes. Recommendation stays a proposal; no runtime patch, no human-usability claim. Reviewer `VERDICT: approve`.                                                           |

## Verification carried forward

- Baseline `f088dd5`; Node 24.13.0, pnpm 11.26.0, DuckDB CLI v1.5.5
  (`/tmp/duckdb`). Ports were overridden per checkout; no server was reused
  from another session.
- Final gates on the closed rows: `format:check`, `lint`, `typecheck` (20/20),
  `test` (304 files / 4812 tests), `build` (12/12), `budgets:check` (5 budgets),
  `docs:links:check`, `current-state:check`, `adr:index:check`,
  `assurance-map:check` all green. Coverage in the WA-02a round:
  86.37 / 81.70 / 87.94 / 87.85.
- Stock `pnpm test:e2e` is **red locally**: 300 passed, 1 skipped, 1 failed at
  `tests/e2e/grid-row-range.spec.ts:106` (`no visible rows in the grid
viewport`). The identical failure reproduces in a clean detached worktree at
  `f088dd5`, so it is a pre-existing baseline failure, not caused by these
  rows. Do not delete or weaken it; attribute and investigate separately.
- Regenerating `fixtures/parquet/generate.sh` twice produced byte-identical
  artefacts and manifest. J2 CLI validation reports exactly one failing scalar
  rule (`columns[0].min`, row `base:1`, value `-5`); J3 `diff --key order_id`
  reports added=1, removed=1, changed=1. Sidecar tampering is caught by the
  checker and by CI's zero-drift regeneration.
- The three uncommitted handoff documents from the previous thread
  (`20261205-web-audit-pickup.md`, `-reliability-spec.md`, `-ux-spec.md`) and
  `docs/process/handoff.md` were left in the working tree; only new row
  artefacts were committed.

## Maintainer selections still required before any further code

1. **WA-01** — Confirm the proposed policy exactly: best-effort native
   `beforeunload` warning from `hasAppliedChanges` only; drafts/busy/no-ops
   excluded; no disposal on a cancellable unload; dispose once only on a
   confirmed non-persisted `pagehide`, preserving a persisted page. Without
   this, the dirty-session loss remains unfixed by design.
2. **WA-03** — Approve exact Record-hint copy: “Select a row to inspect it here
   — press Enter from row focus; in an editable cell, Enter opens the editor.”
   Approve the 1-based editor `aria-label` matching the gutter. Choose the
   optional Inspect affordance: **defer** / grid gutter / task-nav control.
3. **WA-04 CSV runtime** — Approve or defer the sample-first dialog reorder.
   The study recommends it, but it needs separate copy approval and must keep
   non-adopting preview, `adoptable` gating and sample scope unchanged.
4. **WA-05 web slices** — Approve or defer reader diagnostics and the
   deliberate “Try the CSV example” action. D-05 remains selected; no offline
   guarantee and no generic-failure fallback.
5. **WA-06** — Approve exact labels: SQL “Original file — edits not applied”;
   Profile “Current edited dataset”; Compare “Original schema; current rows”;
   Validation/Export “Whole edited dataset — filters not applied”. Guided
   onboarding stays deferred until after R-19.
6. **WA-07** — Approve the safe ready-drop notice “Use Open a data file… to
   replace the current dataset”, a static favicon, and a non-Chromium CI smoke
   lane. Route drops through the replacement guard needs a **separate** WF-05/06
   ingress decision. R-21 itself requires human recruitment and moderation.

## Next dispatch order

- After WA-01's selections: implement WA-01 as the single web writer, serialize
  with R-14, then WA-03 parts 1–2 if copy is approved.
- WA-06 labels and WA-07 notice/favicon are independent copy/assets once
  approved; the smoke lane is CI-owned and must not weaken Chromium gates.
- R-21 remains a human track; the J2/J3 fixtures are now ready for it.
