# Web audit follow-up — UX specification (WA-03…WA-07)

**Date:** 2026-12-05. **Status:** PROPOSED follow-up specification. **Not runtime authorization:** nothing in this file claims a task, a dispatch, or an implemented change. The parent handoff owns the pickup and reliability specifications and links here.

**Finding source:** the 2026-12-05 Assay web workbench audit (report revision `f088dd5`; local production-mode Vite build, headless Chromium, light and dark schemes; desktop, small-laptop and narrow viewports; synthetic data and checked-in fixtures only). Its screenshots live outside the repository and are referenced by filename only (`01-welcome.png` through `13-after-reload.png`); no external evidence path is linked from this repo document.

**Out of scope here (parent-owned):** the P1 dirty-session reload warning (audit: a staged edit was lost on reload with no `beforeunload` prompt — screenshots `12-before-reload.png`, `13-after-reload.png`) and the P1 panel-recovery harness repair and CI gating, plus the existing R-14 bounded-waits work. The audit's recommended sequence places those before this document's items.

**Vocabulary:** `PROPOSED` = written here, awaiting approval and dispatch. Decisions cited as already taken (D-05 CDN autoload, the R-7 Profile reading, ADR 0044, WF-05's drop-idle-only ingress rule) are referenced, not reopened. All copy strings below are proposals requiring exact-string approval before they ship (per [doc 14](../../product/14-web-interface-followup-spec.md) §5).

## WA-03 — Record/row-vs-cell hint, 1-based row labels, explicit inspect affordance

**Original finding covered:** P2 "Record and edit gestures are ambiguous."

Evidence from the audit run:

- Record's closed hint says Enter inspects a row — `apps/web/src/App.tsx:2966`, `record-hint`: "Select a row to inspect it here — press Enter or double-click a row."
- From a focused editable cell, Enter opens the editor and leaves Record closed; by design Enter inspects only from row focus — `apps/web/src/grid/DataGrid.tsx:1222–1234`.
- The cell editor's accessible name calls displayed row 1 "row 0" (`DataGrid.tsx:1365,1420`: `` `Edit ${column.name} on row ${String(item.index)}` ``) while the gutter renders `item.index + 1` (`DataGrid.tsx:1304–1306`).
- Screenshot: `11-record-enter-edits.png`.

**Proposal (PROPOSED, three separable parts):**

1. **Row-vs-cell hint.** Extend the Record hint copy to state the distinction in one line: Enter from **row** focus inspects the row; Enter in an **editable cell** opens the editor. Proposed copy replaces the `record-hint` text; exact strings need approval. No change to existing Esc, blur, or focus-return behavior.
2. **1-based spoken/editor row label.** The editor's `aria-label` row number must equal the displayed gutter number: 1-based **current-view positions**, not durable base row IDs ([doc 14](../../product/14-web-interface-followup-spec.md) §4.6 semantics; filtered/sorted/inserted views keep existing gutter and logical-ID behavior).
3. **Explicit inspect affordance (PROPOSED, scope split).** A direct **Inspect row** control ("where practical" in the audit recommendation). Whether it lives in the task/navigation surface or the grid gutter is a **scope question to settle before implementation** — two options, one owner decision; this spec does not choose. If neither scope is affordable, parts 1–2 still stand alone.

**Acceptance and tests:**

- Keyboard-only journey that discovers both gestures: row-focus Enter → Record populated; cell-focus Enter → editor opens, Record stays closed. New journey test plus `apps/web/src/grid/DataGrid.keyboard.test.tsx` and `apps/web/src/grid/DataGrid.interaction-hints.test.tsx` green unchanged in meaning.
- Row-label consistency asserted in `apps/web/src/grid/DataGrid.row-number.test.tsx`: editor aria-label number == gutter number == visible `data-row-number`, across a filtered and a sorted view.
- Mutation drill: flip the label to `item.index`, watch the new assertion fail, restore, report the failure text.

**Files and sources:**

- `apps/web/src/App.tsx` (record hint), `apps/web/src/grid/DataGrid.tsx` (Enter resolution at 1222–1234; editor labels at 1365, 1420; gutter at 1304–1306).
- Tests listed above; row-number semantics cross-referenced to [doc 14](../../product/14-web-interface-followup-spec.md) §4.6.

**Stop boundaries:**

- Preserve the existing row and cell gestures, including their distinct double-click behavior: row activation inspects; double-click on an editable cell edits. Do not let a new inspect control intercept the editor or lose focus on close.
- No change to logical row identity, gutter semantics, focus order, or Record's value-free guidance (ADR 0025 noted in the hint's comment). No query, engine, or export behavior change.

## WA-04 — Document-only R-4/WF-08 study + separately approved CSV sample-first trial

**Original findings covered:**

- P2 "Narrow layout hides the primary task": the same sample reached the grid directly at desktop size; at 390×844 the grid section started around y=848 and at 900×700 around y=796; the narrow layout shows all task links and places expanded Schema before Grid — `apps/web/src/index.css:907–936`; no horizontal page overflow observed. Screenshots `02-example-desktop.png`, `03-example-1024.png`, `04-example-390.png`.
- P2 "CSV preview puts editable options above the evidence": a fresh semicolon-file review at 1440×900 showed **Open this file** at the bottom while the sample table sat below the fold; reader settings lead — `apps/web/src/csv/CsvReviewDialog.tsx:669,854`. Screenshot `06-csv-review.png`.
- The study itself is the commissioned R-4/WF-08 leg ([next-agent handoff](20261205-next-agent.md) §2.5: "document-only … It ships nothing").

**Study scope (PROPOSED execution of an already commissioned document-only study — no production changes):**

- Matrix: 1024×700, 1440×900, 1920×1080, plus the 900px fallback and 200% zoom, **both color schemes**, and an added **390×844 audit probe** (the narrow size the audit measured).
- Fixed synthetic cases per [doc 14](../../product/14-web-interface-followup-spec.md) §4.7: long plans, wide schemas, long contract/rule names, real failure examples, sparse and many rows, dirty session, staged B, SQL page states.
- Record measured canvas bounds and layout/focus/scroll trade-offs, with uncertainty stated.

**Variants compared, all within [ADR 0044](../../adr/0044-workbench-shell-two-pane.md):**

| Variant | What it is                                                        | Scope limit                                                                                        |
| ------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A       | Current accepted shell with scoped hierarchy/density improvements | In-shell only                                                                                      |
| B-study | **Grid-first** ordering                                           | Narrow stacked fallback (<1024px) only, as a **separately labeled analytical mock / study sketch** |
| C-study | **Collapsed-schema** density variant                              | In-shell density only                                                                              |

- Per [wfd-selections §4](20261123-wfd-selections.md) — authoritative — option A is in-shell only: no alternate-centre prototype, no pane-width change, no SQL-sizing reopen (R-6 keeps its own two-trigger test).
- The grid-first arrangement is a study sketch only: no production modification, no experiment branch.
- The earlier exploratory WF-08/09 text in doc 14 §4.7 (task-dominant centre "B") does **not** reopen centre replacement: WF-09 remains blocked on an accepted superseding ADR.
- Decision criteria recorded before choosing: pin first-row visibility **or** a prominent one-action jump to the grid at the chosen sizes; keyboard order and 200% zoom checked before any variant is preferred. Static screenshots are not a usability result (D-02 A / RD-T07); the study may not claim "validated/intuitive/easier".

**CSV sample-first trial (PROPOSED runtime slice — separately approved before any code):**

- Reorder the review dialog to lead with inferred delimiter/header/types and the first sample rows; compact the most-used overrides; put advanced reader settings behind a disclosure.
- **Semantics preserved exactly:** non-adopting preview then adoption (candidate vs adoption — `CsvReviewDialog.tsx` header comment "non-adopting preview, then adoption"); adoption stays disabled while a read is in flight or failed (sample-stale rule); adoption never carries the inference input; the bounded **sample** never silently becomes whole-file behavior.
- The audit's own run recorded bounded-sample behavior and adoption as passing e2e.

**Acceptance and tests:**

- The study document covers every matrix cell with measured bounds and labels the analytical mock as non-production.
- CSV slice (only if approved): `apps/web/src/csv/CsvReviewDialog.test.tsx`, `apps/web/src/App.csv-review.test.tsx` and `tests/e2e/csv-preview.spec.ts` preserved semantically — every changed assertion gets a named replacement, none deleted ([doc 14](../../product/14-web-interface-followup-spec.md) §5).
- New layout assertions additive: sample precedes advanced options in reading order; at 1440×900 the first sample row is visible without scrolling the dialog when a preview succeeds. Pin access to the primary actions and advanced controls at 1024×700 and keyboard escape/focus return. `csv-review-adopt` remains gated by `adoptable`. Mutation drill on the ordering or visibility assertion.

**Files and sources:**

- `apps/web/src/index.css` (narrow stack, 907–936), `apps/web/src/csv/CsvReviewDialog.tsx` (options at 669, sample section at 854), `apps/web/src/csv/preview.ts`, `apps/web/src/csv/sniff-wire.ts`.
- [doc 14](../../product/14-web-interface-followup-spec.md) §4.6–4.7; [wfd-selections](20261123-wfd-selections.md) §4.

**Stop boundaries:**

- The study ships no code and decides no layout; no pane-width, SQL-sizing, grid-API, or centre-composition change.
- The CSV slice changes presentation and copy only — no reader-default, sniffing, sample-size, or adoption semantics change, no new engine call.

## WA-05 — R-19 synthetic fixture/study set (authorized) + proposed reader-diagnostics and CSV-fallback slices

**Original finding covered:** P2 "Cold-start example fails with an opaque error when the reader CDN is blocked."

- Blocking only `extensions.duckdb.org` reproduced "The file could not be opened. You can try another file" on **Try with example data**; the request is a WASM reader download, not an upload of the dataset. CDN autoload is the documented choice **D-05**, not a new offline regression. Screenshot `07-example-no-extension-cdn.png`.
- Secondary coverage: the audit's recommendation to establish a built-in CSV fallback "in the planned R-19 demo".

**R-19, already authorized (fixture lane only)** — generate the deterministic synthetic fixture/study set per [successor queue §15.4](20261121-successor-queue.md):

- Fixed-seed generator in `fixtures/parquet/generate.sh`, DuckDB-native per [ADR 0038](../../adr/0038-duckdb-cli-fixture-generation.md): `orders`-style fact table ~50k rows with dates/decimals/struct/list/`UHUGEINT`/temporal.
- Injected flaws: duplicate keys, null-heavy column, three type-inconsistent values, referentially broken dimension row, temporal outlier, one contract-failing column.
- A small `dim` table and a JSONL sibling; checksums in `fixtures/parquet/manifest.json`.
- Plus the latest pickup ([2026-11-27 collector handoff](20261127-collector-live-and-remaining.md): "Generate the seeded fixture set", dispatch-owned) and the R-21 study fixtures it must also produce ([human runbooks](20261122-h3-human-runbooks.md) R-19/J2/J3: J1 exists at `fixtures/jsonl/nested.jsonl`; J2 = dataset A + contract with one failing scalar rule; J3 = comparison pair with a nonempty confirmed key, per [RD-T07 protocol](20261104-rd2-usability-protocol.md) §3).
- **No app demo ships from the fixture lane** — it is `scripts/` + `fixtures/` only. Per [next-agent handoff](20261205-next-agent.md) §2.3, re-read `manifest.json` checksums first (R-5 added `nested-temporal.parquet`).

**Separately proposed web slices (PROPOSED — not authorized by the R-19 "go"):**

1. **Reader diagnostics.** When the existing error provenance reliably identifies an unavailable reader, show a specific retry/reader-download message; exact copy needs approval. If the provenance is not available, stop and propose a typed seam separately rather than matching generic error text or exposing raw details.
2. **Built-in CSV fallback.** Offer a deliberate **Try the CSV example** action, either alongside the first-run example or in the specific reader-unavailable recovery surface. Never replace a user's selection or automatically retry a generic parse failure as another format. Use a small flat fixture to avoid the reader dependency on this path; do not imply the app itself can load offline.

**Constraints:**

- **D-05 CDN autoload remains selected** ([successor queue](20261121-successor-queue.md) D-05 row; [doc 14](../../product/14-web-interface-followup-spec.md) §1: "harness-pinned extensions are not product offline support").
- No dependency alias, no reader bundling, no engine change, and **no offline guarantee** anywhere in copy.

**Acceptance and tests:**

- Fixture lane: regeneration from the fixed seed reproduces manifest checksums; `packages/testing/src/fixtures.test.ts` (bidirectional manifest check) and CI regeneration zero-drift verify green; fixtures carry no real or sensitive data; J2/J3 documented or committed before the first R-21 session.
- Proposed slices, when separately approved: Playwright route-block of `extensions.duckdb.org` asserting the specific message on the example-data path; a pin that a generic parse failure never triggers the fallback; copy approval named; mutation drill on the detection condition.

**Files and sources:**

- `fixtures/parquet/generate.sh`, `fixtures/parquet/manifest.json`, `packages/testing/src/fixtures.test.ts`; example-open path in `apps/web/src/App.tsx`.
- Docs cited above.

**Stop boundaries:**

- The fixture lane touches `scripts/` and `fixtures/` only; no app, test-harness, or copy change rides along.
- The web slices stay proposals until separately approved; D-05 is not revisited; no offline claim.

## WA-06 — Scope labels beside results + validation/comparison onboarding

**Original findings covered:** lower-priority "Make data scope visible beside results" and "Make first-run validation easier."

- After editing, SQL returned the original value and exported Parquet contained the staged value; Compare used the original schema/profile with current rows for the keyed diff; Profile can show either view. Screenshots `05-sql-vs-staged.png`, `09-compare-desktop-dark.png`.
- The default validation loop requires download → external edit → re-import; the audit recommends pairing the planned demo with a built-in contract and sample comparison, then guiding to a failing row and export, while keeping YAML import. Screenshots `08-validation-1024-dark.png`, `10-review-findings-1024-dark.png`.

**Contracts the labels must state (behavior as shipped — labels only):**

| Surface             | Actual contract                                                                                                                                                                                                                                                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQL                 | Queries the **original file as opened**; staged edits are not applied (audit measured the original value post-edit).                                                                                                                                                                                                                         |
| Profile             | **Current (edited) view is the default**, labelled explicitly (R-7 confirmed reading, [next-agent handoff](20261205-next-agent.md) §0/§2.1, shipped `1f3cfc6`/`9634388` with [ADR 0012](../../adr/0012-edit-overlay-and-transaction-semantics.md) amendment); file-as-opened is the labelled alternate and the overlay-unavailable fallback. |
| Compare             | Base schema/profile from the **original file as opened**; the effective **keyed row diff runs over current rows** (staged included).                                                                                                                                                                                                         |
| Validation / export | Run on the **whole edited (effective) dataset, unfiltered**; export writes it in natural order, not the filter/sort viewport ([doc 14](../../product/14-web-interface-followup-spec.md) §2 "Mutations/delivery").                                                                                                                            |

**Conflict surfaced:** [doc 14](../../product/14-web-interface-followup-spec.md) §2 still says "Profile remains File as opened", which predates the R-7 decision (next-agent handoff §0, 2026-12-05). WA-06 labels follow the R-7 reading; the doc 14 cell is stale on this point and should be corrected by its owner, not silently here.

**Proposal (PROPOSED):**

- Plain labels beside results — e.g. "Original file", "Current edited dataset", "Filters not applied" (exact strings need approval) — in SQL, Profile, Compare, Validation and Export surfaces.
- **Separate proposal after R-19:** an onboarding path pairing the demo dataset with a built-in starter contract and sample comparison, guiding the user to a failing row and an export. Preserve YAML import; a user must deliberately choose each action. No automatic validation, diff, dataset replacement, or export.
- **No query behavior changes** in either slice: labels and guidance describe existing semantics only.

**Acceptance and tests:**

- Label presence and wording asserted per panel: extend `apps/web/src/App.profile-honesty.test.tsx` and `apps/web/src/App.profile-filter.test.tsx` deliberately — named replacements, no deletions; new scope pins for SQL/Compare/Validation/Export stating the table above verbatim.
- A request-count pin that rendering labels does not add an engine request. In the separate onboarding slice, pin that user gestures intentionally reuse existing requests/guards and that entering the guide itself starts none.
- Existing source-checksum/same-source-guard and export-byte tests unchanged ([doc 14](../../product/14-web-interface-followup-spec.md) §4.5).
- Mutation drill: make a label lie about SQL scope, watch the pin fail, restore.

**Files and sources:**

- `apps/web/src/App.tsx`, `apps/web/src/sql/`, `apps/web/src/profile/`, `apps/web/src/diff/`, `apps/web/src/validation/`, `apps/web/src/export/`.
- Tests above; contract-table sources: audit run, [next-agent handoff](20261205-next-agent.md) §0 (R-7 reading), [doc 14](../../product/14-web-interface-followup-spec.md) §2.

**Stop boundaries:**

- Copy and guidance only — no SQL semantics, profile/compare/validation/export computation, filter application, or query change; no new run or fetch.
- No "validated" claim in onboarding copy.

## WA-07 — Backlog: ready-drop notice, favicon, cross-browser smoke, R-21 gate

**Original findings covered:** lower-priority "Don't silently swallow a second drop" and "Add a favicon", plus the audit's verification follow-up on browser coverage and its recommended-sequence R-21 item.

- A second drop on the ready workbench left the dataset unchanged with no notice — `apps/web/src/App.tsx:2008–2031`, "The drop acts only from `idle`".
- The smoke session logged a missing `/favicon.ico`; no other console errors in that session — screenshot `01-welcome.png`.
- Audit verification follow-up: "add a narrow smoke lane on other engines before advertising wider browser support"; recommended sequence: "run R-21 usability sessions after that UI wave".

**Backlog items (all PROPOSED):**

1. **Ready-drop: explicit notice vs guarded replacement.** Two options: (a) say "use Open a data file…" on a drop while ready; (b) route drops through the replacement guard. **The idle-only invariant remains unless separately approved** ([doc 14](../../product/14-web-interface-followup-spec.md) §4.5 ingress: "drop remains idle-only") — option (b) therefore needs separate approval in the WF-05/06 lineage; option (a) is the safe default. This spec recommends (a) first and does not approve (b).
2. **Favicon, if approved.** Asset addition only; approval is the gate.
3. **Small cross-browser smoke.** A narrow smoke lane on non-Chromium engines in CI (Chromium coverage exists — `.github/workflows/ci.yml`) before any wider browser-support wording. No support claim is made or implied by this spec.
4. **R-21 study gate (human-owned, no claims).** R-21 = the RD-T07 usability study ([human runbooks](20261122-h3-human-runbooks.md) R-21; [protocol](20261104-rd2-usability-protocol.md)): recruitment, compensation and moderation are maintainer work; it needs the J2/J3 fixtures from R-19 (WA-05) and runs after the next UI wave. Until it runs, no copy may say "validated", "intuitive" or "easier" (D-02 A stands). Results, when they exist, are recorded with denominators per protocol §5–§6 — and nothing in this document pre-judges them.

**Acceptance and tests:**

- (1) A drop-while-ready test asserting the notice string and unchanged dataset; existing drop tests (`apps/web/src/App.drop.test.tsx`, the ug-15/UG-6 path) unchanged.
- (2) The favicon request returns 200 in the smoke run.
- (3) The smoke lane runs and reports per-engine pass/fail without weakening the existing Chromium gates.
- (4) R-21 — acceptance is human session evidence only; no automated test stands in for it.

**Files and sources:**

- `apps/web/src/App.tsx` (drop handlers), `apps/web/src/App.drop.test.tsx`, `.github/workflows/ci.yml`, docs cited above.

**Stop boundaries:**

- No change to drop ingress beyond a notice without separate approval.
- No dependency change for the favicon beyond a static asset; no browser-support claim from the smoke lane; no usability claim from any item in this section.

## Cross-reference

Return to the [pickup and dispatch queue](20261205-web-audit-pickup.md) for priorities and verification gates, or the [reliability specification](20261205-web-audit-reliability-spec.md) for the two P1 items.
