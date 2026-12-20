# Next thread — Assay web audit follow-up

**Execution status:** WA-02a, WA-02b, the WA-05 fixture lane and the WA-04
study are closed; the remaining rows need maintainer selections recorded in the
[execution record](20261205-web-audit-execution.md).

**Audit baseline:** `f088dd5`. **Handoff status:** evidence and proposed next work only; no task
claimed, runtime shipped, release authorized, or existing decision reopened by this document.
Read [the existing pickup](20261205-next-agent.md) for upstream state and
[the operating model](operating-model.md) before assigning a row. The repo's original roadmap,
accepted ADRs and recorded maintainer selections take precedence.

## Start here

The lowest-risk first assignment is **WA-02a (browser recovery harness)**. The failure is verified,
its repair can stay out of production code, and it restores a missing proof before future web
changes. Then integrate **WA-02b** through the repo's shared-file/review process. In parallel with
planning, ask the maintainer to select the **WA-01** warning policy; the loss of staged work is the
most consequential user-facing finding. Neither initiative displaces the already-decided
[R-14 bounded waits](20261122-h2-technical-carry-briefs.md#r-14--u-1-revisit-with-r-9) or authorizes
a second writer in `apps/web`.

- [Reliability specification: WA-01, WA-02](20261205-web-audit-reliability-spec.md)
- [UX and study specification: WA-03 through WA-07](20261205-web-audit-ux-spec.md)

## Dispatch queue

| Task                                            | Scope / done when                                                                                                                                                                                                                                       | Status / dependencies                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **WA-02a — Recovery harness**                   | Tests/visual and isolated launcher. The clean-checkout command builds the correct artifact; both real browser keyboard recovery cases pass and preserve edits.                                                                                          | First recommended pick. No production edits.                                                                                   |
| **WA-02b — CI assurance**                       | Invoke that command in CI and align the assurance map. Keep configured telemetry/Help coverage intact.                                                                                                                                                  | Depends on WA-02a; shared config/docs owned by orchestrator.                                                                   |
| **WA-01 — Dirty-session navigation**            | Best-effort native warning for applied edits, with engine and session intact on Stay. Confirm terminal disposal remains once-only.                                                                                                                      | **Decision before dispatch**: exact predicate, draft exclusions, lifetime/restore policy. One web writer; serialize with R-14. |
| **WA-03 — Record vs. edit**                     | Explain row vs. cell focus and use consistent row positions; verify keyboard round trip.                                                                                                                                                                | Proposed small web slice. A new focus target/shortcut needs explicit scope selection.                                          |
| **WA-04 — Narrow layout and CSV review**        | Run the commissioned R-4/WF-08 study; evaluate compact stack/grid access and sample-first CSV review. Return evidence and a recommendation, not a runtime patch. Delivered: [measured study](../../reviews/2026-12-05-wa04-narrow-layout-csv-study.md). | Study only. CSV/runtime layout changes require separate selection; WF-09 remains blocked.                                      |
| **WA-05 — Demo and reader failure**             | R-19 deterministic synthetic fixtures first; evaluate specific reader-error recovery and an explicit CSV fallback as separate web follow-ups.                                                                                                           | R-19 already authorized as **generate**, not source. No D-05 offline vendoring or retry-policy changes.                        |
| **WA-06 — Result scope and guided walkthrough** | Compact labels near results explain original/effective data and filter scope; propose a guided validation/compare entry after R-19.                                                                                                                     | Proposed, copy-only scope labels first; not an engine behavior change. Guided flow is a separate slice.                        |
| **WA-07 — Small QoL and release readiness**     | Ready-state drop feedback, favicon, selected non-Chromium smoke, R-21 study prerequisite and human handoff.                                                                                                                                             | Backlog, not authorization to change ingress, declare support, or publish.                                                     |

**Serial order for web code:** after choosing one row, reserve one web writer at a time. Prefer
WA-01 and the already-approved R-14 reliability work before broad UX changes; the maintainer
selects the exact order. The R-19 fixture lane and WF-08 document study can progress separately
when owners/paths do not overlap. Do not mix CI, product behavior, and research in one task.

## Baseline evidence to carry forward

| Check                        | Observed on `f088dd5`                                                                                                                                                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main workflow browser suites | 34 targeted Chromium tests passed: `a11y-keyboard`, `csv-preview`, `diff-panel`, `replace-guard`, `validation-panel`.                                                                                                                     |
| Isolated recovery harness    | Cold command lacked the special build. After building it, both cases failed at hidden Editing during setup; no fault recovery assertions were reached.                                                                                    |
| Manual data sanity           | Validation found one NULL income among five fixture rows. Keyed comparison found one added, one removed, and one changed row. DuckDB CLI read the staged value back from the exported Parquet; SQL returned the original value by design. |
| Manual UI                    | Silent reload loss; grid below fold at 390×844; edit/Record gesture ambiguity; CSV sample below fold at 1440×900; built-in example hits an opaque fault with only reader CDN blocked; second drop on ready silently ignored.              |
| Repo checks                  | Current-state, assurance-map and ADR-index passed. Full lint/typecheck/unit/browser matrices were not run in that audit. App was served locally; the collector deployment is **not** a hosted app.                                        |

The audit report and 13 screenshots were delivered separately as `assay-web-audit.zip`. These are
synthetic-data artifacts, not required checkout files. The specs give reproducible inputs, viewport
sizes and selectors; use those if the attachment is unavailable. Do not claim prior results as a
fresh baseline. Keep new screenshots and logs outside source control unless the maintainer selects
sanitized evidence for the repo.

## Guardrails and verification

- Keep the source immutable and the edit overlay session-only. No dataset values, filenames where
  sensitive, SQL results or PII in telemetry. No new storage or outbound data paths. The reader
  download under D-05 is not dataset upload. Do not introduce browser flags that disable sandboxing.
- Preserve the already fixed focus/contrast/action geometry, R-7's current-view profile default and
  labelled original view, and R-5's **synthetic-only** union claim. No pane/center/spec redesign
  outside ADR 0044, no SQL width reopening, no added support claims before the required evidence.
- Start with `git status --short`, confirm the current head, Node 24 and pnpm, verify the pinned
  DuckDB CLI (`DUCKDB=/tmp/duckdb` or the actual pinned executable), record its version and check
  skip counts. Use unused `ASSAY_E2E_PORT_WEB`, `ASSAY_E2E_PORT_ENGINE`, `ASSAY_E2E_PORT_DS` per
  checkout. `pnpm build` must be current; don't run browser tests against stale `dist` or another
  session's preview server. Use a stock build for baseline; keep isolated and configured builds
  separate.
- For a doc-only delivery: format only the changed documents, run `pnpm docs:links:check`,
  `pnpm current-state:check`, `pnpm adr:index:check`, `pnpm assurance-map:check`, and compare the diff
  with scope. Do not imply runtime verification.
- For runtime/CI delivery, run the focused checks in the selected spec **and** repo gates in a
  reserved checkout: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`,
  `pnpm test:coverage`, `pnpm build`, `pnpm budgets:check`, and `pnpm test:e2e` for web-visible work.
  Run the doc gates above when working notes or runner docs change. Rebuild before browser mutation
  tests and don't raise an R-11 cap to go green. Report actual pass/fail/skip counts, known baseline
  failures, and any unrun leg. Use a changeset if changing package runtime; follow the operating
  model for dispatch briefs, independent review, and integration. A red gate needs attribution,
  not removal, more retries, or silent weakened assertions.

## Paste into the new thread

> Continue Assay from `docs/process/handoff/20261205-web-audit-pickup.md`. Read `AGENTS.md`, the linked
> operating model and current pickup. Verify the current tree and audit baseline. Take **WA-02a only**
> from `20261205-web-audit-reliability-spec.md`: reproduce the isolated panel recovery setup failure,
> make the helper use the visible task controls, and provide a portable clean-checkout build-and-run
> command. Preserve the two keyboard recovery scenarios and staged edits. Do not edit production web
> code, wire CI, change the telemetry lane, or start other rows. If the corrected setup reaches a
> runtime failure, report it separately rather than widening scope. Return changed paths, actual
> commands and outcomes, independent review status, and the next handoff for WA-02b.

### Alternative: protect staged work first

> Take **WA-01 only** from `docs/process/handoff/20261205-web-audit-reliability-spec.md`. Confirm the
> proposed best-effort native warning, applied-history predicate, draft exclusions, and engine
> lifetime policy before writing code. Reproduce dirty reload first, then pin both Stay and Leave in
> Chromium and the confirmed/persisted lifecycle distinction in unit tests. Preserve source
> immutability, session-only editing, and the existing replacement guard. No draft persistence,
> engine protocol changes, or R-14 scope expansion. Report behavior, gates, and independent review.

For a design-only thread, select **WA-04 study only** and ask for the measured recommendation and
runtime decision packet, not an implementation.
