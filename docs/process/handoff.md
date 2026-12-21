# Project Handoff — Assay

**Latest pickup — read [2026-12-05 next agent](handoff/20261205-next-agent.md) first.** It carries the
findings closed after this section was written (panel action reachability, focus/contrast, R-5 temporal
parity, R-11 budget adoption), the two open R-5 residuals, the ordered remaining queue, and the
environment/process traps that cost time. The dated narrative below is retained as history.

**Web demo (2026-12-20):** the static web app is hosted on GitHub Pages at
<https://minghao51.github.io/assay/> (`gh-pages` branch, single writer
[`scripts/publish-pages.mjs`](../../scripts/publish-pages.mjs), ADR 0055); the collector stays on
Netlify. See [web demo showcase](../product/17-web-demo-showcase.md).

**Built-in demo scenarios (2026-12-20):** the web idle screen ships five bundled synthetic demo
scenarios with explicit no-auto-run follow-ups in Validation, Compare and Pipeline (ADR 0056,
[web demo showcase](../product/17-web-demo-showcase.md#built-in-demo-scenarios)).

**Capability tour (2026-12-20):** a Capabilities header control beside Help opens a static,
navigation-only overview of what the workbench can do and where each capability lives (ADR 0057,
[web demo showcase](../product/17-web-demo-showcase.md#capability-tour)). It joins the existing
modal ownership, offers section buttons only in the ready phase, and never runs, loads, persists
or emits anything; Help copy and the twelve-section structure are unchanged.

**Web audit follow-up:** [new-thread pickup and dispatch queue](handoff/20261205-web-audit-pickup.md)
records the findings at `f088dd5`, the proposed reliability and UX specifications, and a paste-ready
first assignment. It supplements the existing queue; it does not claim or authorize runtime work.

**Current state / next action (2026-11-21).** The post-R1 runtime wave is fully closed — **EW-02I**,
**R2**, **U5**, **EW-03I-a**, **TB-1**, **EW-03I-b**, **EW-04I**, **TB-2**, **ENG-1** (ADR 0049
option-C amendment) and **D3-1** — with **ADR 0049/0050/0051 Accepted**; authoritative closures are
the [post-EW-03I-a pickup](handoff/20261118-post-ew03ia-pickup.md) §1/§2 and the Verified-state
entries below. **No row is selected for dispatch.** Recorded but unselected: none — **ENG-2** (typed
`repair-preview` count op) was **CLOSED 2026-11-21** by the successor batch (`d457eec` + `4de7233` +
`6e7a6d2`). **ENG-3** (`(empty)`
dialect payload) is **CLOSED** by the 2026-11-20 improvement plan's B02 slice (`407c59f` + `c344b16`:
wire representation retained, engine comment corrected, web display adapter; D3-1 rename list
preserved); the penultimate runtime wave is otherwise closed. Human asks are consolidated in the
[open-asks checklist](handoff/20261019-open-asks.md). **The 2026-11-20 improvement plan is executed**
— all 24 rows accounted for (20 closed with merged evidence, 4 design-closed); decisions Q1–Q7,
per-row commits, reviewer verdicts, final merged gates and carried limits are in the
[execution record](handoff/20261120-improvement-plan-execution.md). The remaining work is classified
in the [successor queue](handoff/20261121-successor-queue.md): two implementation-ready designs (E01,
E04/WF-O1), spec-first items (ENG-2, PT-H carry-overs, coverage/bundle decisions), maintainer
decisions (WF/RD rows, release, human G0 asks) and gated tracks.

**2026-11-21 successor batch — executed (branch `work/20261121-successor-batch`, 21 commits over
`e3fa5fd`; ledger: [successor queue](handoff/20261121-successor-queue.md) §8).** Implemented and
closed **A1/E01** telemetry opt-out cancellation (`048b70a`, `42c04ff`), **A2/E04-WF-O1** filter-draft
clarity (`030aa87`), **A3/C02** panel-local recovery parity (`7f044d7`, plus a late-write identity
guard `f4178d6`), **B1/ENG-2** the typed `repair-preview-count` op (`d457eec`, `4de7233`, `6e7a6d2`),
**B2** the engine type-boundary trio (`247ab1c`, `f93315f`, `617ea11`), **B4** explicit CLI diff side A
(`82e9973`) and **B5** the ordinal-scan blind spot (`f020cde`). **Design-closed, not implemented:**
**B3** registry lifecycle (ADR 0047 verdict first; the proposal refuses to widen to replacement-path
tables) and **B7** SQL interrupt (decision request; the pinned duckdb-wasm does expose
`cancelSent`/`cancelPendingQuery`, effect unverified). **Measured, nothing decided:** **B6** diff scale,
**C2** TEST-PROOF bundle cost, **C3** second bundle baseline. Decisions taken without a further
maintainer round are named in §8.2 of the queue so they can be reversed in one place. **Unchanged:**
C1 (webview coverage config), C4 (Node 22 floor — this host has only 24.x), D1–D10 and E1. Merged-tree
gates (own run, not reusable): typecheck 20/20, lint and format clean, **295 files / 4582 tests** with
coverage **90.26 / 85.07 / 92.18 / 91.96**, e2e **288 + 1 skip** (axe included), pinned VS Code host
PASS, pack smoke PASS, docs/ADR/current-state/assurance/dependency/bundle checks green; independent
reviewer verdict in the queue §8.3.

**Same-day follow-up (2026-11-21):** the rows §8 left decision-first are resolved under the same
instruction. **C4 closed** — the product Node range is now `node: "^24.0.0"` (the caret, not a `>=` floor: the
review correctly rejected `>=24` because it would also claim Node 25+, which no gate runs); the `>=22`
claim was never exercisable and nothing is published, so no released artifact is narrowed.
`current-state:check` fact 6 enforces the floor on every manifest.
**C1 closed** — the VS Code webview is inside the coverage denominator (controllers 45–89.5 % lines,
boot/entry 0 % as honest boundary markers, no invented per-webview floor); totals are now
**86.19 / 81.46 / 87.79 / 87.67** against the unchanged floors. **The RD sheet is fully decided**
(D-01…D-14, with D-10/D-13/D-14 closed on verified evidence), U-1 keeps fail-closed (no UI timeout
before a real engine interrupt), P4 stays demand-driven, and D-12 authorises pushes but **not** a
release. Reasoning and reopen triggers: [decision round](handoff/20261121-decision-round.md). What
remains is human (publication/registry policy, npm org, trademark, collector hosting, demo dataset,
Actions billing) plus the evidence-gated UX rows. **Every remaining item is briefed for execution in
the [2026-11-22 remaining-work handoffs](handoff/20261122-remaining-work-handoffs.md)** (R-1…R-22 with
the local gate protocol, the dispatch envelope and a paste-ready prompt). **Remote GitHub Actions is
billing-blocked** — the successor queue's local gate suite is the verification authority; a red
job-start run is not code signal.

**Dated successor (2026-11-23) — R-11 MEASURED, R-12 and R-13 CLOSED.** Three dispatchable carries were
executed, each worker → independent reviewer (different model, read-only, own gates) → integration.
**R-11** (`6998d59`) is measurement-only: a third bundle baseline at `3a86ac2` with every
source-touching commit between `129e3ef` and that base **built and measured** (so all movement is
attributed by bisect, and thirteen non-source commits contribute 0). It meets all four stable-round
conditions, so **two consecutive stable rounds are now on file** and budget candidates exist for the
first time — `static-entry` ≤ 1,034,900 B, `lazy-chunk` ≤ 75,400 B, `host-bundle` ≤ 60,100 B,
`webview-script` ≤ 3,235,200 B, CLI `files` payload ≤ 510,200 B raw. **No budget is adopted and none
is wired into any script, test or gate**; adoption is the maintainer's decision. Evidence, the
tolerance statement for the two non-portable rows, the falsifying mutation drills and two corrections
to the earlier record: [2026-11-23 E02 record](handoff/20261123-e02-third-baseline.md). **R-12**
(`55ee2df`, `3b08933`) encodes the engine's own `TIMESTAMP` `0..9` precision and `TIME` no-parameter
rules in the validator, refused before SQL composition and CLI-pinned at both ends, and re-grounds
the e2e "structurally valid but engine-rejected" pin on a CLI-verified `INTEGER[100001]`. **R-13**
(`6822402`) renders a nested `UHUGEINT` leaf exactly wherever a declared type exists — reusing the
shipped decoder and threading parsed schema types through the Record tree — while every fail-soft case
(wrong width, BLOB, signed `HUGEINT`/`DECIMAL`, type-blind, untyped SQL results) keeps its honest
summary. Ledger: [successor queue](handoff/20261121-successor-queue.md) §10.

**Second dated dispatch (2026-11-23) — R-8 CLOSED, R-9 PROBED (ADR 0052 `Proposed`).** **R-8** (B3 diff
staging registry lifecycle) closes the verified leak: staging a comparison no longer opens the
comparison file a second time, because the new query-lane op `engine/profile-comparison` profiles the
`assay_diff_dN` slot directly. The §8 selection is option (b) — `profileComparison` alone, since no
transient-open consumer remains — so the wire delta is one additive request type and the response reuses
`engine/profile-result` **unchanged**; there is no `closeTable`, no `transient` flag, no tombstone set
and no cap, and ADR 0047 is not tripped (`engine/dispose` remains the only terminal release). The leak
test stages six attempts (including a failed registration and a superseded in-flight stage) and asserts
the registry returns to baseline with zero `assay_t…` views; the reviewer's own mutation drill proved it
fails when the leak returns. **R-9** (B7 SQL true interrupt) was probe-first and the probe **passed**: on
the pinned duckdb-wasm EH browser bundle in real Chromium, a mid-compute `cancelSent()` makes the
parked `send()` reject with `Error: query was canceled` in ~1–3 ms and **stops the compute** (process-tree
CPU returns to idle, which is what separates interruption from abandonment), leaving the connection
immediately reusable. No code and **no copy change** — the Cancel copy stays byte-identical. It produced
[ADR 0052](../adr/0052-cancel-is-an-out-of-band-query-lane-op-with-a-typed-cancelled-outcome.md), which
the maintainer **accepted on 2026-11-23** — that satisfies R-9's done-when and closes the row without
implementing anything. **R-14 now waits on one thing only: the cancel op shipping**, and its four
product selections (which waits are bounded, the deadline, the unavailable state, recovery) still need a
decision after that. Record: [B7 probe](handoff/20261123-b7-sql-interrupt-probe.md). Ledger: successor
queue §11.

**Third dated dispatch (2026-11-23) — R-10 CLOSED (proof split).** The C2 TEST-PROOF code is out of the
production webview bundle by **structural split** (the stub-vs-split judgement was delegated and taken on
the brief's recommendation): `dist/webview/dataset.js` drops **44,699 B raw / 8,225 B gzip** with zero
proof markers, the proofs compose in a test-only entry the host loads only under the existing predicate,
and the pinned host e2e still prints their outcomes — proven by a drill that fails when the host is
re-pointed at the production entry. Two deviations are recorded rather than smoothed: `extension.cjs`
+57 B (the host now selects the entry, which the stub shape never needed) and the test-only artefact
(127,877 B) sitting inside the measured `webview-script` bucket, which takes that bucket past the E02
candidate — a **maintainer** decision, not an implementer's, since the production number actually fell.
Ledger: successor queue §12.

**Fourth dated dispatch (2026-11-23) — the delegated wave: R-2, R-3, R-5, R-6 CLOSED and ADR 0052
implemented.** With judgement delegated, the four WFD rows got selections
([record](handoff/20261123-wfd-selections.md)) and the executable ones shipped. **The cancel op is real**
(ADR 0052): one additive wire pair handled **before** lane routing so it never queues behind the query it
cancels, **`engine/query`-only** with a typed value-free refusal otherwise, honest `cancelSent:false`,
delivered rows never retracted, Cancel copy byte-identical — and `SqlPanel` now abandons first and asks
second, so a refused cancel cannot unwind a cancellation. The reviewer ran both drills itself (routing
the cancel into the lane fails the lane test; an ignoring-cancel fake fails the conformance case).
**R-2 closed with no code** (its table already existed and was independently pinned). **R-6 closed as
measured, not reopened**: at 1024×700/1440×900/1920×1080 the fixed pane is exactly the spec'd 320/360px,
the editor never scrolls horizontally, and a 20-column result is reachable by panning; row density is
height-bound, so a wider pane would not add a row — D-08 = A stands with evidence instead of an
assertion. **R-5's blocking question is answered by probe**: computed and aliased SQL columns do carry
real Arrow field types, so temporal parity is achievable with no engine or wire change, with the
mapping limits recorded. **Still open:** R-1's implementation (selected), R-4's study (selected; no
runtime authority), **R-7** (contract drafted, item 3 escalated to the architect) and **R-14** — now
unblocked in principle but needing its own four product selections before code. Ledger: successor
queue §13.

**Last updated:** 2026-11-23. **Current lane:** launch readiness; the post-R1 runtime wave has closed
**EW-02I**, **R2**, **U5** (EW-04D condition vii), **EW-03I-a** and **TB-1**, with **ADR 0049/0050
Accepted**; the post-EW-03I-a queue has since closed in full (EW-03I-b, EW-04I, TB-2, ENG-1 = the ADR
0049 decision-4 option-C amendment, D3-1; ADR 0051 Accepted) — see the current-state block above;
**ENG-2** is CLOSED 2026-11-21 (`d457eec` + `4de7233` + `6e7a6d2`), as are the successor batch's A1/A2/A3,
B2, B4 and B5 rows; **ENG-3** closed on 2026-11-20 with the improvement-plan B02 slice (`407c59f` +
`c344b16`).
The
original UX/UI programme and bounded audit follow-up are complete. The
[usability queue](handoff/20261026-usability-queue.md) owns the 37 findings (UG-1…UG-37) of the
[usability gap review](../reviews/2026-10-26-usability-gap-review.md) in 23 rows (ug-1…ug-23):
**all 23 are CLOSED** and merged-verified (Shell, Grid and Panels lanes complete). The
[visual queue](handoff/20261026-ux-ui-execution-queue.md) owns uxv-0…uxv-6: **uxv-0…uxv-5 are CLOSED**
and merged-verified (R-09…R-13 implemented), and **uxv-6 is design-only/deferred** behind a maintainer
decision. **No original runtime UX row remains.** The new
[audit follow-up queue](handoff/20261103-ux-audit-followup.md) owns documentation repair,
verification/CI hardening and keyboard accessibility; all three follow-up rows are now closed.
It did not reopen the original queues.
The programme's records are §2 (verified state), the two queue
files and §9, and the rehearsal deliverable is [product/10](../product/10-ux-ui-demo-rehearsal.md).
Everything waiting on a human, a decision, or a remote operation is consolidated in the
[open-asks checklist](handoff/20261019-open-asks.md) (refreshed 2026-11-04 against this
index). The earlier G0-readiness/recorded-gap batch (gb-1…gb-5, [queue](handoff/20261019-g0-readiness-queue.md))
and repository maintenance are CLOSED; their queues carry the record. This is the current-state
index, not the execution-history archive.

**Web-interface follow-up (2026-11-10; planned under planning-only authority, then partially executed on dated scope approval):** the [plan audit/corrections](../reviews/2026-11-10-web-svg-followup-audit.md), [full specification](../product/14-web-interface-followup-spec.md), [implementation map and decisions](handoff/20261110-web-followup-map.md) and [agent briefs](handoff/20261110-web-followup-pickups.md) supersede the preceding conversational P0/P1 recommendations. All 17 SVG boards and old sv/rd residuals are classified. rd remains complete; no WF runtime row is authorized. Important corrections: tasks are navigation, not read-only modes; replacing the central grid conflicts with ADR 0044; profile/histogram and SQL-status claims were retracted. The source-backed replacement issue includes cancelling a picker from a clean ready session, not only dirty edits. Temporal display first targets scalar grid/display-copy, with nested/Record/SQL parity separate. Next orchestrator obtains explicit WFD selection, then fresh WF-00 preflight, then one bounded writer/reviewer at a time. **Scope has since been selected:** the maintainer approved the map's decision request on 2026-11-10, recorded in the [approval record](handoff/20261110-web-followup-approval.md) — read-only WF-01P, runtime WF-02 (pipeline label honesty, WFD-08 label-only), read-only WF-05 design under WFD-01=B, tasks stay navigation (WFD-02=A). **WF-00 preflight is CLOSED at `76c1945`** with all ten gates green (237 files / 3531 unit tests, 249+1 browser, coverage 89.13/83.88/91.47/90.73, 140 doc links, 46 ADRs). **WF-02 is CLOSED at `b65e304`**: the pipeline panel now says `N terminal node(s)`, badges terminal nodes `terminal` and heads a gated run's collection `Recorded node outcomes:`; node sets, statuses, `isOutput` derivation, runner and canonical bytes unchanged (worker `855114a`, independent Luna xhigh approve, merged gates 9/9 green). WF-01 runtime, WF-03/04/06/07/08/09, WF-O1/O2 remain BLOCKED or unselected; next action is read-only WF-01P, which returns the temporal matrix and stops for explicit WFD-06 approval. **WF-01P is DELIVERED** ([matrix](../reviews/2026-11-10-wf01p-temporal-matrix.md), read-only at `4051704`, no repository change): DATE/TIMESTAMP/TIMESTAMPTZ arrive as epoch **milliseconds** (TIMESTAMP can be fractional), TIME as **bigint microseconds**; `formatCell`'s `Date` branch is dead code for engine payloads (0/152 cells); base and overlay projections are identical; `TIMESTAMP 'infinity'` throws in Arrow's accessor **before** any formatter (projection-boundary blocker, not a formatter bug); offsets are unrecoverable for TIMESTAMPTZ/TIMETZ; grid and focused copy already agree 151/151 and the editor draft already formats correctly. WF-01 stays **BLOCKED** on one WFD-06 choice: display fractional-ms payloads at ms (reuse `temporalDraft` byte-for-byte, accepting truncation), or fall back to the raw number when `delivered*1000` is non-integral. **Settled 2026-11-10: WFD-06 = option B** — UTC ISO-like at the exact delivered precision (`…sssZ`, `…sssSSSZ` or `…sssSSSSSSZ`), raw fallback whenever `ms*1000` is non-integral (the `TIMESTAMP_NS` case), TIME as `HH:mm:ss[.ffffff]`; display may differ from the ms-only editor draft by approval, and nested/Record/SQL stay WF-O2. **WF-01 is CLOSED at `b6b773d`** (worker `9ca0328` + `2209663`, independent Luna xhigh review: one request-changes round fixed a real precision hole — an integral `ms*1000` is not proof of recovery, so `TIMESTAMP_NS` now always stays raw — then approve; merged gates 9/9, 238 files/3554 tests, coverage 89.15/83.92/91.49/90.75, 253+1 browser). Typed `DATE`/`TIMESTAMP`/`TIME` cells now render UTC ISO-like text at the exact delivered precision with raw fallback; storage, overlay, editor seeds, filters and export are untouched, and nested/Record/SQL stay WF-O2. One approved deviation: three existing e2e specs had asserted the defect (raw epoch text) and were updated defect-only, with the reviewer verifying no coverage loss and that CSV export still pins raw values. **WF-10 is CLOSED for the selected subset** in the [selected-scope closure record](handoff/20261110-wf10-selected-closure.md): five rows traced to merged or read-only evidence, and the residual register (RD-T07, WF-O2, `TIMESTAMP 'infinity'`, the deliberate editor/display divergence, WF-03/04/06/07/08/09, WF-O1, D-06/D-11, SV-D02/03/04/05, SV-F01…F07) carried forward explicitly rather than marked done. **WF-05 is DELIVERED** as a read-only successor design ([design](handoff/20261110-wf05-replacement-design.md)): preservation across picker cancel/failure is feasible **without** an engine or `session-reset.ts` change (ordering in `App.tsx`; B-side staging already holds a second table), with the honest gap that no per-table release exists so a retired table leaks for the app lifetime (bounded to ≤1 per adoption). Two same-boundary defects recorded, not fixed: clicking Open mid-edit commits the draft and then destroys it in the same click; and Open is not disabled while the Export dialog is open, so `openDataFile` unmounts it mid-export while the write continues. WF-06 was **BLOCKED** through four review rounds: the sign-off was delegated to independent review and three decisions were amended (candidate preparation must use a candidate-local overlay; an invalid/unsettled editor draft must block the clean as well as the dirty path; no finite table-lifetime bound may be claimed). The reviews then found more — a boolean cell editor with no blur handler, an "only `adopt()` writes history" rule that ordinary edits falsify, an impossible T4 assertion, and a **real concurrency hole**: G4 read a single `castPendingColumn`, so two column cast checks could overlap and the later `finally` could clear the marker while the earlier was in flight. All of it is fixed in the [v5 contract](handoff/20261110-wf05-replacement-contract.md), which the final review returned as **sufficient**; the lifetime question is settled by [ADR 0047](../adr/0047-web-session-replacement-retains-retired-tables.md). WF-06 is now **READY pending explicit runtime authorization** — a verified contract is not dispatch authority. Old dated status entries below are history; use the new map for current follow-up dispatch. No participant/AT evidence or new runtime gate result is claimed by this planning pass.

**First-wave execution closed (2026-11-13).** The [integration record](handoff/20261113-ew10-first-wave-integration.md) owns the evidence. EW-00 ran fresh gates at `c841fe4` (238 files/3554 tests, coverage 89.15/83.92/91.49/90.75, 253+1 browser, both telemetry legs). **WF-06 is CLOSED/merged** at `ba36091` (worker `3b84bf7` + three review-fix commits; independent `openai-codex/gpt-6-luna` xhigh approved round 3; merged gates 245 files/3629 tests, coverage 89.31/84.02/91.65/90.97, 264+1 browser, configured 7 passed with zero deliveries, restored 76 passed): a ready-state Open now gates synchronously on editors/commits/cast checks/busy/modals, preserves the live session across chooser cancel and candidate failure, adopts once with a candidate-local overlay, and discards drafts only at adoption; ADR 0047 retention is stated without a bound. **EW-02D** (scope/copy), **EW-03D** (CSV interpretation) and **EW-04D** (bulk repair) are delivered as reviewed design-only contracts ([EW-02D](handoff/20261113-ew02-scope-contract.md), [EW-03D](handoff/20261113-ew03-csv-contract.md), [EW-04D](handoff/20261113-ew04-bulk-contract.md)) after 2, 4 and 7 review rounds respectively. No successor runtime row is authorized: EW-02I waits on maintainer copy acceptance, EW-03D's 15 decisions and EW-04D's 17 decisions/seven conditions stay maintainer-owned, and EW-05…08 remain unselected. Nothing was pushed.

**Essential-workflow comparison (2026-11-12; historical research/proposal status, first-wave selection above):** the maintainer requested comparison with spreadsheet and adjacent workbench functionality, emphasizing essential coverage rather than parity. Three read-only subagents and official web documentation informed the [comparison report](../reviews/2026-11-12-essential-workbench-comparison.md) (24 sources; source/test-qualified Assay inventory) and [bounded enhancement proposal](../product/15-essential-workbench-enhancements.md) (EW-01…EW-08, priorities and acceptance journeys). Recommended focus: the already-designed WF-06 session-preservation work (runtime not implemented or authorized), explicit scope, CSV interpretation, and a small atomic bulk-repair slice; existing features are not proposed as new. All candidates remain proposed; WF/WFD/engine-track decisions and RD-T07 remain unchanged. No runtime or competitor hands-on tests ran, and no implementation or push is authorized by this research.

**Visual task companion (2026-11-13; design only):** the maintainer commissioned a
[four-board essential-workbench SVG pack](../../assests/svg/essential-workbench/README.md) for the next
agents: replacement, scope clarity, CSV interpretation and bulk repair. Each board separates specified
behavior from proposed controls/copy and maps to the first-wave contracts/tests. Static artwork is not
runtime verification, a new technical contract or authority to implement blocked successors; it does not
hold up WF-06. Use the textual handoff/specification before the pictures.

## 0. How to use this document

Read this file, [AGENTS.md](../../AGENTS.md), the
[execution roadmap](../product/03-execution-roadmap.md), and the relevant queue
before claiming work. Accepted [ADRs](../adr/README.md) win over other documents.
The [operating model](handoff/operating-model.md) governs dispatch and review.

Historical narratives and globally sequential §9 codes through **ev** are
preserved in the [pre-cleanup snapshot](handoff-snapshot-20261014.md). Closed
queue rows remain their authoritative implementation/review evidence. Never
execute historical pickup prompts without checking the living queue.

## 1. Product and scope

Assay is a local-first dataset workbench for four input formats — **Parquet, CSV, JSONL and
JSON**. Arrow is used internally as transport; **Arrow/Feather input is not supported today**
and remains a separate engine-track decision. Dataset contents stay local by default; telemetry
contains only allowlisted operational metadata (ADRs 0025/0037/0045).

MVP M0–M6 is complete. Pipeline P1–P3 and local DCR artifact v1 generation are
implemented. Desktop VS Code reproduces the full MVP workflow end-to-end (slice 2
closed 2026-10-19): offline open/inspect, session-only overlay editing with
undo/redo, create-only export, effective-view validation with stale
marking, confirmed-key staged diff with report delivery, Git context and
the compare command — all proven against the installed CLI; vscode-web remains **RE-SCOPE**, not authorized implementation (D18).
Hosted/AI/enterprise work remains gated by roadmap G2–G4.

## 2. Current state

| Surface         | Implemented                                                                                                                                                                                                                                        | Remaining                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Web + CLI       | Inspect, profile, query, edit/export, validate and diff; pipeline execution and DCR generation                                                                                                                                                     | Maintenance and launch readiness                                |
| Pipeline        | P1 IR/runner, P2 gates/materialization, P3 candidate references + canonical DCR                                                                                                                                                                    | P4 adapter priority is a later user-demand decision             |
| Desktop VS Code | Immutable-source editor, overlay editing/history, create-only export, effective-view validation, staged diff with confirmed keys + installed-CLI agreement, Git context + compare command, exit-acceptance chain, virtualized grid, offline engine | PT-V slice 2 closed; maintenance + track planning               |
| Release         | Complete packed CLI runtime closure verified under plain Node                                                                                                                                                                                      | Private-dependency registry distribution policy + human release |

**Verified state (2026-11-20 — improvement-plan batch executed):** the 24-row improvement plan
(A00–E04, 12 children) is accounted for: **20 implementation/verification rows CLOSED** and **4
design rows DESIGN-CLOSED** (C01, C03a, E01, E04), each with an independent reviewer verdict. Shipped
behaviour: duplicate CSV declared names are refused (value-free, own-key-safe); CSV dialect disclosure
says `None` only for disabled semantics and `Not inferred` for unset fields (ENG-3/`B02`, wire
representation retained, D3-1 rename list preserved); whole-list filter replacement is atomic in grid,
web and desktop with phase-aware failure copy and one-owner restoration; browser export failures abort
once and rethrow the original error; desktop create-only/DCR writers close on post-open failures and
never unlink unverified paths; file acquisition is retryable while a fulfilled snapshot is retained;
session reset/commit-activation faults fail closed; every `dispose()` caller awaits one teardown;
conformance pins exact anchor values. Maintainability: D02a/b/c (shell, replacement controller, session
owner), D03a/b (desktop export controller, webview controllers), D04a/b (engine CSV-dispatch and
SQL-emission seams), D01 honest naming. QoL/evidence: `pnpm run doctor`, `pnpm current-state:check`,
dependency-use manifest + bundle measurements, assurance map, and design records for telemetry opt-out
cancellation (E01) and bounded UX (E04) — neither implemented by selection. Merged gates on the final
tree: format/lint/typecheck clean, unit **291 files / 4444 tests**, build 12/12, coverage
**90.22 / 84.97 / 92.11 / 91.9**, docs **183/0**, ADR **51**, browser **287 + 1 skip**, pack-consumer
smoke PASS, pinned extension host PASS. Full per-row commits, verdicts, decisions Q1–Q7 and ten carried
limits: [execution record](handoff/20261120-improvement-plan-execution.md). Nothing pushed.

**Verified state (2026-11-18, D3-1 CLOSED — D3's rename list):** **D3-1 merged** `a16eea5` + `9a39fe3` +
`d941b51` (worker `ea0e230`/`a356534`/`3e80553`, independent `opencode-go/mimo-v2.6-flash` high review:
one request-changes round, both items closed; 12 files, one `@assay/web` changeset). The CSV review now
discloses the **per-file** rename list (`original → renamed`) before adoption, not just the rule. Because
no engine op reports the raw header row and `packages/**` is out of scope, the derivation is a **bounded
64 KiB head read** (`file.slice`) scanned as **one record** with the _sniffed_ dialect, and the list is
shown **only when the reconstruction equals `sniff.columns[].name` exactly** (count and order); ten named
bail-outs (no header, skipped rows, declared columns, unreadable file, incomplete record, unterminated
quote, escape at the window edge, ambiguous shape, column count, name mismatch) fall back to the behaviour
sentence plus one honest "could not be derived safely" line — **no path emits a partial list**. A new
golden fixture `fixtures/csv/quoted-newline.csv` (quoted delimiter **and** quoted newline, duplicate and
empty names; generator + manifest) pins the scan shape. The row also settled the **zero-based** empty-name
rule by measurement (`,a,b` → `column0,a,b`) and corrected EW-03I-b's shipped illustration ("becomes
column1, column2"), which was the second-column case only. Reviewer drills: the equality gate, the
`sniffedDialect` bypass (the payload carries option **text** — `(empty)`, `\n` as two chars), a 1-based
rule, an 8-byte cap, and — a real test gap — a `data-*` leak of a rename **original** that passed all 50
tests, now closed by a structural "every `data-*` must be a `csv-review-*` testid" rule plus both-halves
needles. Merged gates on `main`: format/lint clean, forced typecheck **20** (0 cached), unit **264 files /
4058 tests**, coverage **89.52 / 84.22 / 91.82 / 91.21** (exit 0; a first coverage run had one
unreproduced spawn failure in the pinned-CLI `row-diff-agreement` test — 8/8 green isolated in 1.3 s and
green on the next full run at higher load), forced build **12** (0 cached), docs **167/0**, ADR **51**,
browser **283 + 1 skip**, configured telemetry **7 passed / zero delivered**, restored stock **3 passed**
endpoint-free. **Carried as a new candidate row (ENG-3):** `packages/engine-duckdb/src/engine-executor.ts`
(~`:2471`) wrongly says empty dialect strings stay `''` — the sniffer reports the literal `(empty)` and
`NewLineDelimiter` as escape text — so `copy.ts`'s `'None'` is unreachable on a real engine and Quote/
Escape/Comment read `(empty)` in production; the reviewer notes that normalising engine-side would silently
disable this row's list (`decodeSniffedNewLine('')` → `'ambiguous-shape'`), so it needs coordination.
Worktree removed; nothing pushed.

**Verified state (2026-11-18, EW-04I CLOSED — EW-04D condition (vi) U1–U3 + the web half):** **EW-04I
merged** `52da4ca` + `9e62172` + `d0069be` (worker `4082677`/`aee54ff`/`5a9eb19`, independent
`opencode-go/mimo-v2.6-flash` high review: one request-changes round and one comment-accuracy round, both
closed; 26 files, +4634/−0 plus the fix round's 7 files, one `@assay/web` changeset). The editing surface
now offers `Repair a column…`: a native `<dialog>` captures the target column, an explicit trim code-point
set (the domain's four-code-point default or a user list — never `String.prototype.trim()`), and mapping
pairs; the domain's own typed, value-free refusals surface **without an engine call** (non-text column,

> 500 pairs, >16 code points, dead key, trim mismatch, identity). A preview shows **complete**
> `scanned / affected / unaffected` plus ≤10 before/after examples with the cap stated both ways, revision-
> tagged and refused stale **at the render and again at the commit boundary**; the export-budget projection
> (`rows × (prefix + plan pairs)` vs `MAX_REPAIR_EXPORT_CELL_WORK`) refuses pre-apply. Apply publishes
> exactly one history entry / one undo step through the existing `commitWithRollback` with an empty inverse
> and the `undo-by-refold` note (ADR 0050). **U1, U2 and U3 are pinned at four levels** (engine, hook,
> session, e2e). The review's central finding was real and is fixed: the affected-count predicate
> (`trim(v) ≠ v ∨ trim(v) ∈ liveKeys`) was **not** `repaired(v) ≠ v` — it over-counted the net-cancellation
> case (`trim=' '`, `M={a→' a '}`, value `' a '`), which also **bypassed U1 and appended a no-op entry**;
> the shipped predicate is now the exact two-term set-membership form `v IS NOT NULL ∧ ¬(t∈keys ∧ M[t]=v) ∧
¬(t∉keys ∧ t=v)` with no CASE chain (ADR 0051 rule 3), proven against the engine's composed wrap by a new
> real-engine differential test (the `repair-reader` pin the module doc had claimed but which did not exist).
> Merged gates on `main`: format/lint clean, forced typecheck **20** (0 cached), unit **263 files / 3989
> tests**, coverage **89.44 / 84.14 / 91.75 / 91.14** (floors pass, exit 0), forced build **12** (0 cached),
> docs links **167/0**, ADR **51**, browser **281 + 1 skip**, configured telemetry **7 passed / zero
> delivered**, restored stock **3 passed** endpoint-free. **Carried:** a future typed engine `repair-preview`
> count op should replace the web-layer composition (recorded as a candidate row — the reviewer judged the
> current reuse acceptable: composers, literals, identifiers and predicate grammar all come from engine
> exports); `apps/web/src/edit/op-summary.ts` still says repairs have "no web surface" and needs a one-line
> comment fix in a row that owns that path; the `.repair-*` CSS block has no dedicated axe leg. Worktree
> removed; nothing pushed.

**Verified state (2026-11-18, TB-2 CLOSED):** **TB-2 merged** `6e97d14` (worker `5b54127`,
independent `openai-codex/gpt-6-luna` high review, **approve, no observations**). The TB-1 batching is now a
pinned contract: a module-scope `cliSpawnCount` increments at `runCli`'s single `execFileSync` site, the
seeded test snapshots a delta around its corpus and asserts `=== CORPUS_SEEDS.length` (**8**, one CLI
process per seed), with the seeds hoisted verbatim (values and order unchanged). The reviewer reproduced
the decisive drill independently: forcing one spawn per query (960 processes) leaves **every corpus
assertion green** and fails **only** the pin at 28.60 s — still under the 45 s ceiling, which is exactly
the silent window TB-1 left. Test-only, one file (+45/−1); `vitest.config.ts` untouched; the `45_000`
ceiling, the four counters, per-history assertions and `QUERIES_PER_HISTORY` unchanged. Merged gates on
`main`: format/lint clean, forced typecheck **20** (0 cached), unit **253 files / 3897 tests**, coverage
**89.42 / 84.17 / 91.7 / 91.1** (exit 0), forced build **12** (0 cached), docs links **166/0**, ADR **50**.
Reviewer's three coverage runs were green with host load up to **40.3**. The browser suite and telemetry
legs were **not** run: a one-file test change cannot affect them. Worktree removed; nothing pushed.

**Verified state (2026-11-18, EW-03I-b CLOSED — D3's web half):** **EW-03I-b merged** `233dc6a` +
`e954d8c` (worker `77d9103`/`7a8029f`, independent `opencode-go/mimo-v2.6-flash` high review: one
request-changes round, three required items, all verified by the reviewer's own re-runs; 14 files,
+4375/−32, one `@assay/web` changeset). A second, explicit `Review CSV options…` control now sits beside
Open in the idle and ready surfaces; it opens a native `<dialog>` that only ever calls
`engineClient.csvPreview`, renders the engine's own sniff disclosure (delimiter/quote/escape/newline/
comment/skip/header/per-column types/dateformat/timestampformat and the `Prompt` as display text), the
effective option set, and a bounded sample (**50 rows**, cap taken from the response's `rowCap`, `hasMore`
respected, NULL never blank). Options compose through the engine's closed vocabulary — `parseCsvOptions`
is imported, never duplicated — so unknown/deferred/always-refused keys are unreachable and refused
pre-dispatch with the engine's value-free reason. Adoption is one `engine/open` with the reviewed set
(`sample_size` stripped), exactly once, blocked while the form/refusal/read state means the sample is
stale. Quick open is byte-identical: the plain path still calls `engineClient.open(source)` with **one
argument** (RTL + e2e wire pins). Copy carries every accepted ledger item (D3 rename behaviour, D5 no
locale inference, D6 empty and quoted-empty both NULL by default, D13/D8 no silent row-skip and "a sample
is not an evaluation of the whole file", D14 unsafe integers with the escape offered and nothing forced)
with literal pins plus a negative assertion that the surface never renders
"validated/checked/verified/confirmed" — the reviewer's drill made both assertions bite. **Catalog
neutrality is now asserted on a real engine path** (ready-state review: no delta across preview+Stop;
adoption moves the catalog by one user view, proving the probe is live). Merged gates on `main`: format/
lint clean, forced typecheck **20** (0 cached), unit **253 files / 3897 tests**, coverage **89.42 / 84.17 /
91.7 / 91.1** (floors 83/76/80/84; exit 0), forced build **12** (0 cached), docs links **166/0**, ADR
**50**, browser **275 + 1 skip**, configured telemetry **7 passed** with two aborted POSTs and zero
delivered, restored stock **3 passed** and endpoint-free. **Carried:** D3's "rename list" is disclosed as
rename _behaviour_ plus the engine's post-rename names (deriving a list needs a main-thread CSV parser —
forbidden; the envelope sanctioned this fallback); the ADR 0049 decision-4 abandonment-release divergence
stands (no host-reachable release; one staged preview retained until the next slot event/dispose, stated
in the changeset); and the review dialog's own `abandon()` generation bump (6 lines) closed the
Stop→unmount window. Worktree removed; nothing pushed.

**Verified state (2026-11-18, TB-1 CLOSED):** **TB-1 merged** `30b6564` + `4b147a1` (worker `730a4e1`,
independent `opencode-go/mimo-v2.6-flash` high review, two comment-only request-changes rounds). The
seeded U5 corpus now spawns the DuckDB CLI **8 times instead of ≈640** (`runCliBatched`: one process per
seed, 120 marker-delimited queries each, blocks asserted in input order and exactly one per query);
**960 queries still execute** and seeds, sessions, all four corpus counters, every assertion and the
explicit 45 s ceiling are unchanged (`vitest.config.ts` untouched). This row ran **first** because the
baseline at `ee65c54` was red on this host: the test timed out at 48.8 s and 53.2 s against its 45 s
budget under an unrelated load average ≈33 (isolated pass 32 s) — a test-budget failure outside any
runtime row. Reviewer evidence: three consecutive full coverage runs green at load 30→97 with
byte-identical 89.54/84.36/91.83/91.17, six instrumented legs at 4.7–7.0 s, four mutation drills and a
pre-fix baseline (17.65 s → 1.25–1.87 s solo). Merged gates on `main`: format/lint clean, forced
typecheck **20** (0 cached), unit **249 files / 3814 tests** green on three consecutive runs, coverage
**89.54 / 84.36 / 91.83 / 91.17** (exit 0), forced build **12** (0 cached), docs links **166/0**, ADR
**50**, browser **268 + 1 skip**, 0 failed. Two honest gaps: the **first** merged unit run had one
failure whose log I did not retain (unreproduced in three subsequent full runs — always save the log),
and the configured/restored telemetry legs were not run because a one-file test change cannot affect
them. Carry-over recorded for a future row: nothing pins the **spawn count**, so a revert to the old
per-history pattern would still pass at low load (45 s ceiling now ≈24–36x the solo cost). Worktree
removed; nothing pushed.

**Verified state (2026-11-18, EW-03I-a CLOSED):** **EW-03I-a merged** `ae0f6cf` + `a6059c6` + `4d56036`
(worker `645c109`/`e7f45d8`/`03034df`; independent gpt-6-luna xhigh, two request-changes rounds):
`csv-options.ts` (closed vocabulary, double validation, quoting, 100k inference budget with `-1`
refused), `engine/csv-preview` + options on `engine/open`, the single-slot `PreviewRegistry` (bare
`registerFileHandle`, no view, never `TableRegistry`, view-then-file best-effort release, acceptance-time
intent + generation covering queued previews), the sniff/sample payload, strict response-domain
validation, and six golden `fixtures/csv/` with generator + manifest. Merged gates on `main`: forced
typecheck **20** (0 cached), unit **249 files / 3814 tests**, coverage **89.54 / 84.36 / 91.83 / 91.17**
(the first coverage run had one unreproduced failure; two consecutive full reruns were green — the U5
seeded-history test is near its 20 s coverage budget), forced build **12** (0 cached), docs links
**165/0**, ADR **50**, browser **268 + 1 skip**, configured telemetry **7 passed** with zero deliveries,
restored stock **3 passed** endpoint-free. Carry-risk: the 100k budget bounds rows, not bytes/heap/time.
Worktree removed; nothing pushed.

**Verified state (2026-11-17, U5 CLOSED — EW-04D condition (vii)):** **U5-first slice merged**
`94128b2` + `120af28` + `6688f71` (worker `39cd973`/`779152f`/`75d2bff`; independent
gpt-6-luna xhigh, two request-changes rounds: split-form cast-check conditionality and per-layer
exception semantics, then the wrap-input cast operand and P1 non-vacuity). It adds the `column-repair`
op, forward fold/masking, ADR 0050's undo-by-refold + per-kind table, stacked repair layers, the D17
literal rewrite, D16's wrapped `DESCRIBE` + split-form cast check, caps and the projected-rows export
budget (1e9), the shared P1 arm and the barrel exports. Merged gates on `main`: forced typecheck **20**
(0 cached), unit **248 files / 3737 tests**, coverage **89.50 / 84.20 / 91.88 / 91.12**, forced build
**12** (0 cached), docs links **165/0**, ADR **50**, browser **268 + 1 skip**, configured telemetry **7
passed** with zero deliveries, restored stock **3 passed** endpoint-free. Residual: the seeded-history
test sits near its 45 s budget (46–47 s observed twice in review) — a test-budget follow-up is
advisable. Worktree removed; nothing pushed.

**Verified state (2026-11-16, R2 CLOSED):** **R2 merged** `0f77e38` + `a17f3a3` (worker `7437c4d`/`2daf5ca`):
both projection helpers now guard DuckDB's timestamp infinity sentinels for `Timestamp<SECOND>`,
`<MILLISECOND>` and `<MICROSECOND>` at the projection boundary, honouring Arrow validity first so NULL
stays NULL; the delivered negative sentinel is `-9223372036854775807` (int64-min reserved and diverted
defensively), and `Timestamp<NANOSECOND>` stays raw. One independent `openai-codex/gpt-6-luna` xhigh
review round requested changes on the NULL-validity order and was closed by mutation. Merged gates on
`main`: forced typecheck **20** (0 cached), unit **246 files / 3672 tests**, coverage **89.33 / 84.05 /
91.67 / 90.99**, forced build **12** (0 cached), docs links **164/0**, ADR **50**, browser **268 + 1
skip**, configured telemetry **7 passed** with zero deliveries, restored stock **3 passed** endpoint-free.
Generated fixture `temporal-infinity.parquet` + 7 unit tests + 3 real-engine specs. Worktree removed;
nothing pushed.

**Verified state (2026-11-15, post-R1 wave 1):** **EW-02I merged** `fd5a92a` (worker `3112862`): the
three accepted EW-02D sentences are appended (SQL hint, validation intro, pipeline open-dataset span),
with literal tests and one changeset; independent `openai-codex/gpt-6-luna` xhigh review approved after
two mutation drills (delete/reword one sentence → its literal test fails; byte-identical restoration).
Merged gates on `main`: format/lint clean, forced typecheck **20** (0 cached), unit **246 files / 3664
tests**, coverage **89.34 / 84.05 / 91.66 / 91.00**, forced build **12** (0 cached), docs links
**163/0**, ADR **49**, browser **265 + 1 skip**, configured telemetry **7 passed** with zero deliveries,
restored stock **3 passed** endpoint-free. Delivered read-only and independently reviewed: the
[R2 infinity probe](handoff/20261114-r2-infinity-probe.md) (review fixes applied: all three throwing
timestamp units, not just microseconds), the [D16/D17 composition probe](handoff/20261114-d16-d17-composition-probe.md)
(review-approved; split-form cast check scoped to repair-composed columns is load-bearing), and
**ADR 0049** (CSV options/preview/retention) plus **ADR 0050** (undo-by-refold), both **Proposed** with
open questions. The R2 web/grid row is in flight on `r2-infinity`. Nothing pushed.

**Verified state (2026-11-14, R1 CLOSED):** **R1-B merged** `5426979` (desktop `eh`-only vendored
set; real-VS-Code e2e and all three spike modes green at merge), **R1-A merged** `b0b78bc`
(capability-guarded `eh`/`mvp` bundle selection; real engine failure text; platform-tagged extension
fixture; two review rounds) and **R1-C merged** `837b638` (pre-commit edit-value refusal;
serialized mutation chain; three review rounds + comment-only verification). Merged gates: forced
typecheck **20** (0 cached), unit **245 files / 3651 tests**, coverage **89.33 / 84.04 / 91.65 /
90.99**, forced build **12** (0 cached), docs links **156/0**, ADR **48**, browser **264 + 1 skip**,
configured telemetry **7 passed** with zero deliveries, restored stock **76 passed**; the merged
browser run's two page-load flakes re-ran 19/19 and the merged coverage flake re-ran green. Desktop:
package build, runtime 9/9, real-VS-Code e2e PASS, normal spike + `missing-extension` exit 0,
`eh-boot-failure` exit 1. Record:
[R1 masked engine errors](handoff/20261114-r1-masked-engine-errors.md). Nothing pushed.

**Verified state (2026-11-13, essential-workbench first wave):** **WF-06 merged** `ba36091` (worker `3b84bf7` + `2eebfc9`/`dcda9bf`/`d4526ba`; independent `openai-codex/gpt-6-luna` xhigh **approve** round 3). Merged gates: forced typecheck **20** (0 cached), unit **245 files / 3629 tests**, coverage **89.31 / 84.02 / 91.65 / 90.97**, forced build **12** (0 cached), docs links **153/0**, ADR **47**, browser **264 + 1 skip**, configured telemetry **7 passed** with zero deliveries, restored stock **76 passed**. Two test-only amendments were granted and reviewer-verified (A1: five pre-existing App unit tests whose scenarios the lifecycle replaces, four setup-only and one contract-mandated assertion replacement; A2: two disclosure-dismissal setup lines). **EW-02D/03D/04D delivered** as design-only contracts ([scope/copy](handoff/20261113-ew02-scope-contract.md), [CSV](handoff/20261113-ew03-csv-contract.md), [bulk](handoff/20261113-ew04-bulk-contract.md)) after 2/4/7 review rounds; their 3 proposals, 15 and 17 decisions remain maintainer-owned and no successor runtime row is authorized. Record: [EW-10](handoff/20261113-ew10-first-wave-integration.md). Nothing pushed.

**Verified state (2026-11-10, web follow-up subset):** WF-00 preflight green at `76c1945`; **WF-02** pipeline
label honesty merged `b65e304`; **WF-01** exact-precision temporal display merged `b6b773d` (one request-changes
round: an integral `ms*1000` is not evidence of recovery, so `TIMESTAMP_NS` always renders raw); **WF-01P** read-only
matrix delivered; **WF-05** successor contract verified after four review rounds; **ADR 0047** accepted (unbounded
retained engine tables, no release primitive); **WF-10** closed for the selected subset. Latest full gates at
`b6b773d`: forced typecheck **20**, unit **238 files / 3554**, coverage **89.15 / 83.92 / 91.49 / 90.75**, build
**12**, browser **253 + 1 skip**, doc links **146/0**, ADRs **47**. **WF-06 is READY but unauthorised** (a verified
contract is not dispatch authority); WF-03/WF-04/WF-07 need their WFD decisions, WF-08/WF-09/WF-O1/WF-O2 are
unselected, `TIMESTAMP 'infinity'` has no owning row, and RD-T07 remains an unsatisfied limitation.

**Verified state (2026-10-19):** slice 2 CLOSED with ptv2-8 (exit acceptance) integrated as `bce449f` after an independent reviewer approve (one request-changes round added independently-normalized refusal evidence). Forced typecheck **20**, unit **3027/191**, coverage **87.84/81.97/88.65/89.29** above floors, build **12**, browser **175 + 1 skip**, native **9**, spike **15 pins**, real-VSCode **10/10 scenarios** (full MVP-scenario-11 chain: validate 1/0/1/0 → confirmed-key diff 1/1/1 → report + copy delivery; offline JSON/JSONL opens; six staged-diff installed-CLI legs; acceptance agreement). Closure records: [slice-2 queue](handoff/20261014-ptv-slice2-queue.md) and the [G0-readiness/recorded-gap batch](handoff/20261019-g0-readiness-queue.md). **164 pending changesets at that date (live count 172 on 2026-10-29)**, doc links **107/0** at that date, ADRs **46**.

**UX/UI programme verified state (2026-11-03):** both UX queues' runtime rows are **CLOSED** — usability **ug-1…ug-23 (23/23)** and visual **uxv-0…uxv-5** — so every requirement in the [implementation spec](../product/09-ux-ui-implementation-spec.md) (R-01…R-16) is implemented and merged-verified. Last code verification (clean worktree `cd4fb3f`…`6457113`, default ports, `CI=1 pnpm exec playwright test --retries=0`): **227 unit files / 3408 tests, e2e 217 passed + 1 skipped, coverage 89.15/83.89/91.42/90.73** (floors unchanged), docs links **120/0**, ADR **46**, **192** changesets. uxv-5 added one documentation file only ([rehearsal pack](../product/10-ux-ui-demo-rehearsal.md)), verified docs-only (links/prettier/ADR index) with no runtime delta. Deferred by design: **uxv-6** (SQL sizing) and the overlay-aware profile candidate are design-only and need a maintainer decision before any code. Records: [usability queue](handoff/20261026-usability-queue.md) §1/§2/§5, [visual queue](handoff/20261026-ux-ui-execution-queue.md) §2/§4, [pickup pack](handoff/20261026-ux-ui-pickup-prompts.md), and §6/§9 above.

**Latest audit-follow-up verification (2026-11-04):** ux-a1…ux-a3 are **CLOSED**. Last verified
code is `fc6fd0f` (native disclosure modal lifecycle and explicit record-open focus, including a
reviewer-discovered stale-render race fix). Clean isolated merged gates: **230 unit files / 3441
tests**, e2e **219 passed + 1 skipped**, coverage **89.19/83.90/91.47/90.78**, docs links **121/0**,
ADR **46**, **193** pending changesets. Configured disclosure **6 passed** in both schemes with
collector routes aborted before navigation; original AA legs logged 4 aborted attempts, 0 delivered.
Stock restored endpoint-free, **31 focused stock legs passed**; direct web typecheck also passed.
Logs `/tmp/assay-uxa3-merged-logs/`. No active row remains in the audit queue; optional future QoL is
listed there and is not implicitly authorized. That local verification did not establish remote
CI success; the later push/run observation below supersedes the old billing-block assumption.

**Push / remote CI (2026-11-04 integration episode):** the user authorized adopting the remaining
README/usage-SVG and optional `.dsh` skills, and a normal, non-force `main` push. The prior verified
push before this episode was `dee10f8` (2026-10-29). The normal push to `1769a71` succeeded;
local HEAD and `git ls-remote` agreed and divergence was 0/0 before this status-note update.
The earlier pre-import tip `af985f7` was 75 ahead / 0 behind: a dated fact, not a live counter.
Verify subsequent documentation pushes by
comparing `git rev-parse HEAD` with `git ls-remote --heads origin main`; no blanket permission for
publication, visibility, billing, tags or force-push follows from this authorization.

The previously foreign files are now adopted with user authorization: the README/diagram no longer
advertise Arrow/Feather input; the optional developer skills retain both upstream MIT notices and
explicitly defer to project policy. The gate skill now names the complete runtime gate, not just
three checks. Repository-root `pnpm format:check` passes after formatting the imported skill files;
there is no longer a foreign `.dsh` formatting exception. Exact original upstream import revision
was not recorded and is not claimed. Historical preservation notes below describe earlier episodes.

**Remote CI observation (2026-11-04):** [run 41758900607](https://github.com/minghao51/assay/actions/runs/41758900607)
for pushed `1769a71` was **in progress**, with checkout/setup/dependency installation completed and
all four jobs executing (including the new configured-telemetry job). Thus the historical
before-any-steps billing failure does **not** describe this observed run. Its conclusion was still
pending; do not infer remote green or claim the account's billing configuration was changed by an
agent. Later documentation pushes may supersede/cancel this run under the workflow concurrency
policy: check the run matching the current remote HEAD, not merely the latest remembered run ID.

Historical M6 evidence is preserved: [38615821301](https://github.com/minghao51/assay/actions/runs/38615821301)
and [38616340554](https://github.com/minghao51/assay/actions/runs/38616340554) failed before steps on
payment/spending-limit annotations, deferred by the user on 2026-10-15. [M6](manual-actions.md) now
awaits latest-main CI verification; account actions remain human-only if an access failure recurs.
No billing, visibility, publication or force-push change is authorized. Local green is not remote green.
Dependabot triage remains separate; this push did not merge dependency branches.

**Release boundary:** complete local CLI tarball closure is verified, but
registry distribution of private runtime dependencies remains an explicit
release-policy blocker. Local artifact/harness proof is not publication approval.

## 3. Decision ledger

The [roadmap §7](../product/03-execution-roadmap.md) and
[maintainer rulings](handoff/20260926-maintainer-rulings.md) are authoritative.
D13 keeps `DataEngine` as a target with compatibility pins; D17/D19 bind DCR v1;
D18 authorizes the desktop-extension webview, not vscode-web. Do not re-decide
these or widen publication/telemetry boundaries in a packaging fix.

## 4. Environment and tooling

- Development requires Node 24 (root policy `^24.0.0`; tested **24.13.0** on this host). Product
  manifests declare the same `node: "^24.0.0"` line (2026-11-21: the old `>=22` floor was never
  exerciseable here and was narrowed; `current-state:check` fact 6 enforces it) — see the
  [node support contract](handoff/20261120-node-support-contract.md). pnpm **11.26.0** via corepack.
- `DUCKDB=/tmp/duckdb` (pinned CLI **1.5.5**) for generated large fixtures and
  real-engine tests. Regenerate committed Parquet deliberately and verify digests.
- Playwright Chromium must be installed; e2e serves built output, so build first.
- Desktop VS Code verification needs `xvfb-run` when headless. The canonical
  cache is `~/.vscode-test/vscode-linux-x64-1.130.0`; see the
  [clean-worktree runbook](../../apps/vscode/README.md).
- Host-load timeout flakes are recorded in the
  [October 11 snapshot](handoff/20261011-next-steps.md) §5. Re-run isolated and
  escalate recurring signatures; do not silently ignore failures.
- Worker roster: **current user-requested roster (2026-11-01)** — implementer
  **`opencode-go/deepseek-v4.1-flash`**, independent reviewer
  **`opencode-go/mimo-v2.6-flash` at thinking high** (switched from `openai-codex/gpt-6-luna`
  on 2026-10-31 when the Luna credit was exhausted; the switch is recorded per row); the same
  model never both implements and reviews. The earlier maintainer preference (2026-10-17:
  `zai/glm-5.3-flash` first, Luna reviewer; Luna implements with parent review when the GLM lane
  429s) is historical.
  Serialized dispatches; briefs/logs in `/tmp`. Push authorization is episode-specific:
  this episode authorizes a normal `main` push; verify current remote SHA equality rather than reusing historical ahead/behind counts.
  **Workers never push**, and publication remains
  unauthorized.

## 5. Definition of done

Follow [AGENTS.md](../../AGENTS.md) and operating-model §7.3: format, lint,
typecheck, unit tests and build green; coverage floors preserved; doc links and
ADR index current. Run relevant e2e/harnesses for behavior changes. Workers do
not approve their own changes. Package changes need changesets; dataset-shape
bugs need minimal golden fixtures and regression pins. Durable decisions need
an ADR, never a silent rewrite of an accepted decision.

## 6. Task queues

**Current successor index (2026-11-21):** [20261121-successor-queue.md](handoff/20261121-successor-queue.md)
classifies all remaining work (design-ready, spec-first, decision-first, gated) and carries the
local-verification protocol for the billing-blocked remote CI. It selects nothing.

### Active

**Post-R1 runtime wave — closed rows and the remaining queue (2026-11-18).** **EW-02I** (`fd5a92a`),
**R2** (`0f77e38`/`a17f3a3`), **U5** (`94128b2`/`120af28`/`6688f71`, EW-04D condition vii), **EW-03I-a**
(`ae0f6cf`/`a6059c6`/`4d56036`), **TB-1** (`30b6564`/`4b147a1`) and **EW-03I-b** (`233dc6a`/`e954d8c`)
are merged; **ADR 0049/0050** are Accepted. TB-1 ran first because its flake made the baseline red on this
host; EW-03I-b closed D3's web half. The cold-pickup index, remaining queue, dispatch order and P0–P6
paste-ready prompts are in the [post-EW-03I-a pickup](handoff/20261118-post-ew03ia-pickup.md) (its
prompts are historical — see the do-not-dispatch label there). Corrected 2026-11-20: the rows listed
here as remaining have all since closed — **EW-04I** `52da4ca`+`9e62172`+`d0069be`, **TB-2** `6e97d14`,
**ENG-1** `f2fb523`+`81bb8dc` (ADR 0049 option-C amendment), **D3-1** `a16eea5`+`9a39fe3`+`d941b51`,
**ADR 0051 Accepted**; the recorded-but-unselected remainder is **ENG-2** (typed `repair-preview`
count op). **ENG-3** (`(empty)` dialect payload) closed on 2026-11-20 with the improvement-plan B02
slice (`407c59f` + `c344b16` — wire representation retained, engine comment corrected, web display
adapter). R13 stays unselected. Nothing pushed.

**R1 CLOSED — honest engine failure text (2026-11-14).** The maintainer selected R1 (masked browser
SQL errors, `ReferenceError: _setThrew is not defined`) and approved
[ADR 0048](../../docs/adr/0048-engine-bundle-selection-and-honest-error-text.md) (**Accepted**). All
three rows are merged: **R1-C `837b638`** (pre-commit edit-value check: serialized mutation chain, no
unchecked activation path), **R1-A `b0b78bc`** (capability-guarded `eh`/`mvp` selection, real engine
text, absolute `wasm_eh` pins), **R1-B `5426979`** (desktop `eh`-only vendored set, `wasm_eh`
autoload paths, drill evidence restored). Root cause fixed by asset selection (the published `mvp`
glue calls five exception-library identifiers the wasm exports but never binds). Evidence and the
review rounds: [R1 record](handoff/20261114-r1-masked-engine-errors.md). Nothing pushed.

**EW-04D condition (i) measured — U4 (2026-11-14, read-only).** The CASE-arm probe on the shipped
`eh` bundle answers U4: 500 arms cost ~15 ms planning + ~17 ms execution for a 1,000-row window and
the planner stays linear through 30,000 arms (no arm-class cliff; the cited UNION-branch abort is a
different node class, as EW-04D warned). The export path is the real cost (~4.0 s at m=500 over 2 M
rows), and multi-repair prefixes are only cheap as **stacked projection layers** — the
one-expression nesting reading duplicates the inner wrap and OOMs at three repairs. Record:
[U4 arm-class probe](handoff/20261114-u4-arm-class-probe.md). Conditions (ii)–(vii) remain open; no
decision taken.

**Essential workbench — first wave CLOSED 2026-11-13.** [EW-00/EW-10](handoff/20261113-ew10-first-wave-integration.md) owns the baseline and integration evidence; [product/16](../product/16-essential-workbench-first-wave-spec.md) owns requirements/reservations and still bounds any successor. **WF-06 merged** at `ba36091` after independent review round 3 and merged gates (245 files/3629 tests, 264+1 browser, both telemetry legs). **EW-02D/03D/04D delivered** ([scope/copy](handoff/20261113-ew02-scope-contract.md), [CSV](handoff/20261113-ew03-csv-contract.md), [bulk](handoff/20261113-ew04-bulk-contract.md)) as design-only contracts; their runtime successors stay blocked on maintainer acceptance/decisions and a new brief, and EW-05…08 remain unselected. The older WF queue below remains evidence for completed work and other pending decisions, not a second dispatch authority.

**Web-interface follow-up — subset executed, remainder decision-gated (2026-11-10).** The
[approval record](handoff/20261110-web-followup-approval.md) records the maintainer's dated decisions
(WFD-01=B, WFD-02=A, WFD-06=B, WFD-08 label-only, WFD-09 subset) and the executed evidence: **WF-00** preflight
(`76c1945`), **WF-02** pipeline-label honesty (`b65e304`), **WF-01** exact-precision temporal display (`b6b773d`),
read-only **WF-01P** matrix, **WF-05** verified contract
([v5](handoff/20261110-wf05-replacement-contract.md)) with **ADR 0047** accepted, and **WF-10** closure for that
subset ([record](handoff/20261110-wf10-selected-closure.md)). Dispatch only rows that record marks READY:
**WF-06** (replacement runtime) is now selected in the [first-wave handoff](handoff/20261113-essential-workbench-pickup.md), which supplies its brief; green EW-00 gates and a filled dispatch envelope are still required. **WF-03/04/07** need
WFD-05/03/07 decisions; **WF-08/09/WF-O1/O2** are unselected. Current open asks are indexed in
[open-asks §0](handoff/20261019-open-asks.md). No participant or AT evidence exists (RD-T07), and nothing is pushed.
The historical queues below remain closed records, not a second dispatch list.

**SVG vision follow-on — planning only (2026-11-04).** The [SVG pack](../../assests/svg/README.md) now has a proposed [implementation map](handoff/20261104-svg-implementation-map.md), [specification](../product/11-svg-implementation-spec.md) and [pickup prompts](handoff/20261104-svg-pickup-prompts.md). Following the user's openness to larger UI changes, the [stack/UX review](../product/12-workbench-redesign-review.md) recommends validating a bounded task-led redesign (rd-0…rd-7); conservative Phase A (sv-0…sv-7) remains a fallback, not its prerequisite. The map now separates design/IA selection from runtime scope and corrects snapshot/no-op/filter-draft assumptions against actual source. Existing engine/session/data guarantees remain; selected structural changes need explicit UI/ADR decisions. No runtime task is claimed or authorized by authoring the pack; optional DCR inspection/dirty-replacement protection, deferred SQL/profile work and future/gated tracks remain separate decisions. This does not reopen or change the closure of the programmes below.

**rd-0…rd-2 design checkpoint complete (2026-11-04, docs/prototypes only).** Authorized design work produced the [design record](../product/13-workbench-redesign-design-record.md) (source-qualified friction inventory, recommended IA **B** — four task goals in the existing tools-left pane with the grid/record composition unchanged — and A as the explicit fallback), two isolated keyboard-operable [prototypes](../../assests/prototypes/README.md), and the [rd-2 usability protocol](handoff/20261104-rd2-usability-protocol.md). No participant session ran, so **RD-T07 remains unsatisfied**; the heuristic walkthrough is recorded as non-evidence. No production runtime, ADR, dependency, gate, push or release change was made, and conservative `sv-*` Phase A was not executed. The checkpoint was independently reviewed (`openai-codex/gpt-6-luna` xhigh; three request-changes rounds → **approved**, record in the design record §8) with no runtime/ADR/dependency/commit change. **Resolved 2026-11-04 under the delegated instruction:** SV-D08 = B (task-led), UI-RD-01 recorded, copy approved, SV-D01 = rd-3 + rd-4 only — see the [decisions and runtime scope](handoff/20261104-rd-decisions-and-runtime-scope.md). rd-3b (deferred conditional visibility), rd-5…rd-7 and optional SV-D02…SV-D05 remain OPEN/unauthorized.

**rd-3/rd-4 first runtime slice CLOSED and merged-verified (2026-11-04, delegated).** Committed as `51ff36e` (design pack `d441fc3`), nothing pushed. Merged gates re-run from a clean worktree at that revision (not reused from the implementation episode): format/lint 0, typecheck **20/20** and build **12/12** both forced `0 cached`, unit **235 files / 3494 tests**, coverage **89.10/83.86/91.39/90.68** (floors unchanged), full Playwright **223 passed + 1 skipped, 0 failed** (`DUCKDB=/tmp/duckdb`, ports 4673/4679/4680), docs links **129/0**, ADR **46**, plus the configured-telemetry leg (**6 passed**, 2 collector POSTs aborted) and the restored stock rebuild (**0** endpoint hits, affected stock specs **46 passed**). Full record: [map §6.4](handoff/20261104-svg-implementation-map.md). Independent review was `gpt-6-luna` xhigh (two request-changes rounds → approved). Implemented: task radio group + task-scoped section links, `DatasetContextBar` with one next action, `Back to findings`, task-aware reveal, approved stale copy, History-before-Export, and a 360px grid reserve keeping the 1024×700 first-paint contract. Conditional hiding stays deferred. **rd-3b CLOSED (2026-11-04, merged `0b22024`)** — conditional task exposure at ≥1024px shipped exactly as the [contract](handoff/20261104-rd3b-conditional-visibility-contract.md) specified, independently approved by `gpt-6-luna` xhigh (approve, own gates, own mutation), with sections still mounted and <1024px unfiltered. Merged gates: [map §6.5](handoff/20261104-svg-implementation-map.md) — unit **236 files / 3506 tests**, coverage **89.10/83.86/91.40/90.68**, full browser **233 passed + 1 skipped** (a first run had one unexplained intermittent Parquet-open failure, triaged and preserved, not claimed away), configured telemetry **6 passed** and restored stock **0** endpoint hits. Runtime record: [design record §10](../product/13-workbench-redesign-design-record.md). **rd-3c AUTHORIZED (2026-11-04, baseline `5397b9b`)** — the maintainer selected option A for the feedback gap the rd-3b review recorded: on a durable edit error the shell reveals the Editing section through the existing seam, once per error, **without moving focus** ([contract](handoff/20261104-rd3c-edit-feedback.md), [decisions §8](handoff/20261104-rd-decisions-and-runtime-scope.md)). Pending-change detail stays task-local by decision. **rd-3c CLOSED (2026-11-04, merged `acc8aff`)** — the durable edit error is reachable from every task again: the shell reveals the Editing section (activate Change, expand, scroll) once per error, without moving focus; unit truth table plus a browser spec pinned from the Explore default. Independent review needed two rounds — the first implementation only switched the task without scrolling — and approved after an opt-in scroll option and its own mutation proof. Merged gates: [map §6.6](handoff/20261104-svg-implementation-map.md) — unit **236 files / 3511 tests**, coverage **89.11/83.87/91.40/90.69**, full browser **234 passed + 1 skipped**, configured telemetry **6 passed**, restored stock **80** affected passed. **hf-1 CLOSED (merged `ea38938`):** the e2e open path no longer touches `extensions.duckdb.org` — a shared fixture serves the committed, checksum-pinned DuckDB-WASM extensions through a per-context route and aborts unknown paths loudly, so the browser gate is deterministic (**two consecutive full runs: 237 passed + 1 skipped, 0 failed**). Tests-only; production and the web bundle are unchanged, and web-side offline parity remains an unauthorized product decision. **rd-5 CLOSED (2026-11-04, merged `c8ca73a`)** — the compare journey now names its sides: the three approved D1 labels give “open dataset (A)” / “comparison file (B)” (value-free, no duplicated count), with exact-string pins, and a new J3 journey binds compare → stale → rerun → reviewed export to the task strip (Explore → Check → … → bar Export lands in Change with the whole-effective-dataset dialog). Merged gates: [map §6.7](handoff/20261104-svg-implementation-map.md) — unit **236 files / 3514 tests**, full browser **238 passed + 1 skipped, 0 failed**. Runtime record: [design record §12](../product/13-workbench-redesign-design-record.md), including the recorded D2 limitation (the bar cannot see a staged-but-unrun comparison). **Still UNAUTHORIZED:** rd-6, rd-7 and SV-D02…SV-D05; **RD-T07** (human usability) remains unsatisfied. The approved context-bar copy table is now machine-enforced (`APPROVED_COPY` in `next-action.test.ts`, full input cross-product, set equality both ways), including the one comparison state recorded as an integration amendment. rd-5…rd-7 and optional SV-D02…SV-D05 remain OPEN and unauthorized, and no human usability evidence exists (RD-T07 unsatisfied).

**Redesign remainder — RESOLVED 2026-11-04 (all twelve as recommended).** The [decision sheet](handoff/20261104-rd-open-decisions.md) is now a record, not an ask: rd-6 reuses the existing pipeline surfaces (SV-D02 stays closed), rd-7 ships minimal native-dialog Help with the performance baseline pinned and **RD-T07 recorded as an accepted limitation** (no usability claim), web offline parity and the rd-5 bar gap stay recorded, SV-D03/04/05 stay deferred, and SV-D07 gets a documentation/manifest truth fix only. Work goes to **new agents**, rd-6 before rd-7, with the `apps/vscode` truth fix disjoint and parallel. Nothing is pushed.

**WORKBENCH REDESIGN COMPLETE (2026-11-04).** rd-7 merged as `2ddd67a` (+ test pin `de342da`), independently approved after two request-changes rounds; gates in [map §6.10](handoff/20261104-svg-implementation-map.md), record in [design record §14](../product/13-workbench-redesign-design-record.md). The redesign now delivers the task-led IA (rd-3/rd-3b), the repair-recheck journey (rd-4), the A/B compare and reviewed export (rd-5), the pipeline/Prepare context (rd-6), and one minimal native-dialog Help with modal arbitration (rd-7), plus a deterministic e2e harness (hf-1) and a truthful VS Code format surface (D-10). **No human usability evidence exists** — RD-T07 is an accepted limitation and no usability claim is made anywhere. Recorded and deliberately open: D-13/D-14 (pipeline display labels), the rd-5 D2 bar gap, the bar's pipeline blindness, and the panel-recovery-only close focus. Nothing is pushed.

**Process lesson from rd-7 (for later slices):** a config-source pin is a unit test. Changing a config file (the configured telemetry leg's `testMatch`) required the **unit** suite, not just that leg's own run; both the implementation and the review omitted it, and the merged run caught the stale pin. Prefer making such pins require the full set (both discovery patterns), not just the old one.

**Superseded pickup (kept as the slice briefing record):** rd-7 was READY FOR DISPATCH on 2026-11-04 and is now closed; do not dispatch it again. The Help copy was **approved byte-exact** (decisions §13, D-15) and the [rd-7 contract](handoff/20261104-rd7-help-close-contract.md) has no open decision. A self-contained next-agent briefing — read order, approved strings, file reservation, invariants, gates including both telemetry legs, review protocol, stop conditions and the cumulative RD-R/RD-T closure accounting — is in the [rd-7 pickup](handoff/20261104-rd7-pickup.md). **rd-6 also CLOSED (merged `570e9be`)**: the Prepare journey is bound to the task strip, test-only, with two pre-existing pipeline display defects recorded as D-13/D-14 rather than silently fixed.

**D-10 CLOSED (2026-11-04, merged `7105963`)** — the VS Code surface no longer claims Arrow-family **input** it cannot read: manifest patterns, description, README, dialog labels and the unsupported-format text name the four engine-proven formats, with a truth test that reads the real manifest and fails if a claim returns. Export, transport and result-type statements are untouched, Arrow input stays unimplemented (SV-F07), and the dated historical queue wording is deliberately left as history. Merged gates: [map §6.8](handoff/20261104-svg-implementation-map.md). **rd-6 is in review; rd-7 is queued after it.**

**Superseded ask (kept for history):** the remainder decisions were listed as pending until the maintainer resolved them on 2026-11-04. rd-3/rd-3b/rd-3c/rd-4/rd-5 and hf-1 are closed; what remains is a decision set, not a backlog. Options, trade-offs and recommendations for all twelve open items — rd-6 scope/SV-D02, the RD-T07 human-evidence choice, rd-7 Help and performance budget, web offline parity, rd-5's recorded bar gap, SV-D03/04/05, SV-D07, run-origin metadata and push/publication — are consolidated in the [redesign remainder decision sheet](handoff/20261104-rd-open-decisions.md), including paste-ready authorization lines and an explicit “not pending” list.

**UX/UI programme: COMPLETE (2026-11-03).** Both queues' runtime rows are CLOSED and merged-verified — usability **ug-1…ug-23 (23/23)** and visual **uxv-0…uxv-5** — so every requirement in the [implementation spec](../product/09-ux-ui-implementation-spec.md) (R-01…R-16) is implemented. The original programme's deferred candidates still need a maintainer decision: **uxv-6** (SQL sizing, UX-D2) and the overlay-aware profile candidate. Current verified state: §2; per-row evidence: the two queue files and §9; the rehearsal deliverable is [product/10](../product/10-ux-ui-demo-rehearsal.md). The paragraphs below keep the per-row record.

[Usability queue](handoff/20261026-usability-queue.md): **closed** —
23 rows (ug-1…ug-23; **23 CLOSED: ug-1/2/3/4/5/6/7/8/9/10/11/12/13/14/15/16/17/18/19/20/21/22/23**, 0 open,
none decision-blocked — **batch complete** — all three lanes closed) across three lanes (Shell /
Grid / Panels) owning the
[usability gap review](../reviews/2026-10-26-usability-gap-review.md) findings UG-1…UG-37
(first-run contract, affordance visibility, failure containment, journey coherence). Read
the queue's §2 lane rules, §3 standing constraints and §5 execution clarifications before
claiming. **UX/UI pickup pack (2026-10-26, docs only):**
[implementation spec](../product/09-ux-ui-implementation-spec.md),
[visual execution queue](handoff/20261026-ux-ui-execution-queue.md) and
[retired pickup prompts](handoff/20261026-ux-ui-pickup-prompts.md).
Baseline **recorded 2026-10-26 at `7d8e1ca`** (clean tree; six gates, coverage, docs/ADR checks
green: 3029 unit / 175 e2e passed). **ug-1 integrated at `e92c0dd`, ug-2 at `8e5fd62`, ug-7 at
`9c29da4`** after independent review (ug-7 needed a test-only amendment for the new-dataset
recovery-reset pin); merged gates 193 unit files / 3056 tests, e2e 180 passed + 1 skipped,
coverage 87.98/82.08/88.89/89.46 at that historical checkpoint. **ug-7 evidence follow-up** landed
at `8367fbd`; **ug-3** at `5253c06`. **ug-8** is **CLOSED 2026-10-28** — code `cb64c32` was independently approved, and its merged gate was unblocked by test-only **gd-1** `b6fb78a` (dedicated `cli-integration` vitest project budget + contracts fuzz budget; the failure was a 5000 ms harness ceiling against six compiled-CLI spawns, proven by `--maxWorkers=4` green and a 5000 ms mutation drill). **Runtime baseline recorded at `385649b`** (not the current main tip — later docs-only commits follow; clean isolated worktree, free ports 4573/4579/4580): **195 unit files / 3089 tests, e2e 185 passed + 1 skipped, coverage 88.08/82.24/89.08/89.60, docs links 116/0 at that revision (current docs pack 117/0), ADR 46, 172 changesets — all gates exit 0** (`/tmp/assay-merged-48/`, `/tmp/assay-merged-ug13/`, `/tmp/assay-merged-ug9/`). **ug-13 (Shell) CLOSED 2026-10-29** at `36cead3` + test-only amendment `793ba90` after two independent reviews (R-14 purpose subtitles on all twelve collapsed section headers, Record dock closed-state hint with a pinned lifecycle, no Record rename). **ug-9 (Panels) CLOSED 2026-10-29** at `71fa03a` + Critical fix `385649b`: R-15 pipeline binding continues the journey (source/validate primaries bind from App-held state with a zero-picker-call proof; the failed-gate cross-link loads the run-start contract snapshot — the reviewer's live-binding rebind defect closed and pinned; first DCR mention expands with a purpose sentence). **ug-14 (Shell) CLOSED 2026-10-30** at `c694eca` (worker `deepseek-v4.1-flash` → independent `gpt-6-luna` xhigh reviewer, two request-changes rounds → approve; code `5439107` + fixes `edf07a5`, `00f045e`, `c694eca`): `open-error` shows a classified one-line cause with the exact `Choose a different file…` retry re-entering the guarded open chain, raw detail only in a collapsed `<details>` (synthetic corrupt fixture, component + real-picker e2e); the shared `engineErrorLine`/`engineErrorMessage`/`classifyOpenFailure` helper is adopted by open/SQL/profile/filter and the validation/diff call sites (UG-25 “edit” leak gone; DOM file-read names threaded through `Phase['error'].errorName`). Merged verification at `c694eca` (clean worktree, default ports): **199 unit files / 3121 tests, e2e 186 passed + 1 skipped on two consecutive fresh-server runs (`CI=1 --retries=0`), coverage 88.58/82.72/89.81/90.13, docs 117/0, ADR 46, 173 changesets — all gates exit 0** (`/tmp/assay-ug14-merged/`). **ug-15 (Shell) CLOSED 2026-10-30** at `8a38e0e` (worker `deepseek-v4.1-flash` → independent `gpt-6-luna` xhigh reviewer, one request-changes round → approve; code `1261bdb` + fix `8a38e0e`): a dropped `File` is consumed by the same `openDataFile` chain (same generation guard, token checks, identity resets, phase transitions, ug-14 classified error, telemetry) with no picker call; window `dragover`/`drop` preventDefault in every phase but act only on idle, with a synchronous phase mirror closing the reviewer’s same-task click-then-drop race; idle-only `Or drop a data file anywhere on this page` affordance plus a readable no-`File` notice. Merged verification at `8a38e0e` (clean worktree; the merged e2e ran on the documented alternate ports 4573/4579/4580 because an unrelated local preview server held 4173, `CI=1 --retries=0`): **200 unit files / 3127 tests, e2e 188 passed + 1 skipped, coverage 88.59/82.73/89.83/90.15, docs 117/0, ADR 46, 174 changesets — all gates exit 0** (`/tmp/assay-ug15-merged/`). **UX-D1 RESOLVED 2026-10-30 — Option C.** ug-10 is **authorized** with the amended R-16 honest-labeling contract (spec §2: byte-exact base-as-opened hint + staged-changes note; no stale/re-run banner, no auto-recompute, engine untouched); the overlay-aware profile is chartered as a separate **planning-only** engine candidate ([20261030-overlay-profile-candidate.md](handoff/20261030-overlay-profile-candidate.md)) and is not authorized for dispatch. **ug-10 (Panels) CLOSED 2026-10-30** at `f667a87` (worker `deepseek-v4.1-flash` → independent `gpt-6-luna` xhigh reviewer, approved on the first review): R-16 shipped byte-exact — base-as-opened standing hint in every expanded state, singular/plural staged-changes note at N≥1 (absent at 0 and after undo), no stale/re-run banner, no auto-recompute, `profile(handle)`/engine untouched. Merged verification at `f667a87` (clean worktree; e2e on 4573/4579/4580, `CI=1 --retries=0`): **202 unit files / 3142 tests, e2e 189 passed + 1 skipped, coverage 88.60/82.74/89.83/90.15, docs 118/0, ADR 46, 175 changesets — all gates exit 0** (`/tmp/assay-ug10-merged/`). **ug-16 (Panels) CLOSED 2026-10-31** at `3b494f5` (worker `deepseek-v4.1-flash` → independent `gpt-6-luna` xhigh reviewer, **request-changes** on two async-lifecycle Majors → fix commit → fresh-session re-review **approve**; worker `9c5310b` + fix `472be2a`, integrated as `30063f4` + `3b494f5`): profile top-k values and null counts are real buttons — a click is planned against the active ops + effective schema first (`planProfileFilter` → `resolveProfileColumn`), a resolved column compiles through the existing builder against the **effective** type and applies via `replaceColumnFilter`/`setFilters` (chips from the existing FilterBar), a renamed column applies no filter and shows the byte-exact refusal naming base+current, an unresolved column shows the byte-exact generic refusal, cast/type mismatch shows the builder's readable rejection with no coercion, and zero-row results keep the existing empty state. Round 2 closed the reviewer's two Majors: a FilterBar-style synchronous single-flight gate + disabled filter controls (no failure rollback can overwrite a later action), and attempt/model/dataset identity checks after every `await` (late rejections after undo or a new dataset are silent no-ops). R-16 copy, `profile-table-id`, `profile(handle)`/engine untouched; no re-profile, no telemetry. Merged verification at `3b494f5` (clean worktree, default ports, `CI=1 --retries=0`): **205 unit files / 3183 tests, e2e 192 passed + 1 skipped, coverage 88.72/82.77/90.39/90.31, docs 119/0, ADR 46, 176 changesets — all gates exit 0** (`/tmp/assay-ux-ug16-merged/`). **ug-17 (Shell) CLOSED 2026-10-31** at `9a31cd6` (worker `deepseek-v4.1-flash` → independent `gpt-6-luna` xhigh reviewer, **approved on the first review**): managed section toggles carry optional, value-free session summaries visible while collapsed — `Validation · N failing` (current verdict’s failing **rule** count), `Compare · N changed` (current row-diff `changed.count`) and `History · N pending` (`activeOps(history).length`), each only at N>0 and only in verdict/result states; the summary sits in the toggle’s text column above the `hidden` body, the accessible name stays `Expand/Collapse <Title>`, `aria-describedby` gains the summary id only when present (purpose first), and inner-disclosure sections keep their own idioms. One scoped `workbench-section-summary` block; the twelve R-14 purpose/name pins and heading pins unchanged and green; no DOM reorder; no engine/grid change; no telemetry. Merged verification at `9a31cd6` (clean worktree, default ports, `CI=1 --retries=0`): **206 unit files / 3190 tests, e2e 193 passed + 1 skipped, coverage 88.84/83.41/90.68/90.44, docs 119/0, ADR 46, 177 changesets — all gates exit 0** (`/tmp/assay-ux-ug17-merged/`). **ug-4 (Grid) CLOSED 2026-10-31** at `784805c` (worker `deepseek-v4.1-flash` → independent `gpt-6-luna` xhigh reviewer, **request-changes** on one Major (the interaction copy claimed edit/inspect/navigate capabilities in the read-only pipeline preview) → fix commit → fresh-session **approve**; integrated `178ffa5` + `784805c`): a persistent one-line hint — byte-exact `Double-click a cell to edit · Enter edits the focused cell · Esc cancels` — renders on editable ready grids, outside the role=grid subtree, with a per-instance `useId` id as the grid’s `aria-describedby`; the footer gained a native Keyboard `<details>` (Edit / Inspect / Navigate) with only the verified shortcuts. Every claim is capability-derived (`editingEnabled` / `onOpenRecord` / `interactive`), so the read-only pipeline preview renders no hint, no disclosure and no description; Diagnostics untouched, no new key handlers, no DOM reorder, no telemetry. Pins: `DataGrid.interaction-hints.test.tsx` 11 (editable / inspect-only / preview-shaped read-only + rerender flips) plus one e2e first-ready leg; mutations killed: unconditional hint, Edit group without editing, dropped describedby, dropped hint id, altered copy, deleted key row. Merged verification at `784805c` (clean worktree, default ports, `CI=1 --retries=0`): **207 unit files / 3201 tests, e2e 194 passed + 1 skipped, coverage 88.84/83.45/90.68/90.44, docs 119/0, ADR 46, 178 changesets — all gates exit 0** (`/tmp/assay-ux-ug4-merged/`). **ug-5 (Grid) CLOSED 2026-10-31** at `d814fdf` (worker `deepseek-v4.1-flash` → independent `gpt-6-luna` xhigh reviewer, **approved on the first review**): Ctrl/Cmd+C on a focused non-editing grid cell copies the display value composed with the same `formatCell` the cell renders with, announcing exactly `Value copied.` through the existing single polite live region; empty cells copy nothing (`Nothing to copy — this cell is empty.`) and a missing/rejected clipboard announces `Copy failed — the clipboard is unavailable.`; the handler is cell-scoped, never intercepts while an editor is open or on input/select/textarea/contenteditable, and copy mutates nothing. No telemetry/logging of values (ADR 0025). Pins: `copy-cell.test.ts` 11, `DataGrid.copy.test.tsx` 8, one real-Chromium clipboard e2e; mutations killed: dropped editor guard, `String(raw)`, dropped write/preventDefault. Merged verification at `d814fdf` (clean worktree, default ports, `CI=1 --retries=0`): **209 unit files / 3220 tests, e2e 195 passed + 1 skipped, coverage 88.88/83.53/90.73/90.48, docs 119/0, ADR 46, 179 changesets — all gates exit 0** (`/tmp/assay-ux-ug5-merged/`). **ug-6 (Shell) CLOSED 2026-10-31** at `b2c6ce1` (worker `deepseek-v4.1-flash` → independent `gpt-6-luna` xhigh reviewer, **approved on the first review**): one document-level keydown listener maps Ctrl/Cmd+Z to undo and Ctrl/Cmd+Shift+Z / Ctrl/Cmd+Y to redo through the existing handlers (ready only, one listener, cleaned up, preventDefault only when handled), never hijacking native text undo in editable targets including nested contenteditable hosts (pure `lib/history-shortcut.ts` classifier). The History section auto-expands on the first appended op only, never on undo/redo or dataset open, and never re-opens after a collapse; ug-17’s `History · N pending` summary is untouched. The single visible Undo/Redo pair is preserved (ux-3); no telemetry, no engine/overlay change. Pins: helper 11 + App 6 + one real-Chromium e2e; mutations killed: dropped editable guard, cue on every append, swapped undo/redo. Merged verification at `b2c6ce1` (clean worktree, default ports, `CI=1 --retries=0`): **211 unit files / 3237 tests, e2e 196 passed + 1 skipped, coverage 88.92/83.57/90.76/90.50, docs 119/0, ADR 46, 180 changesets — all gates exit 0** (`/tmp/assay-ux-ug6-merged/`); one known engine-side `row-diff-agreement` coverage flake passed on immediate rerun (no threshold weakened). **ug-12 (Grid) CLOSED 2026-10-31** at `d3af2ec` (worker `deepseek-v4.1-flash` → independent `gpt-6-luna` xhigh reviewer, **approve**): an explicit `.grid-cell:focus-visible` rule reusing `--color-focus` is pinned by a keyboard-driven computed-style assertion, and validation/diff “Show row” announces exactly `Showing <displayKey> in the grid and record inspector` through the existing polite region (domain `displayRowKey` — value-free row identity), with roving focus landing on the target row and the record inspector open on it. Failed jumps keep the existing error flow and announce nothing. Pins: three new unit/component files + computed-style and journey e2e legs; mutations killed: removed focus-visible rule, dropped announcement, dropped row focus. Merged verification at `d3af2ec` (clean worktree, default ports, `CI=1 --retries=0`): **214 unit files / 3247 tests, e2e 196 passed + 1 skipped, coverage 89.05/83.67/91.00/90.65, docs 119/0, ADR 46, 181 changesets — all gates exit 0** (`/tmp/assay-ux-ug12-merged/`; the first e2e attempt was refused by a stale preview server on 4173, the default-port retry was green). **ug-11 (Grid) CLOSED 2026-11-01** at `79febe5` (worker `deepseek-v4.1-flash`; reviewer `gpt-6-luna` xhigh → **request-changes** on an unbounded adjacent-ready scan → `mimo-v2.6-flash` re-review → **request-changes** on a vacuous error-neighbour pin → pin-only fix → **approve**; integrated `e3e0dc1` + `eb23b53` + `79febe5`): a sticky, 1-based row-number gutter is the first track in the header and every body row (`rowheader`, `#` columnheader, `aria-colcount` +1, opaque striped, stays pinned on horizontal scroll), and the record dock title/region/reloading labels moved to the same 1-based convention with every old 0-based pin updated (ug-12’s `base #<ordinal>` announcement remains the logical ordinal). Dock ◀ Prev / ▶ Next step to the immediate neighbour only (N-1 / N+1), disabled at bounds or on an `error` neighbour, with a `loading` neighbour riding the existing pending gesture; stepping is O(1) and a 100k-row sparse-cache call-count pin kills render-path and click-only dataset walks. Same dock re-read, no close, opener only on a fresh open. Pins: row-number 5, steps 9, App step wiring, the sticky-gutter e2e leg, a new grid-row-numbers spec, and deliberate `nth-child` offset updates (commented). Residual (non-blocking follow-up): the “later notification is not a second drop” assertion is vacuous against the `handledSeqRef` guard (behaviour idempotent). Merged verification at `79febe5` (clean worktree, default ports, `CI=1 --retries=0`): **217 unit files / 3262 tests, e2e 198 passed + 1 skipped, coverage 89.07/83.70/91.01/90.65, docs 119/0, ADR 46, 182 changesets — all gates exit 0** (`/tmp/assay-ux-ug11-merged/`). **ug-18 (Grid) CLOSED 2026-11-01** at `4d3cb54` (worker `deepseek-v4.1-flash` → `mimo-v2.6-flash` xhigh reviewer, **request-changes** on a Critical untouched-row Apply that silently removed the filter after a programmatic `setFilters` (plus stale prefill, an unpinned removal guard/rollback, duplicate removal surfaces) → fix → **approve**; integrated `51a3e46` + `4d3cb54`): the expanded Filters body is one `Filter on:` compose row compiled through the existing builder, followed by editable active rows that always apply what they display and a collapsed `SQL predicates` escape-hatch disclosure; the collapsed summary names the active columns (`Filters · N active: col1, col2`) with sibling chips and working removal, exactly one removal control per filter per state. uxc-4 latch/pending/rollback/programmatic bridges preserved; no grammar/engine/protocol/telemetry change. Boundary: four e2e specs re-pointed locator-only (reviewed). Pins: 47 FilterBar tests + wide.csv non-SQL journey + untouched-row real-stack leg; mutations killed: chips-in-body, duplicate compose row, bypassed compile, old apply source, dropped sync, removal bypass, re-added body-chip removal. Merged verification at `4d3cb54` (clean worktree, default ports, `CI=1 --retries=0`): **217 unit files / 3288 tests, e2e 199 passed + 1 skipped, coverage 89.13/83.72/91.22/90.70, docs 119/0, ADR 46, 183 changesets — all gates exit 0** (`/tmp/assay-ux-ug18-merged/`). Residual (non-blocking): the internal `applyList` pending guard is unreachable behind disabled controls and unpinned (refusal pinned via the affordance). **ug-19 (Grid) CLOSED 2026-11-01** at `0ac3447` (worker `deepseek-v4.1-flash` → `mimo-v2.6-flash` xhigh reviewer, **request-changes** on two Majors — a queued edit could open on a renumbered logical row after an overlay-induced reorder, and the dataset-replacement pin was vacuous — plus a NULL-marker AA failure → fix → **approve**; integrated `b1444dc` + `0ac3447`): empty-state/secondary text moved to `--color-text-secondary` and the record NULL marker to a new `--color-null-text` token measured ≥4.5:1 on every real surface in both schemes (both-scheme axe scans now drive a NULL row and the grid/SQL zero-result states with the empty allowlist); the grid exposes `aria-busy` plus a polite `Sorting…`/`Filtering…` footer status cleared on settle (success and failure, Filtering wins, sort epochs counted, preview unaffected); and one loading-row edit gesture opens only on the captured logical key, retires on an overlay revision change, drops visibly on error, and is replaced/cleared correctly. Pins: 20 new tests + `theme-contrast.test.ts` source pins + both-scheme e2e scans; ten mutations killed. Merged verification at `0ac3447` (clean worktree, default ports, `CI=1 --retries=0`): **221 unit files / 3316 tests, e2e 203 passed + 1 skipped, coverage 89.19/83.85/91.42/90.77, docs 119/0, ADR 46, 184 changesets — all gates exit 0** (`/tmp/assay-ux-ug19-merged/`). Residual (non-blocking): the error-notice inside the overlay-retirement branch is unpinned and the captured-key guard is defensive. **Grid lane complete.** **ug-20 (Panels) CLOSED 2026-11-02** at `5bad2c3` (worker `deepseek-v4.1-flash` → `mimo-v2.6-flash` xhigh reviewer, **request-changes** on a vacuous accessible-name pin and a stale starter status on a schema-equal dataset swap → fix → **approve**; integrated `3078797` + `5bad2c3`): the validation zero state offers a starter-contract download built from the dataset’s confidently mappable schema columns through the canonical serializer (no filename/values, new file only, success/failure status cleared on dataset swaps), and each enabled failure-filter control states `Replaces the current N filters` when filters are active (absent at 0, enabled controls’ accessible names unchanged). App adds exactly two prop passes; report export, engine, protocol, dependencies and telemetry untouched. Pins: builder round-trip/omission/privacy, component state and enabled-control name pins, a real Playwright download e2e and a disclosure e2e; eight mutations killed. Merged verification at `5bad2c3` (clean worktree, default ports, `CI=1 --retries=0`): **223 unit files / 3334 tests, e2e 204 passed + 1 skipped, coverage 89.14/83.88/91.41/90.73, docs 119/0, ADR 46, 185 changesets — all gates exit 0** (`/tmp/assay-ux-ug20-merged/`). Residual (non-blocking): synchronous-only delivery catch; the schema-equal swap trigger is code-read-verified rather than e2e-pinned; timestamptz types are conservatively omitted. **Panels lane complete.** **ug-21 (Shell) CLOSED 2026-11-02** at `8458ad1` (worker `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approve on the first review**): the opening phase shows a native, genuinely indeterminate `<progress aria-label="Opening progress">` (no `value`/`max`, outside the single polite live region, no percentage or byte/row count) beside the unchanged `Opening…` copy, and a `Cancel opening` button rendered only while opening restores idle through the **existing** session guard — `datasetSession.beginSession()` (token bump first, then the registered resets) plus `setPhase({ kind: 'idle' })` — so every post-`await` token comparison drops the cancelled open's late result (no phase flip, no error, no stale dataset) and a follow-up open reaches `ready`. No second cancellation path, no `AbortController`, no engine interrupt (the protocol has none, and the comment/changeset say so honestly); `openDataFile` and its guard order are byte-identical to base (the commit is insertions-only). Pins: three `App.open-status.test.tsx` legs (indeterminate + accessible name; controllable deferred open resolved **after** cancel stays `idle` with zero schema calls, then a follow-up open reaches `ready`; idle/ready/error absence), an `lib/app.test.ts` copy/label pin, and one real-Chromium `tests/e2e/open-cancel.spec.ts` holding the first real `engine/open` behind a **test-owned** `addInitScript` gate (no production hook) before cancelling. Mutants killed: dropped `beginSession()` bump (cancelled open flipped to `ready`), fixed progress `value`, and the reviewer's own removal of the post-`engine/open` token check. Residual (non-blocking): the e2e's post-release "late result discarded" assertion is deterministically vacuous w.r.t. the token bump (the component pin is the load-bearing evidence — a follow-up candidate), the opening state is not axe-driven, and a cancelled chain past `rowCount` leaves `historyRef`/`overlayRef`/an engine handle exactly as today's pre-existing AR-W13 stale-chain behaviour does. Merged verification at `8458ad1` (clean worktree, default ports, `CI=1 pnpm exec playwright test --retries=0`): **223 unit files / 3338 tests, e2e 205 passed + 1 skipped, coverage 89.15/83.89/91.41/90.73, docs 119/0, ADR 46, 186 changesets — all gates exit 0** (`/tmp/assay-ux-ug21-merged/`; one known engine-side `row-diff-agreement` CLI internal-error flake failed the first coverage run and passed isolated and on the full rerun, no threshold weakened). **ug-22 (Shell) CLOSED 2026-11-02** at `e73dda4` (worker `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **request-changes** on a trivially-true nav/DOM decoupling pin plus a false evidence claim in the comment, changeset and commit message → fix commit → fresh-session **approve**; integrated as `25f95b9` + `e73dda4`): `WORKBENCH_SECTIONS` is now exactly **schema, filters, grid, validation, compare, sql, editing, history, export, record, profile, pipeline** — a pure array edit, same twelve ids/titles, `pipeline` still last (q-15), so the "why do my rows look like this?" loop is one link away. **No DOM reorder**: the reviewer independently extracted the `<WorkbenchSection id>` JSX order and the `h2` order at base and change and found them byte-identical, `index.css` untouched, `App.headings.test.tsx` green and unedited; the commit cites ADR 0044 / D14 + q-15 (nav order only). Pins: `NAV_ORDER` + `pipeline`-last + `filters`-before-`grid`-in-nav, the `DOM_ORDER`/`TOOL_DOM_ORDER` `toEqual` pins, `App.headings.test.tsx`, a live decoupling test (nav grid 2 vs DOM 10 with `>= 0` guards, so a −1/−1 pass is impossible), and the nav list + `pipeline`-last assertion in `tests/e2e/shell.spec.ts` (re-pointed locator-only, reviewed in scope). Mutants killed: JSX DOM swap (heading map + shell DOM pins fail), dropping `record` from the array (nav-order pin fails), nav/DOM indexes made equal (decoupling pin fails on its own line), id removal (the `>= 0` guard fires). Residual (non-blocking): `ef89942`'s original message keeps the superseded claim in history (not amended; `deec89e` and the changeset record the correction), and the decoupling test pins absolute-index inequality for two of twelve ids (the `toEqual` pins, heading map and e2e cover the rest). Merged verification at `e73dda4` (clean worktree; the default 4173 was held by a foreign preview server, so the merged e2e ran on the documented alternate ports 4573/4579/4580, `CI=1 pnpm exec playwright test --retries=0`): **223 unit files / 3339 tests, e2e 205 passed + 1 skipped, coverage 89.15/83.89/91.41/90.73, docs 119/0, ADR 46, 187 changesets — all gates exit 0** (`/tmp/assay-ux-ug22-merged/`, logs `/tmp/assay-ux-ug22-merged-logs/`). **ug-23 (Shell) CLOSED 2026-11-02** at `07a37d4` (worker `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approve on the first review**): all four code-observation riders landed in the reserved paths. (a) The `usePipelineSession` call-site comment no longer claims a jump into the SQL pane's result surface — it states that p2-6 made previews grid-native (a materialized node's relation opens through `registerPipelineRelation` and drives the same handle-based grid model a dataset open uses, rendered by the existing `DataGrid`) and that the `data-bind-revision` ordinal and the ug-9/R-15 gate cross-link belong to the panel/session pair (comment-only, verified hunk-by-hunk against the code). (b) One pure `filterChipKey` (`JSON.stringify([column, predicate])`) replaces the colliding `` `${column}:${predicate}` `` join at all three chip-key sites (removable header chips, editable active rows, display-only body list); a colliding pair (`a:b`+`c` vs `a`+`b:c`) renders two distinct chips with zero duplicate-key warnings and removes independently, and a reviewer-designed drill proved each of the three sites is individually killable. (c) The pane toggle's accessible name is state-dependent and action-reflecting (`Collapse workbench pane` / `Expand workbench pane`) while the `<nav>` keeps `Workbench sections`; `aria-expanded`/`aria-controls` are unchanged and the pins assert uniqueness per role, name inequality, no cross-role leakage and label↔`aria-expanded` tracking in unit and real Chromium. (d) The `row-uninsert` gloss is decided and applied as `undo row insert` (plural-safe, aligned with the toolbar's `Insert row`, distinct from `row delete`), pinned at function level (singular, plural, `/expunge/i` negative over all eight kinds) and at the rendered toolbar surface. The reviewer confirmed the domain-side `describeOp` text `expunge inserted row N` is **dormant, not live** — web producers are only `row-insert`/`cell-set`/`row-delete`/`column-rename`/`column-cast`, undo/redo are pure cursor moves and history is in-memory — so no screen shows the jargon and the same is honestly true of the new string until a producer exists (disclosed in the changeset and the pin's header). Mutants killed: all three keys reverted to the colon join, the shared nav name restored on the toggle (unit + rebuilt e2e), the gloss reverted (five pins). Residual (non-blocking, recorded): **a future row that adds a web producer for `row-uninsert` must also gloss `packages/domain/src/edit-ops.ts`'s `describeOp` string** (with a `@assay/domain` changeset) or `HistoryPanel` would render the jargon; CO-2's load-bearing lines are the duplicate-key-warning assertions. Merged verification at `07a37d4` (clean worktree, default ports, `CI=1 pnpm exec playwright test --retries=0`): **224 unit files / 3349 tests, e2e 205 passed + 1 skipped, coverage 89.15/83.89/91.42/90.73, docs 119/0, ADR 46, 188 changesets — all gates exit 0** (`/tmp/assay-ux-ug23-merged/`, logs `/tmp/assay-ux-ug23-merged-logs/`). **All 23 usability rows are CLOSED and the batch is complete.** The visual lane then opened: **uxv-1 (R-09) CLOSED 2026-11-03** at `d85dec2` (worker `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approve** after three comment/evidence fix rounds; the orchestrator held an exclusive `index.css` + theme/telemetry-test reservation). Root cause: the telemetry Settings dialog and disclosure were styled with `var(--color-surface-panel, #fff)`, a token defined nowhere, so the hard-coded `#fff` won in both schemes and the panels stayed white in dark mode (measured 1.21:1). They now use the defined scheme-aware `--color-surface-elevated` with **no colour fallback**; a driven both-scheme browser measurement proves Settings title/label 16.95:1 light / 13.43:1 dark and the disclosure copy the same, surface identity is asserted against the resolved token, and axe scans cover both surfaces in both schemes with the allowlist still empty. The isolated configured-disclosure leg (`tests/visual/telemetry-disclosure-theme.spec.ts` + config, ports 4473/4479/4480, collector route aborted before navigation, service workers blocked, fresh storage) ran on a bundle **proven** to carry the endpoint: 2 passed per scheme, 3 POSTs intercepted and all aborted, 0 delivered, then stock output restored and re-verified. Two documentation defects were found and fixed in spec §6: its configured-build command could never configure the bundle (turbo 2.x strict env mode drops the undeclared variable and a cache hit wins), and its restore step left stale configured chunks — §6 now builds the web package directly and greps `apps/web/dist` for the endpoint before and after. Merged verification at `d85dec2` (clean worktree, default ports, `CI=1 pnpm exec playwright test --retries=0`, configured leg on 4473/4479/4480): **225 unit files / 3353 tests, e2e 208 passed + 1 skipped, coverage 89.15/83.89/91.42/90.73, docs 119/0, ADR 46, 189 changesets — all gates exit 0, configured leg 2 passed, restored dist endpoint-free** (`/tmp/assay-ux-uxv1-merged/`). **uxv-2 (R-10) CLOSED 2026-11-03** at `b487788` (worker `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approve on the first review**; orchestrator-held reservation for `index.css`, the named App/toolbar/export/telemetry classes and the theme pins): one scheme-independent `:root` token block adds spacing 4/8/12/16/24/32, control heights 32/36, radii 4/6/8 and type aliases (UI 14 / body 16 / metadata 13 / page-title 24) without touching a single colour token; adoption is bounded to the idle Open + example controls (new `.open-button`/`.example-button`), the section and pane toggles, the telemetry Settings/disclosure controls, the export dialog's new `.export-action-primary`/`.export-action-secondary` plus its format controls, and the two classes ug-8 left unstyled — with exactly **two** primaries carrying the one restrained accent rule and the consent pair deliberately neutral so a privacy answer is never steered by colour (ADR 0037). One shared `2px solid var(--color-focus)` + 2px offset rule covers all nine adopted selectors; no `button {}` selector, no colour literal, no motion and no grid/schema/filter/SQL selector entered the adopted block; every component diff is a class attribute only. Pins: a new `design-tokens.test.ts` (46 source pins, including “no bare element selector anywhere” and a retention pin keeping `.grid-sort-toggle` at 1.92/4.48px padding, 3px radius and 11.52px type) and three both-scheme computed-style e2e legs (scale resolves identically in both schemes while colour tokens differ; primary vs secondary accent/neutral, 36px, 4px, 14px, weight 600 vs 500, keyboard-reached 2px ring on both; export/telemetry/ug-8 adoption) with browser-measured AA on every adopted pair. Mutants killed: dropping `.open-button` from the accent rule, dropping `.example-button` from the geometry rule, and a reviewer-designed global `button { padding: 2px }`. Residual (non-blocking): the browser focus proof covers two of nine adopted controls (the rest are source-pinned, and no `outline: none/0` exists in the tree), the disabled-control AA claim is hand-computed rather than asserted, `--font-size-page-title`/`--radius-md/lg`/`--font-family-mono` are declared and pinned but await uxv-3/5 adoption, two sanctioned export values changed without retention pins, and turbo's cache-restore can leave stale hashed chunks in `apps/web/dist` (`rm -rf` before restored rebuilds). Merged verification at `b487788` (clean worktree, default ports, `CI=1 pnpm exec playwright test --retries=0`): **226 unit files / 3399 tests, e2e 211 passed + 1 skipped, coverage 89.15/83.89/91.42/90.73, docs 119/0, ADR 46, 190 changesets — all gates exit 0** (`/tmp/assay-ux-uxv2-merged/`). **uxv-3 (R-11) CLOSED 2026-11-03** at `cd4fb3f` (worker `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approve** in round 1 after independently re-deriving every box, plus one **text-only** record correction verified by a round-2 re-review; reservation held for `index.css`, the scoped header/open/status classes in `App.tsx` and the shell/geometry/memo tests): the `main { max-width: 72rem }` cap is gone and `body` padding is now the tokenised 16px gutter with a 24px step at ≥1440px, so the page inset is the only horizontal inset; the two-pane grid runs 320px + 16px gap at 1024–1199px and 360px at ≥1200px with the 1024px breakpoint, the rail variant and every ≤1023px `order` rule unchanged. Measured matrix (reviewer's own probe, both runs agreeing, all deltas 0px): 1024×700 → 16/992/320/16/656; 1440×900 → 24/1392/360/16/1016; 1920×1080 → 24/1872/360/16/1496; 900×900 → 16/868/stack/—/868. Four scoped classes on **existing** nodes (h1, tagline, open-flow block, table-info line) cut the ready-workspace top from 225.16px to 127.88/135.88/135.88 against the ≤140px budget. The grid viewport is `clamp(280px, calc(100vh - 280px), 640px)` then the `dvh` variant: the spec's 240px candidate was measured and **rejected inside this task** because it put the footer's last pixel at 728.27 — 28.27px below the 700 fold — and defeated 1440×900 too (916.27 > 900), so the reserve was raised to the measured 268.27px (211.27 above the viewport + 3px gap + 54px footer) giving **420/620/640** with 11.73px of slack at the smallest sample. At 1024×700 the heading, purpose, column headers, first ready row and the **whole** footer are in frame, and no sample has horizontal overflow. Invariants held: DOM/heading map untouched (`App.tsx` diff = four class attributes + dropping the unused `export` on `paneToggleLabel`), grid internals and `App.memo-probe.test.tsx` untouched, 28px rows/header/horizontal scroll/overscan/dock unchanged, no `overflow: hidden` added, no JS row-estimate change. Pins: five real-browser geometry legs (one per matrix row plus the 1024×700 first-paint acceptance) and four structural source pins in the new `shell-geometry.test.ts`. Mutants killed: restoring the 72rem cap (1440/1920 gutters 264/744px), the spec's 240px reserve (footer leg + heights), and a reviewer-designed restore of the base `minmax(300px, 360px)` pane track (360 vs 320). Residual (non-blocking): the viewport-height pins restate the clamp so the footer leg is what binds the constant; spec §4's “Settings must not cover the Open CTA at 1024px” was measured (0px² overlap) but is unpinned; `.workbench-tools` still uses `100vh`; `--radius-md/lg`/`--font-family-mono` remain unadopted (uxv-5). Merged verification at `cd4fb3f` (clean worktree, default ports, `CI=1 pnpm exec playwright test --retries=0`): **227 unit files / 3403 tests, e2e 216 passed + 1 skipped, coverage 89.15/83.89/91.42/90.73, docs 119/0, ADR 46, 191 changesets — all gates exit 0** (`/tmp/assay-ux-uxv3-merged/`). **uxv-4 (R-12) CLOSED 2026-11-03** at `6457113` (worker `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approve on the first review** after a character-level copy comparison and two independent drills; reservation held for the idle-copy seam): the idle screen now carries the two R-12 lines **byte-exact** — `Powered by DuckDB-WASM · local query execution` and `Dataset contents are processed locally. Edits are staged; export writes a copy.` — as `IDLE_ENGINE_LINE`/`IDLE_ENGINE_NOTE` constants with a doc comment stating the static-only contract, rendered inside the **existing** `phase.kind === 'idle'` block (`idle-engine-line` / `idle-engine-note`, after the capability/format lines, before the drop hint). Static text only: no live status, spinner, benchmark, timing, memory or version claim, no engine/session read, timer, effect, network request or telemetry event, and the metadata disclosure/opt-out is untouched — `index.css` needed no new class (the lines inherit the idle paragraph style, measured legible). No DOM reorder beyond inserting two paragraphs, no new role/`aria-live`/heading. Pins: byte-exact string pins plus a forbidden-claim scan in `lib/app.test.ts`, three phase-driving component legs (idle present; opening absent; ready absent) plus the extended R-03 error-phase absence, and one built-app smoke leg whose literals are declared locally so bundle drift is caught. Mutants killed: “engine connected and ready” copy (three pins), the removed node (component + rebuilt e2e), the reviewer's duplicates-outside-the-gate drill (four pins) and a `·`→`-` drift (unit + e2e; the self-referential component pin alone still passes, which is why the literal layers exist). Merged verification at `6457113` (clean worktree, default ports, `CI=1 pnpm exec playwright test --retries=0`): **227 unit files / 3408 tests, e2e 217 passed + 1 skipped, coverage 89.15/83.89/91.42/90.73, docs 119/0, ADR 46, 192 changesets — all gates exit 0** (`/tmp/assay-ux-uxv4-merged/`). **uxv-5 (R-13) CLOSED 2026-11-03** at `e3ae857` (orchestrator-authored document from worker `opencode-go/deepseek-v4.1-flash` rehearsal evidence; `opencode-go/mimo-v2.6-flash` xhigh reviewer, **request-changes** on two false self-references → fix → fresh-session **approve**): [`docs/product/10-ux-ui-demo-rehearsal.md`](../product/10-ux-ui-demo-rehearsal.md) is a two-chapter rehearsal of the shipped, built UI with CLI continuity **inside Chapter 2**. Chapter 1 uses the only committed demo input (`fixtures/jsonl/nested.jsonl`): 12 rows × 10 columns, schema + record inspector, Explode → visible composed SQL and a **20 × 11** result — all re-derived with native DuckDB 1.5.5 rather than copied — and completed **keyboard-only in both schemes**, with the honest gap that `Escape` does not close the inspector after Enter. Chapter 2 derives per-run temporary inputs from `writeValidationDatasetA` and `writeExitJourneyPair` (recorded suffixes `A769De`/`vw887E`): `4 of 9 rules fail (7 rows checked)` → four staged repairs → stale banner → `Valid: 0 violations across 9 rules` → report export → copy export `7 rows as JSON Lines (324 B)` with the source SHA-256 unchanged; CLI continuity on the **same raw files** (pre-fix report 0 differences; the raw file still `INVALID — 4 of 9` after the staged repair, the documented base-view-only behaviour; the explicitly exported copy validates `VALID`). The separate M6 pair — explicitly **not** the repaired M5 export — shows 4 schema findings, 4 column deltas, 3 key candidates, `id` confirmed → `2 added, 2 removed, 2 changed — rows 5 → 5 (keys: id, inferred)`, with the CLI envelope equal after removing only the fields each surface omits. The honesty section records that “processed locally” does **not** mean zero network requests (a JSONL open issues a real DuckDB-WASM extension fetch from `extensions.duckdb.org`; no collector host, no collector string in the endpoint-free build), and the gaps section lists what was not exercised. Scope: **one document**, no fixture, test, source or data change, no runtime changeset; `docs:links:check` **120/0**, ADR 46, prettier clean. Residual (non-blocking): the prose numbers are evidence-only by design, §3.2's “exactly two new directories” is scoped to the `assay-*` globs the snapshot covered, and the keyboard trail is a recorded observation rather than a pin. **The visual queue's runtime rows are complete; uxv-6 remains design-only/deferred behind a maintainer decision.** SQL sizing remains deferred design-only. Other agent's uncommitted files (README, `docs/assets/`, `.dsh/`) are preserved; verification runs use a clean isolated worktree at the exact base revision. **Ownership:** the usability queue owns R-01…R-08, R-14, R-15 and R-16; the visual queue owns R-09…R-13. The visual queue does not replace ug ownership.

[PT-V slice-2 queue](handoff/20261014-ptv-slice2-queue.md): eight serialized
rows CLOSED 2026-10-19 — all eight rows integrated and independently
reviewed (the exit-acceptance chain reproduces MVP scenario 11 with
installed-CLI agreement). Do not redispatch slice 2 or its completed q-5b/q-7 maintenance.
The [repository maintenance queue](handoff/20261014-repository-maintenance.md)
is **closed**: docs, packaging, VS Code build/CI and q-14 all integrated.

PT-Q q-5b and q-7 **landed 2026-10-19** (records fk/fl below). The remaining q-6a
performance-probe harness is tracked under [product/04 §7](../product/04-post-mvp-track.md);
it is separate maintenance, not a rider on this UX/UI batch.

### Completed audit follow-up

- [2026-11-03 UX audit follow-up](handoff/20261103-ux-audit-followup.md): ux-a1 documentation repair
  closed at `12d6154` after independent approve and clean-worktree prettier/links **121/0**/ADR **46**.
  ux-a2 closed at `9489773` after independent approve and full clean merged gates (§2).
  ux-a3 closed at `fc6fd0f` after the stale-render race fix, independent re-review and full clean
  merged gates (§2). All three rows are closed; optional residuals remain separately listed.
  Fresh bounded rows; original ug/uxv implementation rows stay closed. Exact reservations and gates
  are in that queue. Deferred SQL/profile scope and all human release boundaries are unchanged.
- Token residual disposition: `--radius-md`, `--radius-lg` and `--font-family-mono` remain deliberately
  unadopted aliases, not unfinished uxv-5 work (that row was documentation-only). Historical narratives
  assigning them to uxv-3/5 are superseded by this disposition; no speculative styling is authorized.

### Closed and historical

- [P3 queue](handoff/20261002-p3-queue.md): six rows closed 2026-10-11; local
  DCR generation on web + CLI, conformance and honesty pins.
- [PT-V slice-1 queue](handoff/20261002-ptv-slice1-queue.md): five rows closed
  2026-10-11; §5 contains the slice-2 candidate list.
- [Q-15/PT-P2 carry-over queue](handoff/20261002-q15-queue.md): closed.
- [Visual execution queue](handoff/20261026-ux-ui-execution-queue.md) — **closed 2026-11-03**: uxv-0…uxv-5 all landed and merged-verified (R-09 theme completeness, R-10 token layer + named controls, R-11 desktop canvas, R-12 idle engine explanation, R-13 rehearsal pack); uxv-6 stays design-only.
- [UX/UI pickup pack](handoff/20261026-ux-ui-pickup-prompts.md) — **historical; do not dispatch**: every runtime row in the pack is closed; it is retained as the audit trail for how the rows were briefed.
- Earlier queue index and detailed outcomes: [historical snapshot](handoff-snapshot-20261014.md).
- [October 11 pickup pack](handoff/20261011-p3-ptv-pickup.md) is **historical;
  do not dispatch**. Every implementation row in that pack has landed.

### Human-only launch work

npm org claim, trademark/domain clearance, telemetry collector deployment,
public disclosure, org transfer/public visibility and demo-data approval are
maintainer actions. See [manual actions](manual-actions.md). The
[publish runbook](handoff/20260926-publish-runbook.md) must be revalidated against
the repaired dependency closure before a release; its September validation is
historical, not a present-day release approval.

## 7. Multi-agent operating model

See [operating-model.md](handoff/operating-model.md), preserving §7.1–§7.6.
Orchestrator owns shared docs/root configuration; workers execute one bounded
implementation task; parent independently reviews, verifies and integrates.

## 8. Handoff checklist

- Read current queue status, relevant ADRs and task STOP boundaries.
- Establish a clean-tree baseline and verification logs before implementation.
- Record review outcomes and unresolved blockers in the queue immediately.
- Update this index only when current state changes; keep detailed history in
  queue records. Preserve old evidence, but never label it dispatch-ready.

## 9. Changelog for this document

- 2026-11-21 (**successor queue**) — added
  [20261121-successor-queue.md](handoff/20261121-successor-queue.md): a classified index of the
  remaining work with dispatch briefs, a local-only verification protocol (remote Actions is
  billing-blocked: run `44887930938` refused all four jobs at start; last executed run `44886310732`
  is green), and a paste-ready prompt for the next agent. It selects nothing. Readiness: E01 and
  E04/WF-O1 have complete design contracts (implementation needs selection; E01 also needs a
  disclosure-revision decision); ENG-2, the PT-H carry-overs, C02 recovery parity, webview coverage,
  proof-bundle exclusion and E02 budgets need a small spec/measurement first; WF/RD rows and release
  work are decision-first; G2–G4 remain gated. The current-state block and §6 now point at the queue.

- 2026-11-21 (**first remote CI on the pushed batch — green**) — the 220-commit local backlog
  (including the improvement plan) was pushed. The first run (`44882622116`) was red for three
  environment-level defects, not test regressions: `pnpm lint` OOM'd at the runner's 2 GB heap
  (type-aware lint peaks ≈3 GB RSS), the pinned DuckDB CLI was installed only at
  `/usr/local/bin` while the vscode job and e2e specs use `/tmp/duckdb`, and the VS Code job never
  built the workspaces its installed-CLI agreement leg needs. Fixed in `4192db6` (heap 4 GB for
  the lint step; install DuckDB at `/tmp/duckdb` too) and `71a67fc` (`pnpm build` before the
  desktop e2e), with the dependency-use manifest regenerated because its CI-file use-site line
  moved. Re-run [`44886310732`](https://github.com/minghao51/assay/actions/runs/44886310732) is
  **green on `main` `71a67fc`** (verify, playwright e2e, configured telemetry, real VS Code host)
  — open-asks **M6** is now ticked. No product/test assertion was changed to get green. The
  docs-only follow-up run on `c2af086` (`44887930938`) did **not start any job**: GitHub annotated
  all four as "recent account payments have failed or your spending limit needs to be increased" —
  a maintainer billing action, not a code failure; re-run it after billing is restored.

- 2026-11-20 (**improvement plan**) — the 24-row improvement plan and its 12 children are **closed
  (20) or design-closed (4)**: A01 docs reconciliation, A02 `current-state:check`, A03 Node 24
  development policy, A04 offline doctor; B01 duplicate CSV-declaration refusal, B02/ENG-3 dialect
  display adapter, B03 writable abort-on-failure, B04/B05 cleanup + honest DCR residue, B06 retryable
  acquisition; C01/C02a-c atomic filters (grid→web→desktop) with phase copy, C03a/b fail-closed
  callbacks, C04 shared disposal, C05 exact-value conformance; D01 naming, D02a-c App decomposition,
  D03a/b desktop splits, D04a/b engine seams; E01/E04 designs, E02 dependency/bundle baseline, E03
  assurance map. Independent review per row (several request-changes rounds: docs contradictions,
  missing mutation pins, an identity-guard gap, a cancel/close race, a sort-copy regression, stale
  generated manifests). Final merged gates: unit **291/4444**, coverage **90.22/84.97/92.11/91.9**,
  browser **287 + 1 skip**, docs **183/0**, pack smoke PASS, pinned host PASS. **ENG-3 is now CLOSED**
  (`407c59f`+`c344b16`); **ENG-2 remains the only recorded-but-unselected row**. Ten carried limits
  (Node 22 floor unexercised, non-atomic cleanup, webview coverage boundary, deferred proof-bundle
  exclusion, unset bundle budgets, …) are recorded in the execution record. Worktrees/branches
  removed; nothing pushed.

- 2026-11-18 (**id**) — **D3-1 CLOSED — merged `a16eea5` + `9a39fe3` + `d941b51`** (worker
  `ea0e230`/`a356534`/`3e80553`; independent `opencode-go/mimo-v2.6-flash` high, one request-changes round).
  The CSV review discloses the **per-file header rename list** before adoption: a bounded 64 KiB head read,
  one-record scan with the sniffed dialect, and an **exact** equality check against `sniff.columns[].name`
  before anything is shown — ten named bail-outs fall back to the behaviour sentence, and no path can emit a
  partial list. New `fixtures/csv/quoted-newline.csv` (quoted delimiter + quoted newline + duplicate +
  empty) through the generator and manifest. Two review findings: the shipped illustration said empty names
  become "column1, column2" while the measured rule is **zero-based** (`,a,b` → `column0`), now corrected and
  re-verified by the reviewer against fresh CLI probes; and the `data-*` privacy test did **not** cover
  rename **originals** (a leak of the original passed all 50 tests), now closed with a structural
  "only `csv-review-*` testids" rule plus both-halves needles, drilled four ways. Merged gates: typecheck
  20/20 (0 cached), unit **264/4058**, coverage **89.52/84.22/91.82/91.21**, build 12/12 (0 cached), docs
  **167/0**, ADR **51**, browser **283 + 1 skip**, configured telemetry **7 passed / zero delivered**,
  restored stock **3 passed endpoint-free**. One first coverage run failed once in the pinned-CLI
  `row-diff-agreement` test (8/8 isolated in 1.3 s, green on the next full run at higher load) — recorded,
  not papered over. Carried: **ENG-3** (the engine's `(empty)` dialect comment is wrong and `'None'` is
  unreachable; normalising engine-side would disable this row's list, so it needs coordination). Worktree
  removed; nothing pushed.

- 2026-11-18 (**ic**) — **ENG-1 CLOSED — ADR 0049 amended, docs-only** (`f2fb523` + `81bb8dc`; maintainer
  approved option C on 2026-11-18). A dated `## Amendment (2026-11-18) — retention on abandonment` section
  now states the shipped behaviour as the intentional rule: **Stop drops local review state and invalidates
  late results but retains the single staged preview registration until the next preview, any
  `engine/open`, or `engine/dispose`; no host-reachable release operation is added.** It accounts the event
  as **+1 retained** (decision 5's "failure after the slot registered" row), states both required caveats
  (a failed stage can leave a tracked slot name with **no registration**, and `dropFile`'s "no error"
  cannot verify a release — probe D1; the retained slot is **invisible** in the shipped app, a risk to
  disclose, never evidence of release), and names what is untouched (ADR 0047 stands — no per-table release,
  `dispose` the only whole-engine reclamation; decisions 1/2/3/5/6/8/9 and resolutions 1–8 stand). Under
  AGENTS.md's "never rewrite accepted ADRs" rule **no accepted text was edited**: the amendment supersedes
  by name the abandonment-release clauses of decisions 4 and 7 **and** decision 5's "abandon / cancel while
  the slot is live" row **and** the "Release on abandonment is best-effort" risks bullet — all four remain
  verbatim as the historical record, with the amendment as the rule now in force. Loop-back note: the second
  commit exists because the first said it superseded "nothing else", which was already false. Gates: ADR
  index **51**, links **167/0**, prettier clean. Follow-up carried: `apps/web/src/csv/CsvReviewDialog.tsx:34`
  still calls this a "recorded deviation" — a one-line comment fix folded into the D3-1 web row (no source
  change here). Nothing pushed.

- 2026-11-18 (**ib**) — **ADR 0051 ACCEPTED** (maintainer instruction "accept", 2026-11-18).
  `docs/adr/0051-column-repair-composition-shape.md` moves from Proposed to Accepted with the decision
  text unchanged — the three rules (stacked projection layers, linear emitted size, set-membership at
  predicate sites), their bounds and their stated evidence gaps are exactly as proposed; only the Status/
  Date/Deciders block changed. Index regenerated: **51 records (43 accepted, 8 proposed)**. The record now
  carries the durable guardrail against re-deriving the nested reading that **OOMs at three repairs**, and
  its rule 3 is what the EW-04I review used to judge the repaired count predicate compliant (set-membership,
  no wrap duplication). Docs gates: index **51**, links **167/0**, prettier clean. Nothing pushed.

- 2026-11-18 (**ia**) — **EW-04I CLOSED — merged `52da4ca` + `9e62172` + `d0069be`** (worker
  `4082677`/`aee54ff`/`5a9eb19`; independent `opencode-go/mimo-v2.6-flash` high, one request-changes round
  - one comment round). Web bulk repair is in: `Repair a column…` → native dialog (column, explicit trim
    code-point set, mapping pairs), domain-native value-free refusals with **no engine call**, complete
    counts + ≤10 bounded examples with the cap stated, revision-tagged staleness refused at render **and** at
    the commit boundary, the export-budget refusal surfaced pre-apply, and one history entry / one undo step
    via `commitWithRollback` with an empty inverse + `undo-by-refold` (ADR 0050). **U1/U2/U3 pinned at four
    levels.** The reviewer earned the row: the affected-count predicate was an **approximation** that
    over-counted the net-cancellation plan (`trim=' '`, `M={a→' a '}`, `' a '`), which also bypassed U1 and
    appended a **no-op history entry** — proven on the real engine (`affected=3` vs `changed=2`) and in the
    browser (`affected=1`, Apply enabled, "Step 2 of 2"). Fixed to the exact set-membership form and pinned
    by a new real-engine differential test (the `repair-reader` pin the doc had claimed but never existed);
    a follow-up comment round corrected a false `liveKeys` rationale rather than shipping it. Merged gates:
    typecheck 20/20 (0 cached), unit **263/3989**, coverage **89.44/84.14/91.75/91.14**, build 12/12
    (0 cached), docs **167/0**, ADR **51**, browser **281 + 1 skip**, configured telemetry **7 passed / zero
    delivered**, restored stock **3 passed endpoint-free**. Carried: a candidate engine `repair-preview` count
    op; the stale `op-summary.ts` comment; no axe leg for the new dialog. Worktree removed; nothing pushed.

- 2026-11-18 (**hz**) — **ADR 0051 proposed** — `cb8637b`, `docs/adr/0051-column-repair-composition-shape.md`
  (**Proposed**, not accepted; 51 records, 42 accepted / 9 proposed). Records the composition shape the merged
  `column-repair` op already realises, so the shape is durable rather than implied: (1) **stacked projection
  layers, not nested expressions** — one wrap per repair, earliest innermost, emitted once per statement,
  because the one-expression reading duplicates the inner wrap (2,405,139 vs 19,345 bytes at two repairs)
  and **OOMs at three**; (2) **linear emitted size** — `m + x + 1` arms per statement for the window and
  export paths, independent of the live-insert branch count, with insert branches taking the D17 literal
  rewrite (0 arms) and the bound explicitly **not** claimed for schema/cast-check; (3) **set-membership at
  predicate sites** — predicates read the wrapped effective value and the repair cast check uses a
  constant-relation semi-join, never a per-row CASE chain (CASE-as-predicate measured 100–200× worse).
  Consequences record the export budget (`MAX_REPAIR_EXPORT_CELL_WORK` = 1e9, pre-apply refusal), the caps
  (500 pairs / 16 trim code points / ≤500 exception arms), and that the browser is the only capability
  truth. It re-decides nothing: ADR 0050 owns undo, EW-04D §6.2 owns chronology, D16/D17 own their shapes.
  Evidence gaps are marked "not measured here" rather than estimated. Docs gates: index **51**, links
  **167/0**, prettier clean. Nothing pushed.

- 2026-11-18 (**hy**) — **TB-2 CLOSED — merged `6e97d14`** (worker `5b54127`, independent
  `openai-codex/gpt-6-luna` high: **approve, no observations**). Pins the TB-1 batching so it cannot silently
  regress: `cliSpawnCount` at `runCli`'s single spawn site, asserted `=== CORPUS_SEEDS.length` (**8**, one
  process per seed) as a delta around the seeded corpus; seeds hoisted verbatim. The decisive drill was
  reproduced independently — 960 spawns leave every corpus assertion green and fail **only** the pin at
  28.60 s, under the unchanged 45 s ceiling, i.e. the window a ceiling alone cannot see. Test-only, one
  file (+45/−1), no config change, no changeset, no threshold touched. Merged gates: typecheck 20/20
  (0 cached), unit **253/3897**, coverage **89.42/84.17/91.7/91.1**, build 12/12 (0 cached), docs **166/0**,
  ADR **50**; browser/telemetry legs not run (a test-only change cannot reach them). Worktree removed;
  nothing pushed.

- 2026-11-18 (**hx**) — **EW-03I-b CLOSED — merged `233dc6a` + `e954d8c`** (worker `77d9103` +
  `7a8029f`; independent `opencode-go/mimo-v2.6-flash` high review, one request-changes round). The web
  CSV review surface is in: explicit `Review CSV options…` entry points (idle + ready), a native `<dialog>`
  that only calls `csvPreview`, the full sniff/effective-options disclosure, a 50-row bounded sample whose
  cap comes from the response, options composed through the engine's own `parseCsvOptions` vocabulary,
  exactly-once adoption via one `engine/open` with the reviewed set (`sample_size` stripped), stale
  blocking, abandonment with late-result invalidation and "stopped reviewing" copy, and D3/D5/D6/D8/D13/
  D14 copy pinned with literal tests plus a prohibited-wording negative assertion. **Quick open is
  byte-identical** (one-argument `engine/open`, pinned by RTL and the e2e wire). The review's three
  required items are all closed: the **catalog-neutrality assertion** now reads the user catalog through
  the product's own SQL surface and proves non-vacuity by observing the adoption delta; the **late-result
  guards now bite** (removing them fails two named tests — the reviewer had found all tests passing under
  that mutant, a real "coverage ≠ pinning" case); and **four ungrammatical copy strings** were unfrozen to
  the repo's U+2019 convention. Reviewer drills: catalog both directions, both guards, the abandonment
  bump. Merged gates on `main`: format/lint clean, typecheck 20/20 (0 cached), unit **253 files / 3897
  tests**, coverage **89.42/84.17/91.7/91.1** (floors pass), build 12/12 (0 cached), docs **166/0**, ADR
  **50**, browser **275 + 1 skip**, configured telemetry **7 passed / zero delivered**, restored stock
  **3 passed endpoint-free**. Carried: the D3 rename-_list_ deviation (behaviour disclosure instead), the
  ADR 0049 decision-4 abandonment-release divergence, and the new `abandon()` generation bump. Worktree/
  branch removed; nothing pushed.

- 2026-11-18 (**hw**) — **TB-1 CLOSED — merged `30b6564` + `4b147a1`** (review fix `528e674`
  cherry-picked as `4b147a1`; worker `730a4e1`, independent `opencode-go/mimo-v2.6-flash` high review,
  two request-changes rounds, both comment/evidence-only). The seeded U5 corpus no longer spawns the CLI
  ≈640 times: `runCliBatched` runs each seed's 120 queries in **one** process (8 spawns for 320
  histories), with marker blocks asserted in order and exactly one per query, so a skipped query fails
  loudly instead of shrinking the corpus. **960 queries still execute; seeds, sessions, all four corpus
  counters, every assertion and the explicit 45 s ceiling are unchanged** (`vitest.config.ts` untouched).
  Why it was first: this host's own baseline at `ee65c54` was **red** — the test timed out at 48.8 s and
  53.2 s against its 45 s budget while an unrelated workload held load average ≈33, so no runtime row
  could produce a green baseline. Reviewer evidence: three consecutive full coverage runs green at load
  **30→97** (89.54/84.36/91.83/91.17, byte-identical), six instrumented legs 4.7–7.0 s, four mutation
  drills + a pre-fix baseline (17.65 s → 1.25–1.87 s solo). Merged gates on `main` (load 1–25): format/
  lint clean, typecheck 20/20 (0 cached), unit **249 files / 3814 tests** green ×3, coverage
  **89.54/84.36/91.83/91.17** (exit 0), build 12/12 (0 cached), docs **166/0**, ADR **50**, browser
  **268 + 1 skip**. One first merged unit run had an **unreproduced, uncaptured** failure (log not
  retained — process lesson) followed by three green full runs; the telemetry legs were **not** run and
  cannot be affected by a one-file test change. Worktree/branch removed; nothing pushed.

- 2026-11-18 (**hv**) — **post-EW-03I-a pickup published**: [20261118-post-ew03ia-pickup.md](handoff/20261118-post-ew03ia-pickup.md)
  records the closed runtime wave (EW-02I, R2, U5/condition vii, EW-03I-a; ADR 0049/0050 Accepted), the
  remaining queue (EW-03I-b web CSV preview, EW-04I bulk-repair web + U1–U3, TB-1 test budget, optional
  ADR 0051), the dispatch order and paste-ready P0–P6 prompts. No row is selected by the record; R13
  stays unselected. Own baseline `076705c`, clean; docs links **165/0**, ADR **50**; no runtime claim,
  nothing pushed.

- 2026-11-18 (**hu**) — **EW-03I-a CLOSED — merged `ae0f6cf` + `a6059c6` + `4d56036`.** The CSV
  options/preview engine half is in: closed vocabulary with double validation and quoting, 100k-row
  inference budget (`sample_size=-1` refused), `engine/csv-preview` + options on `engine/open`, the
  single-slot `PreviewRegistry` (bare `registerFileHandle`, no view, never `TableRegistry`, view-then-file
  best-effort release, acceptance-time intent/generation covering queued previews), sniff/sample payload,
  strict response-domain validation, and six golden `fixtures/csv/`. Two review rounds fixed the
  open/preview and queued-preview races plus the response domains. Merged gates: typecheck 20/20
  (0 cached), unit 249/3814, coverage 89.54/84.36/91.83/91.17 (one unreproduced coverage-run failure;
  two full reruns green), build 12/12 (0 cached), docs 165/0, ADR 50, browser 268+1, configured
  7/zero delivered, restored 3 endpoint-free. Carry-risk recorded: the row budget bounds rows, not
  bytes/heap/time. **Next: EW-03I-b (web preview) then EW-04I (U1–U3 + web);** the seeded-history test
  sits near its 20 s coverage budget (test-budget follow-up). Worktree/branch removed; nothing pushed.

- 2026-11-17 (**ht**) — **U5 CLOSED — EW-04D condition (vii) closed; merged `94128b2` + `120af28` +
  `6688f71`.** The UI-free `column-repair` slice is in: op + forward fold/masking, ADR 0050
  undo-by-refold with the per-kind table and shared P1 arm, stacked repair layers, D17 literal rewrite,
  D16 wrapped `DESCRIBE` + split-form cast check scoped to repair columns, caps and the projected-rows
  export budget, barrel exports. Two independent request-changes rounds fixed real cast-check semantics
  (conditional mapped targets; per-layer exception sub-chains; the wrap-input cast operand) and the P1
  non-vacuity pin. Merged gates: typecheck 20/20 (0 cached), unit 248/3737, coverage
  89.50/84.20/91.88/91.12, build 12/12 (0 cached), docs 165/0, ADR 50, browser 268+1, configured
  7/zero delivered, restored 3 endpoint-free. Residual: the 45 s seeded-history test is near its budget
  (46–47 s observed) — test-budget follow-up advisable. **EW-04I now needs (vi) U1–U3 + the web row;
  EW-03I-a (CSV options/preview engine) is dispatched.** ADR 0050 gained the `maskedRows` boundary note;
  worktree/branch removed; nothing pushed.

- 2026-11-16 (**hs**) — **EW-03I acquisition probe approved and committed** (`e03188c`): on the shipped
  `eh` pair, `registerFileHandle` on a freshly picked `File` is catalog-invisible (0 user tables/views,
  no `TableRegistry`, no SQL, no view needed for a preview scan); slot release returns to 0/0; supersede
  is net 0; drops during in-flight scans are safe; abandon is token-only (scan completes, result
  discarded); `dropFile`'s silent failure and the 1-byte stub reproduce EW-03D I6. Independent mimo
  review re-ran the 32-step sequence twice and approved after an accuracy-only fix round. The **EW-03I
  protocol brief is ready and queued behind the U5 slice** (one `engine-duckdb` writer). Docs links
  **165/0**, ADR 50; no source change; nothing pushed.

- 2026-11-16 (**hr**) — **ADR 0049 and ADR 0050 ACCEPTED** (maintainer "accept both ADRs"), with every
  open question resolved in the ADRs' new "Acceptance resolutions" sections and recorded in the
  [acceptance record](handoff/20261114-post-r1-decisions-accepted.md). 0049 accepts the registering
  preview with a slot-owned best-effort release on its own names (ADR 0047 stands), the acquisition /
  catalog-delta probe gates, fresh-`engine/open` adoption, deferred-option refusals, one preview op and
  the query lane. 0050 accepts the applied-outcome note, the explicit per-kind P1 table, prefix-function
  ops only, and dataset-replacement reset. **EW-03I's scope is unblocked** (its own brief/protocol tests
  still required); the **U5-first UI-free domain+engine slice** is unblocked and is being dispatched.
  ADR index now **50 records (42 accepted, 8 proposed)**; nothing pushed.

- 2026-11-16 (**hq**) — **R2 CLOSED — merged `0f77e38` + `a17f3a3`**: the grid projection honours
  timestamp infinity sentinels for SECOND/MILLISECOND/MICROSECOND without throwing; Arrow validity is
  checked first (a NULL whose backing slot holds sentinel bits stays NULL), the delivered negative sentinel
  is `-9223372036854775807` (int64-min reserved and diverted defensively), and `TIMESTAMP_NS` stays raw.
  One independent gpt-6-luna xhigh request-changes round (NULL-validity order) closed by mutation; the
  `no-unknown-returns` diagnostics were accepted as the deliberate `unknown[][]` cell contract. Merged
  gates: typecheck 20/20 (0 cached), unit 246/3672, coverage 89.33/84.05/91.67/90.99, build 12/12
  (0 cached), docs 164/0, ADR 50, browser 268+1, configured 7/zero delivered, restored stock 3
  endpoint-free. Fixture `temporal-infinity.parquet` + 7 unit + 3 real-engine tests; worktree/branch
  removed; nothing pushed.

- 2026-11-15 (**hp**) — **the accepted decisions' first documents are in**: **EW-02I merged `fd5a92a`**
  (§2 and `ho`); the [R2 probe](handoff/20261114-r2-infinity-probe.md) (corrected after review: the
  sentinel throws for SECOND/MILLISECOND/MICROSECOND, not just µs) and the
  [D16/D17 composition probe](handoff/20261114-d16-d17-composition-probe.md) (review-approved; D16 holds
  with the cast check **scoped to repair-composed columns** in split form — predicate-over-wrapped-value
  measured at 100–200× — and D17 holds with exactly-once/text-only/explicit-trim-set pins) are committed;
  **ADR 0049** (CSV options/preview/retention; `sample_size` preview-only, adoption release caveated) and
  **ADR 0050** (undo-by-refold; empty inverse + `undo-by-refold` note, P1 as the proof obligation) are
  **Proposed** with maintainer open questions. The R2 web/grid row is running on `r2-infinity`; U5 waits
  on ADR 0050 acceptance, EW-03I on ADR 0049 acceptance, EW-04I on (ii)–(vii) incl. D14/U5. Docs links
  **164/0**, ADR **50**; no source change from the docs rows; nothing pushed.

- 2026-11-15 (**ho**) — **EW-02I CLOSED — merged `fd5a92a`**: the three accepted EW-02D sentences are
  live (SQL hint, validation intro, pipeline open-dataset span) with literal tests and one `@assay/web`
  changeset; independent `openai-codex/gpt-6-luna` xhigh **approve** after two mutation drills with
  byte-identical restoration. Merged gates on `main`: forced typecheck 20/20 (0 cached), unit 246/3664,
  coverage 89.34/84.05/91.66/91.00, forced build 12/12 (0 cached), docs 163/0, ADR 49, browser 265+1,
  configured 7/zero delivered, restored stock 3 endpoint-free. Also in flight: R2 probe (record),
  D16/D17 composition probe (record), **ADR 0049 Proposed** (CSV options/preview/retention; open
  questions, EW-03I still gated). Worktree/branch removed; nothing pushed. Record:
  [post-R1 acceptance](handoff/20261114-post-r1-decisions-accepted.md).

- 2026-11-14 (**hn**) — **post-R1 D2–D7 recommendations accepted** (maintainer instruction "accept all
  the recommendation and proceed"): [acceptance record](handoff/20261114-post-r1-decisions-accepted.md)
  authorizes the three read-only probes (D16/D17, R2, D12 ADR), **EW-02I**, the **U5** funding (realized
  as the UI-free domain+engine slice of EW-04I, since the op does not exist yet), the **D12/D14**
  Proposed ADRs, and the **R2** web/grid row after EW-02I. D16 = wrapped DESCRIBE +
  restructured cast check; D17 = literal rewrite iff conformance tests; D15 cap x ≤ 500; export budget =
  published envelope + pre-apply refusal; R3 keeps RD-T07, R8 adds no fixture. EW-03I still waits on the
  D12 ADR; EW-04I still waits on (ii)–(vii). Decisions are recorded, not implemented; docs gates green
  (format, 160 docs files/0 links, ADR 48). Nothing pushed.

- 2026-11-14 (**hm**) — **post-R1 decision sheet delivered** (docs-only, no selection):
  [20261114-post-r1-decision-sheet.md](handoff/20261114-post-r1-decision-sheet.md) presents D2–D7
  (EW-02D copy, EW-03D ledger + D12 ADR + D15, EW-04D conditions (ii)–(vii) + the U4 D11 qualifier and
  export budget, U5 funding, R2/R3, R8) with options, costs, evidence and a non-binding recommendation
  per item. It also records the three read-only probes that may start now and the post-decision dispatch
  order. R1, ADR 0048 and U4 are not reopened; R13 stays unselected. Own baseline `cf44f3b`, clean;
  docs links **158/0**, ADR **48**, prettier and `git diff --check` clean; no runtime claim, nothing pushed.

- 2026-11-14 (**hl**) — **EW-04D U4 measured** on the shipped `eh` bundle (read-only probe): 500 CASE
  arms ≈ 15 ms plan / 17 ms exec for a 1k-row window, linear through 30,000 arms, no arm-class
  refusal; export at m=500 over 2 M rows ≈ 4.0 s; multi-repair prefixes cheap only as stacked
  projections (one-expression nesting: 2.4 MB SQL at 2 repairs, OOM at 3). Condition (i) is no
  longer a blocker for the flat wrap; (ii)–(vii) remain open. No source change; nothing pushed.
  Record: [U4 arm-class probe](handoff/20261114-u4-arm-class-probe.md).

- 2026-11-14 (**hk**) — **R1-B CLOSED — merged `5426979`; R1 IS CLOSED; ADR 0048 Accepted.** The
  VS Code webview now ships the `eh` pair only with `wasm_eh` autoload paths (vendored set
  38,881,030 B, −4,915,575 B); a review-caught drill regression was fixed by answering a blocked CDN
  request with a local 403 so the `missing-extension` drill exits 0 with observed evidence again.
  Merged gates: unit 246/3661, web browser 265+1, configured 7/zero delivered, restored 76, package
  build 11 artifacts, runtime 9/9, real-VS-Code e2e PASS, normal/missing-extension spikes 0,
  eh-boot-failure 1; the pre-existing FilterBar coverage flake re-ran green. Nothing pushed.

- 2026-11-14 (**hj**) — **R1-A CLOSED — merged `b0b78bc`**: the worker selects `eh` when the
  browser validates the package's own wasm-EH probe (`mvp` otherwise), so engine failures carry the
  real first message line; the e2e extension fixture serves the platform-tagged pinned binary with
  absolute `wasm_eh` file pins. Two review rounds (the second closed a circular file-identity proof).
  Merged gates: unit 246/3661, coverage 89.34/84.05/91.66/91.00, forced typecheck/build 20/20 and
  12/12 at 0 cached, browser 263+1 with two page-load flakes re-run 19/19, configured 7/zero
  delivered, restored 76. R1-B (desktop `eh`) remains; nothing pushed.

- 2026-11-14 (**hi**) — **R1-C CLOSED — merged `837b638`**: a staged cell-edit value is now checked
  before activation (composer base-arm elision keeps it O(edits); one serialized mutation chain
  deletes the unchecked fallback; the session-token abort covers resolve and reject). Three
  independent review rounds (two request-changes: the reachable unchecked path, then the
  rejection-path staleness guard) plus a comment-only verification. Merged gates: unit 245/3651,
  coverage 89.33/84.04/91.65/90.99, forced typecheck/build 20/20 and 12/12 at 0 cached, browser
  264+1, configured telemetry 7 passed/zero delivered, restored stock 76. R1-A re-dispatched on this
  base; R1-B queued. Nothing pushed. Record:
  [R1 masked engine errors](handoff/20261114-r1-masked-engine-errors.md).

- 2026-11-14 (**hh**) — R1 selected after the read-only investigation: the shipped `mvp` bundle masks
  every engine failure because its glue never binds five exception-library identifiers the wasm
  exports (`_setThrew` ×371 call sites). Maintainer approved [ADR 0048](../../docs/adr/0048-engine-bundle-selection-and-honest-error-text.md)
  (capability-guarded `eh`/`mvp` selection on web, `eh` only on desktop, honest text on user-
  initiated surfaces). Fresh own baseline at `f1be26a` (245/3629 unit, 264+1 browser, both telemetry
  legs). **R1-A** dispatched, **R1-B** queued; no push. Record:
  [R1 masked engine errors](handoff/20261114-r1-masked-engine-errors.md).

- 2026-11-13 (**hg**) — Essential-workbench first wave executed and closed. EW-00 fresh gates at `c841fe4` (238/3554 unit, coverage 89.15/83.92/91.49/90.75, 253+1 browser, both telemetry legs); WF-06 merged `ba36091` after three independent review rounds, two test-only amendments and merged gates (245/3629 unit, coverage 89.31/84.02/91.65/90.97, 264+1 browser, configured 7 passed/zero delivered, restored 76 passed); EW-02D/03D/04D delivered as reviewed design-only contracts (`b220e3e`/`56c3695`/`696430e`). No successor runtime row authorized; nothing pushed. Record: [EW-10](handoff/20261113-ew10-first-wave-integration.md).

- 2026-11-04 (**hf**) — Normal push `dee10f8..1769a71` verified by local/remote SHA equality and
  0/0 divergence; checkout clean. Actions run `41758900607` started all four jobs and completed
  setup steps, superseding the old before-any-steps billing-block assumption. Result still pending
  at observation; no remote-green, billing-change or publication claim. Current run must match HEAD.

- 2026-11-04 (**he**) — User authorized integration of the previously foreign README/usage SVG and
  optional `.dsh` development skills, plus a normal `main` push. Corrected unsupported Arrow input
  claims and stale VS Code status, retained both upstream MIT notices, documented unknown import
  revision and policy precedence, and expanded the gate checklist. Root formatting, doc links,
  ADR index, SVG static-safety validation and shell-template syntax checks pass. Independent
  MiMo Flash high review approved `548bbfb`; follow-up wording clarifies template adaptation.
  No runtime/package
  code or visibility/publication/billing change; push/remote-CI status must be verified separately.

- 2026-11-04 (**hd**) — ux-a3 **CLOSED** at `fc6fd0f`; the [audit follow-up](handoff/20261103-ux-audit-followup.md)
  is complete. Native disclosure modal focus/Tab/inertness, Escape without an implicit choice, and
  explicit record activation → inspector focus → Escape/restore are pinned; Show row/step/editing
  behavior remains intact. Independent review found a same-commit overlay-revision focus race;
  regression plus guard fixed it, then fresh-session approve. Clean merged gates: 3441 tests,
  e2e219+1skip, configured6, restored31, coverage89.19/83.90/91.47/90.78, docs121/0, ADR46,
  193 changesets (§2). No push or remote-green claim.

- 2026-11-04 (**hc**) — ux-a2 **CLOSED** at `9489773`: dedicated isolated configured-telemetry CI
  job, package-direct endpoint build/proof, bounded attempt polling and source/config regression pins.
  Independent request-changes on false evidence wording → fix → approve; clean merged full gates and
  configured/restored-stock legs passed (§2; [follow-up queue](handoff/20261103-ux-audit-followup.md)).
  ux-a3 now owns bounded keyboard accessibility. Remote CI remains M6-blocked; no push.

- 2026-11-03 (**hb**) — User authorized the [UX audit follow-up](handoff/20261103-ux-audit-followup.md)
  after the review of `7ead4e0..6920469`: reconcile current/historical documentation, harden fresh-server
  and configured-telemetry verification, then complete bounded disclosure/record keyboard paths.
  Original queues stay closed; no push, publication, billing change or deferred engine/SQL work authorized.

- 2026-11-03 (**ha**) — **uxv-5 (Visual) CLOSED; R-13 rehearsal pack — the visual queue's runtime rows are
  complete.** The orchestrator wrote [docs/product/10-ux-ui-demo-rehearsal.md](../product/10-ux-ui-demo-rehearsal.md)
  from a worker `opencode-go/deepseek-v4.1-flash` rehearsal; reviewer `opencode-go/mimo-v2.6-flash` xhigh
  returned **request-changes** on two false self-references (a pointer to suffixes "in §7" that §7 did not
  contain, and a pointer to a §6 bullet that did not exist — which also left spec §5's "record which generated
  paths a manual run used" unmet), the fix printed the recorded suffixes (`A769De` M5, `vw887E` M6) and added the
  §6 inference bullet, and a fresh session **approved** after re-deriving the numbers. Integrated as `57503fd` +
  `e3ae857`. The document is a two-chapter rehearsal of the shipped, built UI at `b40e37a`, with CLI continuity
  **inside Chapter 2** and no third chapter. Chapter 1 (the only committed demo input,
  `fixtures/jsonl/nested.jsonl`): idle → `Try with example data` → 12 rows × 10 columns → schema + record
  inspector → Explode `tags` → visible composed SQL and a **20 × 11** result; the reviewer re-derived 12/10/20/11
  with native DuckDB 1.5.5 rather than trusting the prose, and the whole path was completed **keyboard-only in
  both schemes** (3/16/22/40/58 cumulative Tabs) with the honest gap that `Escape` does not close the inspector
  after Enter and closing costs 18 further Tabs past 12 `Delete row N` stops. Chapter 2 uses per-run temporary
  inputs from `writeValidationDatasetA()` (`tests/e2e/support/validation-datasets.ts`) and
  `writeExitJourneyPair()` (`tests/e2e/support/diff-datasets.ts`) — never committed — and walks
  `4 of 9 rules fail (7 rows checked)` → four staged repairs through the `Show row` channel → stale banner →
  `Valid: 0 violations across 9 rules (7 rows checked)` → report export → copy export
  `7 rows as JSON Lines (324 B)` with the opened source's SHA-256 unchanged. CLI continuity is stated exactly:
  the web pre-fix report and the CLI agree on the **same raw files** (0 differences across all 9 ruleIds, counts,
  frozen percentages and sample multisets), the raw file still reports `INVALID — 4 of 9` **after** the staged
  repair (the documented base-view-only behaviour, not a disagreement), and the **explicitly exported** repaired
  copy validates `VALID` in the CLI. The separate M6 pair — explicitly **not** the repaired M5 export, and no
  same-dataset agreement claimed anywhere — shows 4 schema findings, 4 column deltas, 3 key candidates with `id`
  confirmed → `2 added, 2 removed, 2 changed — rows 5 → 5 (keys: id, inferred)` (added rows report-only, 0 jump
  affordances), and the CLI `diff` envelope is equal after removing only the fields each surface legitimately
  omits. The honesty section records that "processed locally" does **not** mean zero outbound requests: a JSONL
  open issues a real DuckDB-WASM extension fetch from `extensions.duckdb.org` (the base host and versioned path
  template are compiled into the shipped engine binary; the concrete platform/filename segment is composed at
  runtime, so the exact URL is not a bundle literal), no collector host was contacted, and the endpoint-free
  build contains no collector string. The gaps section lists what was not exercised (the real FSA picker path,
  Chapter 2 keyboard-only end to end, the M6 zero-state/>K manual legs, the browser re-open of the export, the
  inferred automated-leg temp paths, one unexplained console warning). Scope: **one documentation file**; no
  fixture, test, source or data change and no runtime changeset (192 unchanged); `docs:links:check` **120/0**,
  ADR 46, prettier clean; the reviewer re-ran the M5/M6 journeys (4 passed) and confirmed the doc-only scope of
  both commits. Residual (non-blocking): the prose numbers are evidence-only by design (no test pins them),
  §3.2's "exactly two new directories" is scoped to the `assay-*` globs the snapshot actually covered, and the
  keyboard trail is a recorded observation rather than a pin. **The visual queue's runtime rows are complete;
  uxv-6 remains design-only/deferred.** No push; no engine/protocol/dependency/telemetry change.

- 2026-11-03 (**gz**) — **uxv-4 (Visual) CLOSED; R-12 idle engine explanation.** Worker
  `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approved on the
  first review** after a character-level comparison against spec §2 and two reviewer-designed drills;
  integrated as `6457113`, with the orchestrator holding the idle-copy seam reservation. The idle
  screen now states the engine honestly in two **static** lines, byte-exact to the spec —
  `Powered by DuckDB-WASM · local query execution` and `Dataset contents are processed locally. Edits
are staged; export writes a copy.` — added as `IDLE_ENGINE_LINE` / `IDLE_ENGINE_NOTE` constants in
  `lib/app.ts` with a doc comment that records the static-only contract, and rendered as
  `idle-engine-line` / `idle-engine-note` paragraphs inside the **pre-existing**
  `phase.kind === 'idle'` block (after the capability and format lines, before the drop hint). The
  change is additive: no existing `IDLE_*` copy was rewritten, and the diff's only deletion is a
  rewritten test import. Static-only was verified by grepping the added lines for
  `fetch`/`XMLHttpRequest`/`sendBeacon`/`localStorage`/`useEffect`/timers/`performance.` (comment prose
  only), and the disclosure/opt-out nodes are absent from the diff (ADR 0037 unchanged). No DOM
  reorder beyond inserting the two paragraphs; no new role, `aria-live` or heading; `index.css` needed
  no new class — the lines inherit the idle block's paragraph style (measured 16px, `rgb(26,26,26)`,
  legible in both schemes). Pins: byte-exact string pins plus a curated forbidden-claim scan
  (`connected`/`online`/`status`/`benchmark`/`latency`/`throughput`/`memory`/`faster`/`version`/`v1.`/
  `v2.`) in `lib/app.test.ts`; three `App.open-status.test.tsx` legs that **drive the real phase**
  before asserting absence (idle present, opening absent, ready absent) plus the extended R-03
  error-phase absence; and one built-app `smoke.spec.ts` leg whose literals are declared locally (not
  imported) so a bundle drift is caught. Mutants killed: rewriting the line to “engine connected and
  ready” (three pins), removing the explanatory node (component pin + rebuilt e2e), the reviewer's
  own drill that rendered the lines outside the idle gate (four pins including the pre-existing R-03
  one), and a `·` → `-` copy drift (unit + e2e). Residual (non-blocking): the two lines inherit body
  paragraph styling rather than the metadata type token (a one-rule scoped addition is available but
  was deliberately not taken under “minimal existing-class use only”); the forbidden-claim scan is a
  curated word list over the idle block, not a general copy linter; opening/error absence is pinned at
  component level only; and the component pin compares against the imported constant, so it is
  self-referential by design — the literal unit and smoke pins are what catch copy drift. Merged
  verification at `6457113` (clean worktree, default ports, `CI=1 pnpm exec playwright test
--retries=0`): **227 unit files / 3408 tests, e2e 217 passed + 1 skipped, coverage
  89.15/83.89/91.42/90.73, docs 119/0, ADR 46, 192 changesets — all gates exit 0**
  (`/tmp/assay-ux-uxv4-merged/`). Visual frontier: **uxv-5** (the final row, a documentation
  deliverable). No push; no engine/protocol/dependency/telemetry change.

- 2026-11-03 (**gy**) — **uxv-3 (Visual) CLOSED; R-11 desktop canvas.** Worker
  `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approved in
  round 1** after the reviewer re-derived every box with its own probe; one text-only record
  correction (`8e749be`) closed wrong measurement figures and a parts list that did not sum, then
  passed a round-2 re-review. Integrated as `fb195b4` + `cd4fb3f`; the orchestrator held the
  `index.css` + scoped header/open/status class + shell/geometry/memo test reservation. The page cap
  is gone: `body` padding is the tokenised 16px gutter with a 24px step at ≥1440px and
  `main { max-width: 72rem }` was deleted, so the page inset is the only horizontal inset; the
  two-pane grid now runs `320px minmax(0,1fr)` with a 16px gap at 1024–1199px and a
  `@media (min-width: 1200px)` step to 360px, while the 1024px breakpoint, the `[data-pane]` rail
  variant and every ≤1023px `order` rule stay byte-identical apart from the sanctioned inset. Measured
  matrix, re-derived independently by the reviewer (all deltas 0px inside the ±2px window): 1024×700 →
  16/992/320/16/656; 1440×900 → 24/1392/360/16/1016; 1920×1080 → 24/1872/360/16/1496; 900×900 →
  16/868/stack/—/868. Four scoped classes on **existing** nodes only (h1 → page-title token, tagline
  → UI size, open-flow block, table-info → metadata size) cut the ready-workspace top from 225.16px
  to **127.88 / 135.88 / 135.88** against the ≤140px budget, with explicit line-heights so the
  figures do not depend on font metrics. The grid viewport became
  `clamp(280px, calc(100vh - 280px), 640px)` plus the `dvh` variant: the spec's 240px candidate was
  measured and **rejected inside this task** — it yields a 460px viewport whose footer's last pixel
  lands at 728.27, i.e. **28.27px below the 700px fold**, and it also defeats 1440×900 (footer bottom
  916.27 > 900) — so the reserve was raised to the measured **268.27px** (211.27px above the viewport
  - 3px gap + 54px footer), giving **420/620/640** and **11.73px** of slack at the smallest sample.
    At 1024×700 the section heading, its purpose, the column headers, the first ready row and the whole
    footer are in frame (footer 634.27–688.27), and no sample has horizontal document overflow.
    Invariants held: DOM sequence and heading map untouched (`App.tsx` changed four `className`
    attributes and dropped the unused `export` on `paneToggleLabel`, which nothing imported and whose
    accessible names remain pinned through the rendered DOM); grid internals and
    `App.memo-probe.test.tsx` untouched; 28px rows, header measurement, horizontal scroll, overscan
    contracts and dock placement unchanged; eight pre-existing `overflow: hidden` rules and no new one;
    no JS row-estimate change; ≤1023px ordering and scroll-never-clip behaviour unchanged. Pins: five
    real-browser geometry legs (one per matrix row asserting gutter/main/pane/gap/grid within ±2px,
    pane↔grid top alignment, ready-top ≤140, viewport height ±2px and no horizontal clip, plus the
    1024×700 first-paint acceptance) and four structural source pins in the new
    `apps/web/src/shell-geometry.test.ts`. Mutants killed: restoring the 72rem cap (1440/1920 right
    gutters measure 264/744px), the spec's 240px reserve (the footer leg and both height pins fail),
    and a **reviewer-designed** restore of the base `minmax(300px, 360px)` pane track (measured 360 vs
    the 320 matrix). Residual (non-blocking): the viewport-height pins restate the clamp so the footer
    leg is what binds the constant to the requirement; spec §4's “Settings must not cover the Open CTA
    at 1024px” was measured by hand (0px² overlap in idle and ready) but is not pinned;
    `.workbench-tools` still bounds the sticky pane with `100vh`; `--radius-md/lg` and
    `--font-family-mono` remain declared-but-unadopted (uxv-5). Merged verification at `cd4fb3f` (clean
    worktree, default ports, `CI=1 pnpm exec playwright test --retries=0`): **227 unit files / 3403
    tests, e2e 216 passed + 1 skipped, coverage 89.15/83.89/91.42/90.73, docs 119/0, ADR 46, 191
    changesets — all gates exit 0** (`/tmp/assay-ux-uxv3-merged/`). Visual frontier: **uxv-4** → uxv-5.
    No push; no engine/protocol/dependency/telemetry change.

- 2026-11-03 (**gx**) — **uxv-2 (Visual) CLOSED; R-10 token layer and named controls.** Worker
  `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approved on
  the first review**; integrated as `b487788`, with the orchestrator holding the `index.css` + named
  App/toolbar/export/telemetry class + theme-pin reservation. One new scheme-independent `:root`
  block adds semantic spacing (`--space-1/2/3/4/6/8` = 4/8/12/16/24/32px), control heights
  (`--control-height-compact`/`--control-height` = 32/36px), radii (`--radius-sm/md/lg` = 4/6/8px)
  and type aliases (`--font-size-ui/body/metadata/page-title` = 14/16/13/24px, plus UI and mono
  families) without renaming, removing or adding a single colour token. Adoption is deliberately
  bounded: the idle **Open** control and **Try with example data** (new `.open-button` /
  `.example-button` — previously bare buttons), the existing `.workbench-section-toggle` and
  `.workbench-pane-toggle` (spacing/height/radius/focus only, type size untouched so ug-13's
  title/purpose hierarchy survives), the telemetry Settings toggle plus a new Close and consent
  action, the export dialog's new `.export-action-primary` / `.export-action-secondary` and its
  format controls, and the two classes ug-8 left unstyled (`.edit-overlay-explanation`,
  `.export-staged-count` — type/spacing only). Exactly **two** primaries carry the single restrained
  accent rule (Open, export confirm); the consent pair is neutral by design so an accented answer
  cannot steer a privacy choice (ADR 0037); one shared `outline: 2px solid var(--color-focus)` with a
  2px offset covers all nine adopted action selectors plus the export radio; errors and stale state
  keep text **and** colour. No `button {}` selector, no colour literal, no motion and no
  `.grid-*`/`.schema-*`/`.filter-*`/`.sql-*` selector entered the adopted block, and every component
  diff is a class attribute only (App, ExportDialog, TelemetrySettings, TelemetryDisclosure — no
  logic, name, copy, testid, DOM-order or save/telemetry behaviour change). Pins: a new
  `design-tokens.test.ts` with 46 source pins (each scale alias declared once with its px value and
  absent from the dark block, type ranges, 24 per-control adoption assertions, exactly-two-primaries,
  neutral secondaries, consent never accent, the single 2px/2px focus rule over all nine selectors,
  **no bare element selector anywhere in the stylesheet**, no colour literal/motion/grid selector in
  the adopted block, and a retention pin keeping `.grid-sort-toggle` at 1.92/4.48px padding, 3px
  radius and 11.52px type) plus three both-scheme computed-style e2e legs (the whole scale resolves
  identically in light and dark while the colour tokens differ; primary vs secondary accent/neutral
  at 36px/4px/14px with weight 600 vs 500 and a **keyboard-reached** 2px ring on both; export,
  telemetry and ug-8 adoption) with browser-measured AA on every adopted pair (Open 10.53/7.57,
  example 16.26/12.46, export confirm 10.53/7.57, export close 16.26/12.46, staged count 5.18/8.13,
  explanation 7.46/8.62, Settings toggle 16.26/12.46 — light/dark). Mutants killed: dropping
  `.open-button` from the accent rule (unit + browser primary pin), dropping `.example-button` from
  the shared geometry/secondary rule (two unit pins + browser height pin), and a
  **reviewer-designed** global `button { padding: 2px }` (the no-bare-selector pin fires). The worker
  also re-ran uxv-1's configured-disclosure leg as extra evidence: the consent affordances now
  measure 16.26:1 light / 12.46:1 dark (was 5.33:1 dark on the UA control face), 3 collector POSTs
  intercepted and aborted, stock output restored endpoint-free. Residual (non-blocking): the browser
  `:focus-visible` proof covers two of nine adopted controls (the rest are source-pinned and no
  `outline: none/0` exists anywhere), the disabled-control AA claim is hand-computed rather than
  asserted, `--font-size-page-title`/`--radius-md/lg`/`--font-family-mono` are declared and pinned but
  await uxv-3/5 adoption, `.export-actions` margin-top 8→12px and `.export-formats` row-gap 12→8px are
  sanctioned value changes without retention pins, and turbo's cache-restore can leave stale hashed
  chunks in `apps/web/dist` (process note: `rm -rf` before a restored rebuild). Merged verification at
  `b487788` (clean worktree, default ports, `CI=1 pnpm exec playwright test --retries=0`): **226 unit
  files / 3399 tests, e2e 211 passed + 1 skipped, coverage 89.15/83.89/91.42/90.73, docs 119/0, ADR
  46, 190 changesets — all gates exit 0** (`/tmp/assay-ux-uxv2-merged/`). Visual frontier: **uxv-3**
  → uxv-4 → uxv-5. No push; no engine/protocol/dependency/telemetry change.

- 2026-11-03 (**gw**) — **uxv-1 (Visual) CLOSED; R-09 theme completeness.** Worker
  `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approve** after
  three fix rounds that were all about the evidence record, not the fix; integrated as `55784f1`,
  `334b9c0`, `f62607b`, `d85dec2`. The orchestrator held the exclusive `index.css` +
  theme/telemetry-test reservation for the row. **Defect:** `.telemetry-settings-dialog` and
  `.telemetry-disclosure` were painted with `var(--color-surface-panel, #fff)`; that token is defined
  nowhere in the token layer, so the hard-coded `#fff` fallback won in both schemes and both panels
  stayed white in dark mode — measured 1.21:1 (light `#e8eaed` text on `#ffffff`). **Fix:** the rule
  uses the defined, scheme-aware `--color-surface-elevated` (`#fbfcfe` light / `#1d2126` dark — the
  floating-panel semantic `.export-dialog` already uses) with the colour fallback **removed entirely**,
  so a future token typo fails evidence instead of silently repainting white. **Evidence:** a driven
  both-scheme browser measurement (the test computes contrast from live computed styles, not
  literals) gives Settings title/label 16.95:1 light and 13.43:1 dark, the disclosure copy the same,
  and the UA-rendered Close/consent controls 18.26:1 / 5.33:1; surface identity is asserted against the
  resolved token in both schemes; axe scans of both surfaces stay green with `DEFERRED_A11Y` still
  empty. A new unit pin requires a **bare `var(--token)`** (any colour fallback fails), the token must
  be declared in both scheme blocks with different values, and `--color-text` on it must clear 4.5:1
  in both schemes. The isolated configured-disclosure leg (its own spec + config outside the stock
  `tests/e2e` testDir, ports 4473/4479/4480, collector route registered **before** navigation and
  aborted, service workers blocked, fresh local storage) ran against a bundle **proven** to carry the
  endpoint: 2 passed per scheme, 3 collector POSTs intercepted and all aborted, 0 delivered, then
  stock output restored and the stock theme/telemetry/a11y legs re-run green — no production hook, no
  consent/storage/event change (only `index.css`, tests and one changeset changed). Round 1's reviewer
  found the privacy gate vacuously true on an empty interception array (now `intercepted.length > 0`
  per scheme, with a mutation showing zero attempts fail); rounds 2 and 3 corrected two provenance
  claims in the same evidence comment (the 1.21:1 figure is a standalone browser measurement, not an
  axe result and not a `theme.spec.ts` output, and the mutant repaints the **light** panel too — light
  axe passes because light text stays dark on white). Mutants killed: restoring the `, #fff` fallback
  (four unit pins, both identity pins and the dark pre-scan pin fail), and a reviewer drill pointing
  the rule at the defined page surface `--color-surface` (the unit pins pass and only the browser
  identity pin fails — proving the browser layer is load-bearing). **Documentation defect found and
  fixed here:** spec §6's configured-build command could never configure the bundle — turbo 2.x runs
  in strict env mode, `turbo.json` declares no `env`, so the variable is dropped and the task is
  usually a cache hit (`--force` does not help) — and its restore step left stale configured chunks
  because a cache-hit rebuild does not delete them. §6 now builds `@assay/web` directly and greps
  `apps/web/dist` for the endpoint before and after the leg, with the residual `turbo.json` `env`
  declaration recorded as the cleaner long-term fix (root config, deliberately not changed inside a
  visual row). Merged verification at `d85dec2` (clean worktree, default ports,
  `CI=1 pnpm exec playwright test --retries=0`, plus the configured leg on 4473/4479/4480): **225 unit
  files / 3353 tests, e2e 208 passed + 1 skipped, coverage 89.15/83.89/91.42/90.73, docs 119/0, ADR 46,
  189 changesets — all gates exit 0, configured leg 2 passed, restored dist endpoint-free**
  (`/tmp/assay-ux-uxv1-merged/`, logs `/tmp/assay-ux-uxv1-merged-logs/`). Residual (non-blocking): the
  UA-rendered buttons inside both surfaces still paint the platform control face (uxv-2's
  named-control inventory owns that), light `--color-surface-elevated`/`--color-surface` differ by one
  step so panel separation is mostly the 1px border (uxv-2 revisits), and the comment-only rounds live
  in the commit chain rather than being rewritten. Visual frontier: **uxv-2** → uxv-3 → uxv-4 →
  uxv-5. No push; no engine/protocol/dependency/telemetry change.

- 2026-11-02 (**gv**) — **ug-23 (Shell) CLOSED; the usability batch is complete (23 of 23 rows).**
  Worker `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approved
  on the first review**; integrated as `07a37d4`. All four code-observation riders landed in the
  reserved paths. (a) **CO-1** — the `usePipelineSession` call-site comment no longer claims the
  pipeline "jump[s] its outputs into the SQL pane's result surface": it states that p2-6 made previews
  grid-native (a materialized node's relation opens through the p2-1 `registerPipelineRelation` handle
  op and drives the same handle-based grid model a dataset open uses, rendered by the existing
  `DataGrid`), that the SQL-pane detour is retired, and that the later `data-bind-revision` contract
  ordinal and the ug-9/R-15 gate cross-link belong to the panel/session pair. Comment-only — the
  reviewer walked every changed line and each claim against `usePipelineSession.ts`,
  `PipelinePanel.tsx` and `App.tsx`. (b) **CO-2** — one pure `filterChipKey(filter)`
  (`JSON.stringify([column, predicate])`, the ordered-pair grammar the file already used for
  `filterListSignature`) replaces the colliding `` `${filter.column}:${filter.predicate}` `` join at
  **all three** chip-key sites (removable collapsed header chips, editable active rows and the
  display-only expanded-body list); rendering, labels, removal semantics and the FilterSpec grammar are
  untouched, and a deliberately colliding pair (`a:b`+`c` vs `a`+`b:c`) renders as two distinct chips
  with zero duplicate-key warnings and removes independently. (c) **CO-3** — the pane toggle's
  accessible name is now state-dependent and action-reflecting (`Collapse workbench pane` /
  `Expand workbench pane`, from a pure exported `paneToggleLabel`) while the in-pane `<nav>` keeps
  `Workbench sections`; `aria-expanded` and `aria-controls` are byte-identical to before, and the pins
  assert name uniqueness per role, that the two names differ, that neither leaks onto the other role,
  and that the label tracks `aria-expanded` — in unit tests and in real Chromium inside the ≥1024px
  shell test. (d) **CO-4** — the `row-uninsert` gloss is decided and applied as `undo row insert`
  (pluralises under the existing rule, matches the toolbar's own `Insert row` affordance, stays
  distinct from `row delete`), pinned at function level (singular, plural, plus a `/expunge/i` negative
  over all eight op kinds) and at the rendered toolbar surface through the real `EditToolbar`. Mutants
  killed: all three chip keys reverted to the colon join (duplicate-key warnings on both surfaces), the
  shared `Workbench sections` name restored on the toggle (unit and, after a rebuild, e2e), the gloss
  reverted (five pins), and a **reviewer-designed** partial-application drill that mutated each of the
  three key sites individually — proving no half-applied key fix can pass. The reviewer's CO-4
  assessment is **satisfied as scoped**: the domain-side `describeOp` text `expunge inserted row N`
  (`packages/domain/src/edit-ops.ts`) is **dormant, not live** — the web producers are only
  `row-insert`/`cell-set`/`row-delete`/`column-rename`/`column-cast`, undo/redo are pure cursor moves
  and history is in-memory only — so the jargon reaches no screen today, and the changed summary string
  is likewise unreachable until a producer exists, which the changeset and the render-pin header
  disclose instead of dressing it up as a fixed screen. Residual (non-blocking, recorded): **any future
  row that adds a web producer for `row-uninsert` must also gloss the `@assay/domain` `describeOp`
  string** (with a `@assay/domain` changeset), otherwise `HistoryPanel` would render the jargon; CO-2's
  load-bearing assertions are the duplicate-key-warning lines (the removal leg pins removal semantics,
  not the collision). Merged verification at `07a37d4` (clean worktree, default ports,
  `CI=1 pnpm exec playwright test --retries=0`): **224 unit files / 3349 tests, e2e 205 passed + 1
  skipped, coverage 89.15/83.89/91.42/90.73, docs 119/0, ADR 46, 188 changesets — all gates exit 0**
  (`/tmp/assay-ux-ug23-merged/`, logs `/tmp/assay-ux-ug23-merged-logs/`). **The usability batch is
  complete: ug-1…ug-23 CLOSED, all three lanes closed.** The only UX work left in this pack is the
  visual lane, where uxv-1 is eligible only under an exclusive CSS/theme-test reservation. No push; no
  engine/protocol/dependency/telemetry change.

- 2026-11-02 (**gu**) — **ug-22 (Shell) CLOSED; sticky-nav reading order, DOM untouched.** Worker
  `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer,
  **request-changes** on a trivially-true pin and a false evidence claim → fix commit → fresh-session
  **approve**; integrated as `25f95b9` + `e73dda4`. `WORKBENCH_SECTIONS` now reads **schema,
  filters, grid, validation, compare, sql, editing, history, export, record, profile, pipeline** — a
  pure array edit with the same twelve ids and titles and `pipeline` last per the q-15 placement
  ruling, so the "why do my rows look like this?" loop (filter → validate → compare → query) is one
  nav link away instead of Filters sitting eighth. This is the one change the ruling authorizes: the
  reviewer independently extracted the `<WorkbenchSection id>` JSX order and the `h2` order at base
  and at the change and found them byte-identical, `index.css` carried no `order:`/`display:contents`
  change, and `App.headings.test.tsx` stayed green without edits; the commit cites ADR 0044 / D14 +
  q-15 and states the boundary. Pins: `App.shell.test.tsx` `NAV_ORDER`, `pipeline`-last and
  `filters`-before-`grid`-in-the-nav; the pre-existing `DOM_ORDER`/`TOOL_DOM_ORDER` `toEqual` pins
  and the twelve-`h2` map for the unchanged DOM; one dedicated live decoupling test reading the
  rendered nav `<a>` list and the rendered `.workbench-section` list with `>= 0` guards on both ids
  and asserting `navIds.indexOf('grid') !== domIds.indexOf('grid')` (nav 2 vs DOM 10); and the nav
  list plus a `pipeline`-last assertion in `tests/e2e/shell.spec.ts`, re-pointed locator-only and
  reviewed as an in-scope pin update (no assertion removed or weakened, `DOM_ORDER`, heading map,
  geometry, sticky and `scroll-margin` legs untouched). Round 1's finding: the worker's first
  `grid`-before-`filters`-in-the-DOM assertion scoped its query to `.workbench-tools`, which never
  contains `grid` (it renders in `.workbench-center`), so it evaluated `-1 < 6` behind an earlier
  `toEqual` and could never fail — and the comment, changeset and commit message claimed the pair
  "makes the decoupling non-vacuous" when nav and DOM actually agree for that pair. The fix replaced
  it with the live comparison above and corrected all three claim sites (`ef89942` itself was not
  amended; `deec89e` records the correction). Mutants killed: a JSX DOM swap instead of an array
  edit (heading map + shell DOM pins fail), dropping `record` from the array (nav-order pin fails),
  making the nav and DOM indexes equal (the decoupling pin fails on its own line — `expected 10 not
to be 10`), and removing `grid` from the nav (the `>= 0` guard fires at `:334`). Residual
  (non-blocking): the superseded claim survives in `ef89942`'s commit message by design (history is
  not rewritten), and the decoupling test pins absolute-index inequality for two of twelve ids while
  the `toEqual` pins, heading map and e2e cover the rest. Merged verification at `e73dda4` (clean
  worktree; the default 4173 was held by a foreign preview server, so the merged e2e ran on the
  documented alternate ports 4573/4579/4580, `CI=1 pnpm exec playwright test --retries=0`): **223
  unit files / 3339 tests, e2e 205 passed + 1 skipped, coverage 89.15/83.89/91.41/90.73, docs 119/0,
  ADR 46, 187 changesets — all gates exit 0** (`/tmp/assay-ux-ug22-merged/`, logs
  `/tmp/assay-ux-ug22-merged-logs/`). Remaining runtime row: Shell **ug-23**. No push; no
  engine/protocol/dependency/telemetry change.

- 2026-11-02 (**gt**) — **ug-21 (Shell) CLOSED; opening progress + session-token cancel.** Worker
  `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer, **approved on
  the first review**; integrated as `8458ad1`. (a) While `phase.kind === 'opening'` the UI shows a
  native, genuinely indeterminate `<progress aria-label="Opening progress">` — no `value`, no `max`,
  no `aria-valuenow`, no `aria-live`, placed outside the existing single polite live region — beside
  the unchanged `Opening…` status copy. Nothing in the affordance carries a percentage, byte count,
  row count or filename (ADR 0025). (b) A `Cancel opening` button, rendered **only** in the opening
  phase, returns the app to a clean idle frame through the **existing** guard:
  `datasetSession.beginSession()` (bump `tokenRef` first, then run every registered domain reset)
  followed by `setPhase({ kind: 'idle' })`. The in-flight open's existing post-`await` token
  comparisons therefore drop its result — no phase flip, no `open-error`, no stale dataset — and a
  subsequent open behaves exactly as before and reaches `ready`. There is no second cancellation
  path, no `AbortController` and no engine interrupt (the protocol has none; the code comment and the
  changeset state that honestly, and the cancel is documented as a session discard plus UI reset).
  `openDataFile`, its guard order and its post-await checks are byte-identical to base — the commit
  is insertions-only across seven files. (c) `idle`/`ready`/`error` render neither affordance and the
  Open button's opening-phase `disabled` is unchanged. Pins: `App.open-status.test.tsx` gains three
  legs (indeterminate + accessible-name contract; a controllable deferred open resolved **after**
  cancel leaves the phase `idle` with zero schema calls and no error, then a follow-up open reaches
  `ready`; idle/ready/error absence), `lib/app.test.ts` pins the exact labels/copy, and one
  real-Chromium `tests/e2e/open-cancel.spec.ts` holds the first real `engine/open` behind a
  **test-owned** `addInitScript` gate (no production hook, no arbitrary sleep), cancels mid-open,
  releases the held response, asserts `data-phase="idle"` with no error, then opens
  `customers.parquet` to `ready` (5 rows × 4 columns). Mutations killed: dropping the
  `beginSession()` bump (the cancelled open flipped to `ready` — `expected 'ready' to be 'idle'`),
  giving the progress a fixed `value` (indeterminate pin failed), and the reviewer's own drill
  removing the post-`engine/open` token comparison (the late chain ran on, `expected 1 to be +0`
  schema calls — proving no single post-await check is decorative). Residual (non-blocking): the
  e2e's post-release "late result discarded" assertion is deterministically vacuous with respect to
  the token bump (the reviewer removed the bump and the spec still passed 3/3; the component pin is
  the load-bearing evidence, so strengthening the gate or correcting its comment is a follow-up
  candidate), the opening state is not driven by the axe scans (component aria pins substitute), and
  a cancelled chain that already passed `rowCount` leaves `historyRef`/`overlayRef`/an engine handle
  exactly as today's pre-existing AR-W13 stale-chain behaviour does — nothing renders it in `idle`
  and the next open overwrites it. Merged verification at `8458ad1` (clean worktree at the merged
  tip, default ports, `CI=1 pnpm exec playwright test --retries=0`): **223 unit files / 3338 tests,
  e2e 205 passed + 1 skipped, coverage 89.15/83.89/91.41/90.73, docs 119/0, ADR 46, 186 changesets —
  all gates exit 0** (`/tmp/assay-ux-ug21-merged/`, logs `/tmp/assay-ux-ug21-merged-logs/`); one
  known engine-side `row-diff-agreement` CLI internal-error flake failed the first coverage run and
  passed isolated and on the full rerun (recorded, no threshold weakened). Current frontier: Shell
  **ug-22** → ug-23; uxv-1 only under an exclusive CSS/theme-test reservation. No push; no
  engine/protocol/dependency/telemetry change.

- 2026-11-02 (**gs**) — **ug-20 (Panels) CLOSED; Panels lane complete.** Worker
  `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer,
  **request-changes** on a vacuous accessible-name pin (the enabled `Show only failing rows`
  control was never checked) and a stale starter status on a schema-equal dataset swap → fix →
  **approve**; integrated as `3078797` + `5bad2c3`. (a) The validation zero state offers
  `Download a starter contract`: a pure builder maps only confidently mappable schema columns to
  the real contract vocabulary (aliases exact, `DECIMAL(p,s)`/`VARCHAR(n)` validated, arrays,
  nested and unknown types omitted rather than guessed), emits canonical YAML with static
  `starter-contract` metadata and `dataset.min-rows: 1` (no dataset filename or values), and
  delivers a NEW file through the established hidden-anchor discipline; the button is disabled
  without a schema, absent outside the `none` state, never auto-imports, reports value-free
  success/failure, and the status clears on dataset swaps. (b) Each enabled failure-filter control
  states `Replaces the current 1 filter` / `Replaces the current 2 filters` when filters are
  active (absent at 0, not on disabled variants), wired from the real `model.filters` count; the
  enabled controls’ accessible names are unchanged (pinned, note as a sibling). App adds exactly
  the two prop passes; `report-export.ts`, engine, protocol, dependencies and telemetry are
  untouched. Eight mutations were killed (dropped type mapping, note at 0, wrong plural,
  enabled-without-schema, note nested in the enabled button, dropped status-clear dependency,
  success-on-throw, filename leak). Merged verification at `5bad2c3` (clean worktree, default
  ports, `CI=1 --retries=0`): **223 unit files / 3334 tests, e2e 204 passed + 1 skipped, coverage
  89.14/83.88/91.41/90.73, docs 119/0, ADR 46, 185 changesets — all gates exit 0**
  (`/tmp/assay-ux-ug20-merged/`). Residual (non-blocking): synchronous-only delivery catch; the
  schema-equal swap trigger is code-read-verified rather than e2e-pinned; timestamptz types are
  conservatively omitted. **Panels lane complete.** Current frontier: **ug-21 (Shell)** → ug-22 →
  ug-23; uxv-1 only under an exclusive CSS/theme-test reservation. No push; no
  engine/protocol/dependency/telemetry change.

- 2026-11-01 (**gr**) — **ug-19 (Grid) CLOSED; contrast + in-flight feedback hardening; Grid lane
  complete.** Worker `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh
  reviewer, **request-changes** on two Majors (a queued loading-row edit could open on a renumbered
  logical row after an overlay-induced reorder; the dataset-replacement pin was vacuous) plus a
  NULL-marker AA failure → fix → **approve**; integrated as `b1444dc` + `0ac3447`. (a)
  Empty-state/secondary text uses `--color-text-secondary`; the record inspector’s NULL marker uses
  a new semantic `--color-null-text` measured ≥4.5:1 on every real surface in both schemes (light
  5.37/5.03, dark 7.70/6.37); both-scheme axe scans now drive a DuckDB-verified NULL row and the
  grid/SQL zero-result states with the empty allowlist unchanged. (b) The grid exposes `aria-busy`
  and a polite footer `Sorting…`/`Filtering…` status through minimal App/FilterBar/DataGrid wiring,
  cleared on settle for success and failure, Filtering winning when both run, sort epochs counted,
  unmount cleanup pinned, and the read-only preview rendering no busy UI. (c) A loading-row
  double-click/Enter queues one pending edit that opens only on the captured logical key and retires
  silently on an overlay-revision change, drops visibly on an error settle, is replaced by newer
  gestures and cleared by dataset swaps; ready-row editing is unchanged. Ten mutations were killed
  (faint on an empty-state rule, dropped settle clear, restored early return, dataset/overlay/key
  guards, unmount cleanup, App dataset clear, profile faint, old NULL token). Merged verification at
  `0ac3447` (clean worktree, default ports, `CI=1 --retries=0`): **221 unit files / 3316 tests, e2e
  203 passed + 1 skipped, coverage 89.19/83.85/91.42/90.77, docs 119/0, ADR 46, 184 changesets — all
  gates exit 0** (`/tmp/assay-ux-ug19-merged/`). Residual (non-blocking): the error-notice in the
  overlay-retirement branch is unpinned; the captured-key guard is defensive. Grid lane complete;
  current frontier: **ug-20 (Panels)**, **ug-21 (Shell)**, then ug-22/ug-23; uxv-1 only under an
  exclusive CSS/theme-test reservation. No push; no engine/protocol/dependency/telemetry change.

- 2026-11-01 (**gq**) — **ug-18 (Grid) CLOSED; filter compose row + collapsed chips.** Worker
  `opencode-go/deepseek-v4.1-flash` → `opencode-go/mimo-v2.6-flash` xhigh reviewer,
  **request-changes** on a Critical untouched-active-row Apply that silently removed the filter
  after a programmatic `setFilters` (plus stale prefill, an unpinned removal guard/rollback and
  duplicate removal surfaces) → fix → **approve**; integrated as `51a3e46` + `4d3cb54`. The
  expanded Filters body is now one `Filter on:` compose row (column, kind-derived operator, value
  only when needed, Apply) compiled through the existing builder with single-line rejections and
  the existing pending/rollback path, followed by editable active rows that always apply what they
  display (an explicitly emptied input still removes) and the per-column SQL-fragment escape hatch
  inside a collapsed `SQL predicates` disclosure. The collapsed summary names the active columns
  (`Filters · N active: col1, col2`) with chips and remove buttons as siblings of the toggle
  (never nested), and removal works while collapsed through the same guard/rollback; exactly one
  removal control per filter per state. The uxc-4 latch (including collapse-mid-apply), Enter
  handling, framed filter errors and programmatic bridges are preserved; no grammar, engine,
  protocol or telemetry change. Four e2e specs were re-pointed locator-only and reviewed. Merged
  verification at `4d3cb54` (clean worktree, default ports, `CI=1 --retries=0`): **217 unit files /
  3288 tests, e2e 199 passed + 1 skipped, coverage 89.13/83.72/91.22/90.70, docs 119/0, ADR 46, 183
  changesets — all gates exit 0** (`/tmp/assay-ux-ug18-merged/`). Residual (non-blocking): the
  internal `applyList` pending guard is unreachable behind disabled controls and therefore unpinned.
  Current frontier: **ug-19 (Grid)**, **ug-20 (Panels)**, **ug-21 (Shell)**; uxv-1 only under an
  exclusive CSS/theme-test reservation. No push; no engine/protocol/dependency/telemetry change.

- 2026-11-01 (**gp**) — **ug-11 (Grid) CLOSED; row identity visible, and the reviewer roster
  changed.** Two independent review rounds at `5857685`/`e80a185`/`edd15de`, integrated as
  `e3e0dc1`/`eb23b53`/`79febe5`. (a) A sticky, 1-based row-number gutter is the first track in the
  header and every body row (`role=rowheader`, `#` columnheader, `aria-colcount` +1, opaque striped
  background, right separator, z-index under the sticky header) and stays pinned on horizontal
  scroll. The record dock title, region label and reloading label deliberately moved to the same
  1-based convention with every old 0-based pin updated; ug-12’s `base #<ordinal>` announcement
  remains the logical base ordinal. (b) Dock ◀ Prev / ▶ Next step to the immediate neighbour
  (N-1 / N+1), disabled only at dataset bounds or when the neighbour is `error`; a `loading`
  neighbour rides the existing uxc-2 pending gesture, pinned for the open-dock “pending lands
  error” drop (same section stays on row N, `onClosed` once, no stranded focus). Stepping is O(1)
  (one `getRow` per direction, bounds-checked first); a 100k-row sparse-cache call-count pin (≤6,
  actual 4) kills a render-path and a click-only dataset walk. The review rounds caught an
  unbounded adjacent-ready scan (real main-thread risk on million-row data) and then a vacuous
  error-neighbour pin; both were fixed before integration. **Roster:** the independent reviewer
  switched from `openai-codex/gpt-6-luna` to `opencode-go/mimo-v2.6-flash` on 2026-10-31 when the
  Luna credit was exhausted; the switch is now recorded in §4 and operating-model §7.6. Merged
  verification at `79febe5` (clean worktree, default ports, `CI=1 --retries=0`): **217 unit files /
  3262 tests, e2e 198 passed + 1 skipped, coverage 89.07/83.70/91.01/90.65, docs 119/0, ADR 46, 182
  changesets — all gates exit 0** (`/tmp/assay-ux-ug11-merged/`). Residual (non-blocking,
  follow-up candidate): the “later notification is not a second drop” assertion is vacuous against
  the `handledSeqRef` guard because the harness clears the request first; behaviour is idempotent.
  Current frontier: **ug-18 (Grid)**, **ug-20 (Panels)**, **ug-21 (Shell)**; uxv-1 only under an
  exclusive CSS/theme-test reservation. No push; no engine/protocol/dependency/telemetry change.

- 2026-10-31 (**go**) — **ug-12 (Grid) CLOSED; keyboard completion.** Worker
  `opencode-go/deepseek-v4.1-flash` → independent `openai-codex/gpt-6-luna` xhigh reviewer, **approve**
  at `d3af2ec`. (a) One explicit `.grid-cell:focus-visible` rule (existing `--color-focus` token,
  2px, offset -2px) with a keyboard-driven computed-style pin in the roving-tabindex e2e leg. (b)
  Validation and diff “Show row” announce exactly `Showing <displayKey> in the grid and record
inspector` through the existing single polite live region — `<displayKey>` is the domain
  `displayRowKey(rowKey)` (`base #12` / `insert #3`), value-free row identity per ADR 0025 — and
  roving focus lands on the target grid row (active element is the `[data-row-index]` row at
  `tabIndex=0`) with the record inspector open on the same row. `NavigateToRow` gained an optional
  display label, passed by both session jump handlers; failed jumps keep the existing `jumpError`
  flow and announce nothing; repeated jumps re-announce via the existing sequence. Merged
  verification at `d3af2ec` (clean worktree, default ports, `CI=1 --retries=0`): **214 unit files /
  3247 tests, e2e 196 passed + 1 skipped, coverage 89.05/83.67/91.00/90.65, docs 119/0, ADR 46, 181
  changesets — all gates exit 0** (`/tmp/assay-ux-ug12-merged/`; the first e2e attempt was refused
  by a stale preview server on 4173 and the retry on the same default ports was green). Dual-scheme
  axe clean. Current frontier: **ug-11 (Grid)**, **ug-20 (Panels)**, **ug-21 (Shell)**; uxv-1 only
  under an exclusive CSS/theme-test reservation. No push; no engine/protocol/dependency/telemetry
  change.

- 2026-10-31 (**gn**) — **ug-6 (Shell) CLOSED; undo/redo shortcuts + first-append History cue.**
  Worker `opencode-go/deepseek-v4.1-flash` → independent `openai-codex/gpt-6-luna` xhigh reviewer,
  **approve on the first review** at `b2c6ce1`. A single document-level keydown listener (ready
  only, cleaned up on unmount, at most one call per event, preventDefault only when handled) maps
  Ctrl/Cmd+Z → undo and Ctrl/Cmd+Shift+Z / Ctrl/Cmd+Y → redo to the existing handlers, and never
  hijacks native text undo inside input/textarea/select/contenteditable hosts (including nested
  children) — the classification is a pure Node-tested helper. The History section auto-expands on
  the first appended operation only (0→>0), never on undo/redo or dataset open, and never re-opens
  after a user collapse; ug-17’s `History · N pending` summary is unchanged. The ux-3 single visible
  Undo/Redo pair is preserved (shortcuts only). No telemetry; no engine/overlay change. Merged
  verification at `b2c6ce1` (clean worktree, default ports, `CI=1 --retries=0`): **211 unit files /
  3237 tests, e2e 196 passed + 1 skipped, coverage 88.92/83.57/90.76/90.50, docs 119/0, ADR 46, 180
  changesets — all gates exit 0** (`/tmp/assay-ux-ug6-merged/`); one known engine-side
  `row-diff-agreement` coverage flake passed on immediate rerun, recorded not hidden. Current
  frontier: **ug-12 (Grid)**, **ug-20 (Panels)**, **ug-21 (Shell)**; uxv-1 only under an exclusive
  CSS/theme-test reservation. No push; no engine/protocol/dependency/telemetry change.

- 2026-10-31 (**gm**) — **ug-5 (Grid) CLOSED; focused-cell copy shipped.** Worker
  `opencode-go/deepseek-v4.1-flash` → independent `openai-codex/gpt-6-luna` xhigh reviewer,
  **approve on the first review** at `d814fdf`. Ctrl/Cmd+C on a focused, non-editing grid cell
  copies the display value (the same `formatCell(value, type, parsedType)` composition the cell
  renders, never `String(raw)` or DOM scraping) and announces exactly `Value copied.` via the
  existing single polite live region. Null/empty display values copy nothing and say
  `Nothing to copy — this cell is empty.`; a missing/rejected clipboard says
  `Copy failed — the clipboard is unavailable.` with no unhandled rejection. The shortcut is
  cell-scoped (no document listener), only Ctrl/Cmd+C without Alt, and never intercepts while an
  editor is open or the target is an input/select/textarea/contenteditable. Copy mutates no state,
  history, overlay or filters; messages are value-free; no telemetry. Merged verification at
  `d814fdf` (clean worktree, default ports, `CI=1 --retries=0`): **209 unit files / 3220 tests, e2e
  195 passed + 1 skipped, coverage 88.88/83.53/90.73/90.48, docs 119/0, ADR 46, 179 changesets —
  all gates exit 0** (`/tmp/assay-ux-ug5-merged/`). Current frontier: **ug-6 (Grid)**, **ug-20
  (Panels)**, **ug-21 (Shell)**; uxv-1 only under an exclusive CSS/theme-test reservation. No push;
  no engine/protocol/dependency/telemetry change.

- 2026-10-31 (**gl**) — **ug-4 (Grid) CLOSED; capability-true grid interaction language shipped.**
  Worker `opencode-go/deepseek-v4.1-flash` → independent `openai-codex/gpt-6-luna` xhigh reviewer,
  **request-changes** on one Major (unconditional interaction copy claiming edit/inspect/navigate in
  the read-only pipeline preview; the review also caught tests pinning the misleading output) → fix
  commit → fresh-session **approve**. Integrated at `784805c` (`178ffa5` + `784805c`). The editable
  ready grid carries the byte-exact one-line hint `Double-click a cell to edit · Enter edits the
focused cell · Esc cancels`, outside the role=grid subtree and referenced by the grid’s
  `aria-describedby` via a per-instance `useId`; the footer has a native Keyboard `<details>` listing
  only the verified shortcuts (double-click/Enter edit, Esc cancel, Enter-on-row inspect, arrows,
  Home/End, Ctrl/Cmd+Home/End, Tab/Shift+Tab). Hint, keyboard groups and the description are all
  capability-derived, so the read-only pipeline preview claims nothing false; Diagnostics is
  untouched; no new key handlers, no DOM reorder, no telemetry. Merged verification at `784805c`
  (clean worktree, default ports, `CI=1 --retries=0`): **207 unit files / 3201 tests, e2e 194 passed
  - 1 skipped, coverage 88.84/83.45/90.68/90.44, docs 119/0, ADR 46, 178 changesets — all gates exit
    0** (`/tmp/assay-ux-ug4-merged/`). Current frontier: **ug-5 (Grid)**, **ug-20 (Panels)**,
    **ug-21 (Shell)**; uxv-1 only under an exclusive CSS/theme-test reservation. No push; no
    engine/protocol/dependency/telemetry change.

- 2026-10-31 (**gk**) — **ug-17 (Shell) CLOSED; collapsed section state summaries shipped.** Worker
  `opencode-go/deepseek-v4.1-flash` → independent `openai-codex/gpt-6-luna` xhigh reviewer,
  **approve on the first review** at `9a31cd6`. `WorkbenchSection` accepts an optional `summary`
  slot for managed disclosures only: byte-exact `Validation · N failing` (current verdict’s failing
  **rule** count), `Compare · N changed` (current row-diff `changed.count`) and `History · N pending`
  (`activeOps(history).length`), each rendered only at N>0 in verdict/result states and visible
  while the section is collapsed. The toggle’s accessible name is unchanged, the summary is appended
  to `aria-describedby` only when present, inner-disclosure sections keep their own idioms, and the
  twelve R-14 purpose/name pins plus heading pins are unchanged and green. Counts are value-free; no
  telemetry; no DOM reorder; no engine/grid change. Merged verification at `9a31cd6` (clean worktree,
  default ports, `CI=1 --retries=0`): **206 unit files / 3190 tests, e2e 193 passed + 1 skipped,
  coverage 88.84/83.41/90.68/90.44, docs 119/0, ADR 46, 177 changesets — all gates exit 0**
  (`/tmp/assay-ux-ug17-merged/`). Current frontier: **ug-4 (Grid)**, **ug-20 (Panels)** and
  **ug-21 (Shell)**; uxv-1 only under an exclusive CSS/theme-test reservation. No push; no
  engine/protocol/dependency/telemetry change.

- 2026-10-31 (**gj**) — **ug-16 (Panels) CLOSED; profile stats click-to-act shipped under the settled
  typed-refusal design.** Worker `opencode-go/deepseek-v4.1-flash` (commits `9c5310b` + review fix
  `472be2a`) → independent `openai-codex/gpt-6-luna` xhigh reviewer, **request-changes** on two
  async-lifecycle Majors (an earlier failure rollback could overwrite a later successful filter;
  a late rejection after undo or a new dataset could restore stale filters and resurrect feedback)
  → fix commit → fresh-session re-review **approve**; integrated as `30063f4` + `3b494f5`. Profile
  top-k values and null counts are real buttons: every click is planned against the active ops +
  effective schema first, a resolved column compiles through the existing builder against the
  **effective** type and applies via `replaceColumnFilter`/`setFilters` (chips from the existing
  FilterBar, no grammar change), a renamed column applies no filter and renders the byte-exact
  refusal naming base+current, an unresolved column renders the byte-exact generic refusal,
  cast/type mismatch surfaces the builder's readable rejection with no coercion, and zero-row
  results keep the existing empty state. Round 2 added the FilterBar-style synchronous single-flight
  gate + disabled filter controls and attempt/model/dataset identity checks after every `await`.
  R-16 hint/note, `profile-table-id`, `profile(handle)`/engine untouched; no re-profile; no telemetry.
  Merged verification at `3b494f5` (clean worktree, default ports, `CI=1 --retries=0`): **205 unit
  files / 3183 tests, e2e 192 passed + 1 skipped, coverage 88.72/82.77/90.39/90.31, docs 119/0,
  ADR 46, 176 changesets — all gates exit 0** (`/tmp/assay-ux-ug16-merged/`). Current frontier:
  **ug-17 (Shell)**, **ug-4 (Grid)** and **ug-20 (Panels, now eligible)**; uxv-1 only under an
  exclusive CSS/theme-test reservation; no maintainer decision blocks the runtime lane. No push; no
  engine/protocol/dependency/telemetry change.

- 2026-10-30 (**gi**) — **ug-16 design pass settled; pickup pack ready for another thread.** At the
  maintainer's request, the ug-16 renamed/deleted-column prerequisite is decided in
  [20261030-ug16-renamed-column-design.md](handoff/20261030-ug16-renamed-column-design.md):
  **typed refusal, no remap** — a base-derived stat is actionable only when its column resolves on
  the edited view; a renamed column refuses with byte-exact copy naming base and current, an
  unresolved column refuses generically, cast/type mismatch never coerces, and zero-row results
  keep the existing empty state. The ug-16 queue row is now **READY** (predecessor ug-10 CLOSED at
  `f667a87`), the spec §1 status reflects it, and the pickup pack gained a ready-to-paste §3b
  worker brief. Current frontier: **ug-16 (Panels, ready)**, **ug-17 (Shell)**, **ug-4 (Grid)**;
  uxv-1 only under an exclusive CSS/theme-test reservation; no maintainer decision blocks the
  runtime lane. Docs-only; no runtime/engine/dependency/telemetry/remote change.

- 2026-10-30 (**gh**) — **ug-10 (Panels) CLOSED; R-16 profile honesty shipped.** Worker
  `opencode-go/deepseek-v4.1-flash` → independent `openai-codex/gpt-6-luna` xhigh reviewer,
  **approved on the first review** at `f667a87`. The panel now renders the byte-exact standing hint
  `Statistics describe the file as opened — staged changes are not included.` in every expanded
  state and the byte-exact singular/plural note (`1 staged change is not reflected here — the grid
uses the edited view. Validation must be run explicitly against the edited view.` / `N staged
changes are …`) while `activeOps(history).length >= 1`, disappearing at 0 and after undo, with no
  stale/re-run banner, no re-run-for-edits control and no auto-recompute on overlay revision
  change; `profile(handle)` and `packages/**` untouched, idle `profile-table-id` preserved.
  Merged verification at `f667a87` (clean worktree; e2e on 4573/4579/4580, `CI=1 --retries=0`):
  **202 unit files / 3142 tests, e2e 189 passed + 1 skipped, coverage 88.60/82.74/89.83/90.15,
  docs 118/0, ADR 46, 175 changesets — all gates exit 0** (`/tmp/assay-ug10-merged/`). Next Panels
  row **ug-16**, whose renamed/deleted-column disclosure/refusal/mapping design is a dispatch
  prerequisite; then ug-20. No push; no engine/protocol/telemetry change.

- 2026-10-30 (**gg**) — **UX-D1 RESOLVED by the maintainer: Option C** (honest labeling now;
  overlay-aware profile chartered separately). Recorded in
  [20261029-ux-d1-amendment.md](handoff/20261029-ux-d1-amendment.md) §7 (ticked, dated, attributed) and in
  spec §7; **R-16 is now authorized** in spec §2 (byte-exact base-as-opened hint + singular/plural
  staged-changes note, all four expanded states, no stale/re-run banner, no auto-recompute, engine
  untouched) and in the spec §8 index (owner ug-10). The ug-10 queue row is reworded to the amended
  contract and marked AUTHORIZED; the Panels lane frontier is now **ug-10 → (after merged landing)
  ug-16 → ug-20**. Option B is chartered as a **planning-only** engine candidate
  ([20261030-overlay-profile-candidate.md](handoff/20261030-overlay-profile-candidate.md)) — no dispatch,
  no protocol/domain/`DataEngine` change authorized; the architect must resolve that footprint
  before any future ruling. Spec header/§1, visual queue, pickup pack, product/08, open-threads and
  open-asks were updated in the same change. Docs-only; no runtime, engine, dependency, telemetry or
  remote change.

- 2026-10-30 (**gf**) — **ug-15 (Shell) CLOSED; drag-and-drop open.** Worker
  `opencode-go/deepseek-v4.1-flash` → independent `openai-codex/gpt-6-luna` xhigh reviewer, one
  request-changes round (idle guard read a passive-effect phase mirror, so a same-task
  click-then-drop could start a second open) → approve. Code `1261bdb` + fix `8a38e0e`: a dropped
  `File` is parked in a one-shot ref and consumed by the same `openDataFile` (same `beginSession`
  guard, post-await token checks, identity resets, phase transitions, ug-14 classified error,
  telemetry) with no picker call; window-level `dragover`/`drop` preventDefault in every phase but
  act only when idle; the phase mirror is synchronous with every transition; idle-only affordance
  plus a readable no-`File` notice. Pins: 6 App-level (including the same-task interleaving) + 2
  e2e (genuine `DataTransfer` with real fixture bytes → `data-phase="ready"`, 5 rows, zero chooser
  events; non-file payload → readable copy, still idle). Merged verification at `8a38e0e` (clean
  worktree; e2e on 4573/4579/4580 because an unrelated preview server held 4173, `CI=1
--retries=0`): **200 unit files / 3127 tests, e2e 188 passed + 1 skipped, coverage
  88.59/82.73/89.83/90.15, docs 117/0, ADR 46, 174 changesets — all gates exit 0**
  (`/tmp/assay-ug15-merged/`). Next runtime rows **ug-17 (Shell)** and **ug-4 (Grid)**; Panels still
  behind the UX-D1 ruling. No push; no engine/protocol/telemetry change.

- 2026-10-30 (**ge**) — **ug-14 (Shell) CLOSED; open-failure recovery + error-copy consolidation.**
  Worker `opencode-go/deepseek-v4.1-flash` → independent `openai-codex/gpt-6-luna` xhigh reviewer,
  two request-changes rounds (cause-mapping honesty; filter rollback copy; end-to-end
  exception-name threading) → approve. Code `5439107` + fixes `edf07a5`, `00f045e`, `c694eca`:
  `open-error` shows a classified one-line cause with the exact `Choose a different file…` retry
  re-entering the guarded open chain, raw engine text only in a collapsed `<details>`, pinned with
  synthetic `fixtures/invalid/corrupt.parquet` (component + real-picker e2e); the shared
  `engineErrorLine`/`engineErrorMessage`/`classifyOpenFailure` helper is adopted by
  open/SQL/profile/filter and the validation/diff call sites (UG-25 “edit” leak gone; DOM file-read
  names threaded through `Phase['error'].errorName`). Merged verification at `c694eca` (clean
  worktree, default ports): **199 unit files / 3121 tests, e2e 186 passed + 1 skipped on two
  consecutive fresh-server runs (`CI=1 --retries=0`), coverage 88.58/82.72/89.81/90.13, docs 117/0,
  ADR 46, 173 changesets — all gates exit 0** (`/tmp/assay-ug14-merged/`). Two earlier e2e attempts
  died with `ERR_CONNECTION_REFUSED` (a reused preview server), recorded rather than dropped. Next
  runtime rows **ug-15 (Shell)** and **ug-4 (Grid)**; Panels still behind the UX-D1 ruling. No
  push; no engine/protocol/telemetry change.

- 2026-10-29 (**gd**) — **docs coherence refinement of the UX/UI pack (no runtime change).**
  Corrected current-state claims without touching implementation or decisions: the spec header now
  separates 2026-10-26 authorship from the 2026-10-29 status; the runtime baseline is **recorded at
  `385649b`** (not a main-tip claim) with docs 116/0 at that revision and the current pack 117/0;
  ug-1/2/3/7/8/9/13 are listed CLOSED with 16 ug rows remaining (15 open + ug-10 blocked);
  **uxv-1** is eligible only with an exclusive CSS/theme-test reservation; uxv-2…5 stay
  dependency-gated and uxv-6 deferred; ownership is ug R-01…R-08/R-14/R-15 and uxv R-09…R-13, with
  R-16 proposed only. Fixed the product format claim (four inputs — Parquet/CSV/JSONL/JSON;
  Arrow is internal transport, Arrow/Feather input unsupported/deferred). Latest verified push is
  `dee10f8`; the uncommitted `README.md`/`docs/assets/`/`.dsh/` are foreign work and **not pushed**.
  Live changesets 172. The UX-D1 brief now cites its own §7 decision block, proposes safer profile
  copy (no validation-freshness promise), and treats domain/`DataEngine` changes as open Option B
  design options, not a mandate. **This entry corrects the previous gc changelog: R-16 is an §8
  index row only — never §2 before a maintainer approval.**
- 2026-10-29 (**gc**) — **docs coherence pass + UX-D1 amendment drafted (pending a maintainer ruling).** The handoff pack now presents one current state for the next thread: spec §8 gained a **proposed
  R-16 index row** — not §2; §2 gains R-16 only if the maintainer approves UX-D1 — plus a living [requirement-status index](../product/09-ux-ui-implementation-spec.md#8-requirement-status-living-index) (R-01…R-08, R-14, R-15 implemented with commit pointers; R-09…R-13 gated; R-16 unauthorized), spec §7 UX-D1 points at the new decision brief, and the usability queue §1/§5 rows for ug-10 and ug-16 carry the blocker and its known corner. New brief: [20261029-ux-d1-amendment.md](handoff/20261029-ux-d1-amendment.md) — verified facts (`profile(handle)` base-only, `query(sql)` carries no overlay, `overlaySchema`/`overlayRowCount`/`exportView`/`validate` already overlay-aware), Options A/B/C with costs, the proposed R-16 copy and acceptance criteria, the exact doc edits that approval would trigger, and a decision block. **No ruling has been made; ug-10 stays blocked and the Panels lane (ug-16 → ug-20) stays closed until the maintainer ticks it.** Next eligible runtime rows remain ug-14 (Shell) and ug-4 (Grid). No runtime, engine, dependency, telemetry, remote or publication change in this entry; push authority unchanged from the 2026-10-28 record.
- 2026-10-29 (**gb**) — **ug-9 (Panels) CLOSED.** R-15 authored (source/validate primaries “Use the open dataset” / “Use the loaded contract” with no picker, “Inspect this contract in Validation”, and the expanded “Dataset Change Request (DCR)” first mention plus purpose sentence) and implemented at `71fa03a` + Critical fix `385649b`. The open flow now retains the opened `File` in App-held `openSourceRef`; the failed-gate cross-link loads the **run-start contract snapshot** (`PipelineRunContractSnapshot` on the `gated` state, frozen before `runPipeline`) and is suppressed when the snapshot lacks the node. The independent reviewer's REQUEST CHANGES — the cross-link resolving the live binding, so a rebind after a failed run loaded the wrong contract — was closed and pinned at component, App and e2e level; mutants fail (4 unit assertions; e2e loads `gate-pass` instead of `gate-strict`). Zero-picker proof via a `filechooser` spy armed before the primaries. Merged verification at `385649b`: format/lint/typecheck(forced)/build/unit/e2e/coverage/docs/ADR all exit 0 — 195f/3089t, e2e 185p+1s, coverage 88.08/82.24/89.08/89.60, docs 116/0, ADR 46, `@assay/web` real build (`/tmp/assay-merged-ug9/`). Two e2e specs the reviewer saw fail once (`engine-overlay` source-immutability, `grid-editing` open timeout) were attributed to host-load flake after ×2 isolated passes and two full green runs — recorded, not silently dropped. Next: **ug-14 (Shell)** / **ug-4 (Grid)**; the rest of Panels (ug-16/ug-20) stays behind ug-10 (UX-D1 maintainer decision).
- 2026-10-29 (**ga**) — **ug-13 (Shell) CLOSED.** R-14 authored in the implementation spec (exact copy for twelve section purpose subtitles, the Record closed-state hint, and the no-rename decision) and implemented at `36cead3` + test-only amendment `793ba90`: subtitles render with the section COLLAPSED and are exposed through `aria-describedby` so the `Expand/Collapse <Title>` accessible names stay stable; the Record hint is pinned across its full lifecycle (before selection → absent while open → back after close → back after epoch shift). Worker `deepseek-v4.1-flash` → independent `gpt-6-luna` reviewer **approve**, then a fresh-session delta review **approve** of the amendment (mutants killed: hidden subtitle, dropped description, unconditional hint, removed close/epoch clear). Merged verification at `793ba90` in a clean isolated worktree: format/lint/typecheck(forced)/build/unit/e2e/coverage/docs/ADR all exit 0 — 194f/3077t, e2e 183p+1s, coverage 88.07/82.15/89.07/89.55, docs 116/0, ADR 46, `@assay/web` build a real cache-miss so the browser evidence covers the new CSS (`/tmp/assay-merged-ug13/`). No DOM reorder (ADR 0044/q-15), no new state/telemetry, value-free copy. Next candidates ug-14 (Shell) / ug-9 (Panels); ug-10 stays UX-D1 blocked. gd-1 and gd's cli-integration budget from `b6fb78a` held for all runs.
- 2026-10-28 (**fz**) — **ug-8 CLOSED; gate determinism fixed (gd-1).** The "merged verification blocked"
  state was a harness-budget defect, not a UI regression: one compiled-CLI spawn costs ≈300 ms, the grouped
  `diff` usage-error test spawns six times (1.75 s solo) against vitest's 5000 ms default at `maxWorkers=16`,
  and `pnpm exec vitest run --maxWorkers=4` was green at `46abebd` (193 files / 3071 tests) while the default
  failed twice (3070/1). Test-only **gd-1** `b6fb78a` adds a dedicated `cli-integration` vitest project
  (commented 20 s budget; `node` project keeps 5000 ms and excludes the glob) plus the same budget for the
  contracts 2500-case round-trip fuzz (4864–5092 ms in-suite). Worker `deepseek-v4.1-flash` → independent
  `gpt-6-luna` reviewer **approve**: collection counts unchanged (193/3071), disjoint projects, mutation to
  5000 ms reproduced the timeout (5805 ms), a non-CLI probe still failed at 5000 ms. Merged verification at
  `b6fb78a`: format/lint/typecheck(forced)/build/unit/e2e/coverage/docs/ADR all exit 0 — 193f/3071t,
  e2e 181p+1s, coverage 88.03/82.12/89.00/89.51, docs 116/0, ADR 46 (`/tmp/assay-merged-48/`, gd-1 evidence
  `/tmp/assay-gd1-worker/`, `/tmp/assay-gd1-evidence/`). No assertion, byte pin, threshold or engine contract
  changed. Residual (recorded, not hidden): the pinned DuckDB 1.5.5 row-diff agreement internal assertion
  still surfaces occasionally — separate engine-side class, tracked in open-asks §5. Next eligible rows
  ug-13 (Shell) / ug-9 (Panels); ug-10 stays UX-D1 blocked. **Pushed 2026-10-28:** `a3f2733..0bd9866`
  (18 commits) with remote SHA equality 0/0; remote CI is still M6-blocked, so the green baseline above
  remains locally verified only.
- 2026-10-28 (**fy**) — ug-8 approved by independent GLM Flash after Luna xhigh implementation;
  code integrated at `cb64c32`, but **merged verification blocked**, not closed. Independent
  reviewer green: 3071 unit / 181 e2e + 1 skip, coverage88.03/82.12/89.00/89.51; copy/count mutants
  fail as intended. Merged full unit runs hit recurring CLI timeout / pinned DuckDB assertion;
  no tests weakened, no further runtime dispatch. Detailed evidence and next unclaimed candidates
  ug-13/ug-9 in usability queue §5; UX-D1 unchanged.

- 2026-10-28 (**fx**) — ug-3 integrated at `5253c06`: idle-only bundled synthetic nested
  example through the guarded open chain, 12 rows / 10 columns, no picker or fixture fetch.
  Luna xhigh worker → independent GLM Flash approve; merged 3067 unit / 181 e2e + 1 skip,
  coverage87.99/82.09/88.93/89.47. ug-8 claimed in isolated Panels worktree; ug-10 stays UX-D1 blocked.

- 2026-10-27 (**fw**) — ug-7 residual review evidence closed by test-only `8367fbd`
  (Luna xhigh worker → independent GLM Flash approve). All ten panel crashes, independent copy
  pins and two native-keyboard recovery journeys; merged 3064 unit / 180 e2e + 1 skip,
  coverage 87.98/82.09/88.89/89.46. Exact-main-revision verification used a clean isolated
  worktree, preserving another agent's uncommitted work. Foreign server occupied 4173;
  identity-checked full rerun on 4573/4579/4580 passed. Detailed evidence in usability queue §5.

Historical codes through **ev** are in the
[preserved snapshot §9](handoff-snapshot-20261014.md#9-changelog-for-this-document).
New codes continue sequentially; link to queue evidence instead of duplicating it.

- 2026-10-27 (**fv**) — **ug-2 + ug-7 integrated** (`8e5fd62`, `9c29da4`): first-run idle
  contract + standards-valid picker hints; panel-scoped error boundaries with recoverable
  close/reopen and an App-owned session-scoped SQL request ledger. ug-2 approved directly
  (the `behavior-subject.ts` test adapter was proven necessary and behavior-preserving);
  ug-7 review requested a missing new-dataset reset pin → test-only amendment (`c15d618`) →
  approve. Merged gates: 193 unit files / 3056 tests, e2e 180 passed + 1 skipped, coverage
  87.98/82.08/88.89/89.46, docs 116/0, ADR 46; logs `/tmp/assay-ux-merged/`. Model diversity
  unavailable (deepseek-flash only); independent session separation disclosed.
- 2026-10-26 (**fu**) — **ug-1 integrated** (`e92c0dd`): nested Flatten/Explode now opens the
  SQL section through the existing seam, scrolls and focuses the matching populated/empty/error
  outcome; composition rejection opens nothing and manual runs/paging never steal focus.
  Fresh-session review found empty/error focus unpinned, requested a test-only amendment, and
  approved after the named pins failed under mutation. Merged gates: 192 unit files / 3034
  tests, e2e 179 passed + 1 skipped, coverage 87.87/82.03/88.70/89.33, docs 116/0, ADR 46;
  logs `/tmp/assay-ux-ug-1-merged/`. Model diversity unavailable in this runtime
  (deepseek-flash only); independent session separation used and disclosed.
- 2026-10-26 (**ft**) — integrated the reviewed UX/UI documentation pack (`7d8e1ca`) and
  recorded the **uxv-0 clean-main baseline** at that revision: format/lint/typecheck/build exit 0,
  **191 unit files / 3029 tests passed**, **175 e2e passed + 1 skipped**, coverage 87.85/81.98/
  88.63/89.31, docs links 116/0, ADR index 46; logs in `/tmp/assay-ux-uxv-0-orchestrator/`.
  No implementation row was claimed by this record; ug-1 is next eligible.
- 2026-10-26 (**fs**) — authored the
  [UX/UI executable pickup pack](handoff/20261026-ux-ui-pickup-prompts.md): requirement spec,
  four light/dark reference frames, uxv queue and role prompts; ug scope clarifications and
  explicit ug-10 profiling decision block. Docs only; no baseline/runtime/remote-green claim.
  Removed stale §6 instructions to repeat already-closed PT-V/q-5b/q-7 work.
- 2026-10-19 (**fr**) — gb-5 done + G0-readiness batch CLOSED: honest
  repo-root CLI dev error (`60a3fcd`, boundary-pinned); all five rows
  integrated; all three slice-2 recorded gaps closed.
- 2026-10-19 (**fq**) — gb-4 done: external-parquet DOUBLE quirk
  investigated — false-changed NOT reproducible (guarded by 3 new
  browser-engine journeys); adjacent REAL limitation found + pinned
  (near-DBL_MAX stats ranges crash the v1.4.3 reader at staging; typed
  failure + rollback). Role-flip row; reviewer 2 rounds. Browser e2e now
  175+1.
- 2026-10-19 (**fp**) — gb-3 done: DuckDB json extension vendored
  (v1.4.3/wasm_mvp, digest-pinned); desktop JSON/JSONL opens offline —
  slice-2 gap (1) closed; real-host e2e 10/10; digest + deregistration
  drills bite.
- 2026-10-19 (**fo**) — gb-2 done: PT-Q carry-over pack landed
  (`2e990db`); 8 items + q-6a re-recorded open (probe absent); +2 CliIo
  pins; unit now 3023/3023.
- 2026-10-19 (**fn**) — gb-1 done: public telemetry disclosure doc
  (`docs/telemetry-disclosure.md`) with claim→source appendix; every
  load-bearing claim parent-verified against code; README front-door
  linked.
- 2026-10-19 (**fm**) — lane planned: G0-readiness and recorded-gap
  batch queued (gb-1…gb-5) from the PT-0 agent tail + slice-2 recorded
  gaps; handoff table corruption from the fj edit repaired (`8018ba3`,
  `116b8fb` for the pt-q table).
- 2026-10-19 (**fl**) — q-7 slice 2 done: strict indexed/optional TS
  checks on packages/testing; 17 value-preserving fallout fixes across
  testing/contracts/validation/diff (`a52ab8b`); violation + revert drills
  verified by parent; full suite 3021/3021 in one invocation; q-7 CLOSED.
- 2026-10-19 (**fk**) — q-5b done: remaining spec-local e2e helpers
  consolidated to one definition each (`ac992e4`); `beforeOpen` generalized
  into the shared open flow; parent drills all bite; e2e green ×2
  back-to-back + parent re-verify.
- 2026-10-19 (**fj**) — ptv2-8 exit acceptance integrated (parent-
  implemented, reviewer approve after the refusal-evidence fix); SLICE 2
  CLOSED — all eight rows done. En-route fixes: proof polarity bug, loud
  dist/ pack guard; nullability-drift exclusion documented (same class as
  the ptv2-6 columnDeltas gap). Maintenance queue next.
- 2026-10-19 (**fi**) — ptv2-7 Git context + compare command integrated:
  worker A/B, parent e2e (host-side adapter asserts after a resource
  block; reduced command proof), reviewer approve after the
  observation-derived fix; two adapter bugs fixed (nonexistent API field,
  numeric Status enum). ptv2-8 exit acceptance next.
- 2026-10-19 (**fh**) — ptv2-6 staged diff integrated: worker phases A/B,
  parent-implemented phase C after three worker stalls (role-flip),
  independent reviewer approve after fixes (fixture-class agreement legs,
  shape validation); six-leg installed-CLI agreement green on the real
  host; three gaps recorded (JSONL json-extension vendoring,
  external-parquet DOUBLE quirk, repo-root CLI dist error). ptv2-7 next.
- 2026-10-18 (**fg**) — ptv2-5 shared diff report projection integrated
  (new pure `report-projection` module in `@assay/diff`; CLI/web adapters
  consume it, −306 duplication lines, byte contracts pinned unchanged;
  serialized key-order pins added at package level). Full merged gates;
  three parent drills bite. GLM lane now 401 api_key_expired (human
  renewal); ptv2-6 next.
- 2026-10-18 (**ff**) — roster/plan refresh before ptv2-5 dispatch:
  operating-model §7.6 re-pinned to the maintainer's GLM-first worker /
  Luna-reviewer preference with Luna-worker/parent-reviewer fallback
  (Go-lane 429s current); queue §1 and this handoff aligned; dependabot
  remote-hygiene note added. No code change.
- 2026-10-18 (**fe**) — ptv2-4 effective-view validation integrated after
  parent drills (overlay drop, stale flip) and full merged gates; 2988/187,
  validationProof on the real host, 15 pins. GLM lane still 429-blocked;
  Luna fallback. Restored the Push/remote-CI paragraph lost in the fd edit.
  ptv2-5 next; remote CI still blocked on human billing (M6).
- 2026-10-17 (**fd**) — ptv2-3 create-only export integrated after a
  withdrawn STOP (stale-dist timeout, not unreadable scratch), real scratch
  read proof, parent drills (wx/overlay/early-finish) and full merged gates;
  2982/186, 7 real-host scenarios, 15 pins. Pre-existing default-mode CLI/contracts
  contention timeouts documented with an unmodified-main control. ptv2-4 next;
  remote CI still blocked on human billing action (M6).
- 2026-10-15 (**fc**) — ptv2-2 integrated after independent correction loops,
  cast/history mutants and full gates + real-host/offline proofs; 2977/184,
  15 pins, scalar codec limits disclosed. Session overlays do not save sources.
  ptv2-3 next; user authorizes normal push, not publication or a slice exit.
- 2026-10-14 (**fb**) — ptv2-1 pure bridge helpers/test discovery integrated
  after independent mutation + full gates/harnesses; 2960/182, coverage improves,
  merged host-contention retries recorded, no limits loosened. ptv2-2 next;
  no slice-2 exit claim, push or publication.
- 2026-10-14 (**fa**) — PT-V slice-2 queue authored with bounded scopes,
  explicit new-file delivery/key-confirmation/privacy defaults and STOPs;
  execution begins with ptv2-1. No slice-2 exit claim or release authorization.
- 2026-10-14 (**ez**) — q-14 integrated after parent mutation + full gates,
  e2e and VS Code harness verification; maintenance queue closed. Slice-2
  authoring next; registry publication and human G0 work still not authorized.
- 2026-10-14 (**ey**) — rm-3 real-VSCode build/CI integrated after independent
  policy/drill/harness verification; pinned runtime, unchanged vendored assets,
  formatter exclusion. Remote workflow not yet run; maintenance queue holds evidence.
- 2026-10-14 (**ex**) — rm-2 packed runtime closure integrated after independent
  review + mutation + full gates/e2e; local artifact proof does not authorize
  registry publication. Evidence in the maintenance queue.
- 2026-10-14 (**ew**) — current-state truth pass and compact handoff; historical
  evidence preserved, obsolete dispatch prompts labeled, packaging/VS Code CI
  gaps recorded; [repository maintenance queue](handoff/20261014-repository-maintenance.md).

- 2026-11-10 (**hg**) — Web-interface follow-up executed under the maintainer's dated scope decision
  ([approval record](handoff/20261110-web-followup-approval.md)): WF-00 preflight green at `76c1945`; WF-02
  pipeline-label honesty merged `b65e304`; WF-01 exact-precision temporal display merged `b6b773d` (an independent
  review proved an integral `ms*1000` is _not_ evidence of recovered precision, so `TIMESTAMP_NS` stays raw);
  read-only WF-01P matrix delivered; WF-05 successor contract verified after four review rounds; ADR 0047 accepted
  for unbounded retained engine tables; WF-10 closed for the selected subset. Every runtime row carries worker +
  independent `openai-codex/gpt-6-luna` (xhigh) review + merged-gate evidence; the doctrine "a row is not done until
  reviewed and merged-green" held. No push. WF-06, WF-03/04/07/08/09 and WF-O1/O2 remain unauthorised or blocked, and
  no participant/AT evidence exists.

- 2026-11-21 (**hh**) — **Successor batch executed** on `work/20261121-successor-batch` (21 commits
  over `e3fa5fd`; ledger [successor queue](handoff/20261121-successor-queue.md) §8). Rows closed:
  A1/E01 opt-out cancellation (`048b70a`, `42c04ff` — generation-scoped abort, cancellable backoff,
  caller-abort ≠ timeout, disclosure's final sentence replaced at revision 1 because the constant is
  shared with the unchanged CLI copy), A2/E04-WF-O1 filter-draft clarity (`030aa87` — exact-string
  `Not applied` marker that is the revert, no-op Apply, 78 FilterBar + 18 helper tests), A3/C02
  panel-local recovery parity (`7f044d7` + `f4178d6` — option (b) on evidence that the bar's own
  control is bar-scoped; the validation recovery now drops a late write onto a replaced session),
  B1/ENG-2 the typed `repair-preview-count` op (`d457eec`, `4de7233`, `6e7a6d2` — predicate and
  statement engine-owned, byte-identical to the old composition, real-CLI conformance a–i, web
  composition deleted), B2 the engine type-boundary trio (`247ab1c` int32 modifier bound, `f93315f`
  VARBIT/BIT VARYING refused, `617ea11` exact UHUGEINT render with the byte order probed), B4 explicit
  CLI diff side A (`82e9973`) and B5 same-scope JOIN/HAVING/GROUP BY/QUALIFY in the ordinal scan
  (`f020cde`). Design-closed: B3 registry lifecycle (ADR 0047 verdict first; widening `closeTable` to
  replacement-path tables is named as the ADR's supersession trigger) and B7 SQL interrupt (decision
  request; `cancelSent`/`cancelPendingQuery` exist in the pinned duckdb-wasm, mid-execution effect
  unverified). Measured only: B6 diff scale, C2 TEST-PROOF bundle cost (44.7 kB, −4.14 % raw of
  `webview/dataset.js`), C3 second bundle baseline. C1/C4/D1–D10/E1 unchanged. Own gates on the merged
  tree: 295 files / 4582 tests, coverage 90.26/85.07/92.18/91.96, e2e 288 + 1 skip, pinned host PASS,
  pack smoke PASS. No ADR was proposed: B1's op is additive within ADR 0040's query lane and changes
  no accepted shape. No push to a remote CI that can run (Actions is billing-blocked).

- 2026-11-21 (**hi**) — **Follow-up: C1/C4 closed and every decision-first row decided.** The Node 22
  question was answered by narrowing the product range: twelve manifests now declare `node: "^24.0.0"`
  (the development line every gate runs on), the root policy and `.node-version` are unchanged, and the
  node-support contract records why an unexercised `>=22` claim was the wrong shape rather than a
  promise. C1 put `apps/vscode/webview/**` (minus the `test-proof` harness) inside the coverage
  denominator and deliberately set **no** per-webview floor (a floor over boot/entry files at 0 % would
  be satisfied by the controllers while looking like whole-webview coverage); totals moved to
  86.19/81.46/87.79/87.67 against unchanged floors, because the old numbers measured a narrower
  include. The [RD decision sheet](handoff/20261104-rd-open-decisions.md) is fully decided (D-01…D-14;
  D-10/D-13/D-14 closed on verified evidence — the VS Code manifest already contributes only the four
  formats, and WF-02 renamed the two pipeline labels), U-1 keeps the fail-closed gate with no fake
  timeout, P4 stays demand-driven, and D-12 separates "push" (authorised, practised) from "release"
  (still needs the publication policy). Records: [decision round](handoff/20261121-decision-round.md),
  queue §9. No ADR was required: every decision either accepts an existing recommendation, closes on
  evidence, or defers behind a named reopen trigger.
