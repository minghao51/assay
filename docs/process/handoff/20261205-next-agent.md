# Next agent — open findings, remaining queue, and the traps that cost time

**Base:** `main` at `2c596a0` (public repo `minghao51/assay`), clean and pushed. **Read first:**
[handoff §0](../handoff.md) → [2026-11-27 collector handoff](20261127-collector-live-and-remaining.md) §0
→ this file. Everything below was measured in this batch unless it says otherwise.

## 0. Do not re-derive these

**Update (2026-12-20):** the web app is now hosted as a static demo on GitHub Pages at
<https://minghao51.github.io/assay/> (ADR 0055,
[web demo showcase](../../product/17-web-demo-showcase.md)); the collector remains on Netlify.
The row below records the earlier measurement, not the current hosting state.

**Update (2026-12-20) — built-in demo scenarios:** the web idle screen now ships five
bundled synthetic demo scenarios with explicit no-auto-run follow-ups in Validation, Compare and
Pipeline (ADR 0056, [web demo showcase](../../product/17-web-demo-showcase.md#built-in-demo-scenarios)).
No engine/wire/edit/export semantics changed and the large R-19 orders artifacts stay unbundled;
the R-11 web ceilings are re-based from a clean build (doc 10 §12 sixth data point:
`static-entry` 1,054,949 B, `lazy-chunk` 83,805 B; the other three unchanged).

**Update (2026-12-20) — capability tour:** a Capabilities header control beside Help opens a
static, navigation-only capability overview in a native dialog (ADR 0057,
[web demo showcase](../../product/17-web-demo-showcase.md#capability-tour)). It shares the existing
modal ownership, renders section buttons only in the ready phase, and never runs, loads, persists
or emits anything; Help copy and the twelve-section task structure are unchanged. The R-11 web
ceilings are re-based from a clean build (doc 10 §12 seventh data point: `static-entry` 1,061,276 B;
`lazy-chunk` 83,805 B unchanged; the other three unchanged).

Each was measured or decided here; re-deriving them wastes a day and has already produced two wrong
conclusions in earlier threads.

| Fact                                                                                                                                                                                                                                                                                                                                                                          | Where the evidence is                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **The web app is not hosted anywhere.** The Netlify site serves the collector function plus a placeholder `netlify/publish/index.html`. "Deployed app" comparisons are local builds only.                                                                                                                                                                                     | `20261127-collector-live-and-remaining.md` §2.3                                               |
| **The collector site has ONE writer** (the deploy workflow). Netlify's Git integration is disconnected by decision — do not reconnect it. `verify-production` probes the canonical URL on every push to `main` and reads `vars.ASSAY_COLLECTOR_URL`.                                                                                                                          | ADR 0054, workflow header                                                                     |
| **`--probe` never dialled its argument** until this batch (it addressed `collector.example.invalid`), and the deploy step's URL reader assumed compact JSON. Both fixed and pinned. If a probe "fails" 8/8 with `fetch failed`, suspect the tool, not the endpoint.                                                                                                           | `scripts/build-collector.mjs`, `scripts/netlify-deploy-url.mjs`                               |
| **The panel action geometry** at 1024×700: `validation-run` was at 812–836; the 736px above it decomposes as pane head 32 + task strip 164 + nav links 65 + panel heading/intro ~400. Compacting the nav is **not** the lever — the panel's own prose is. The fix is the pinned action row + a viewport-bounded pane, not a nav redesign.                                     | `apps/web/src/index.css` (`.workbench-tools`, the pinned-row block), `shell-geometry.test.ts` |
| **R-11 budgets are ENFORCED as a ratchet.** `pnpm budgets:check` runs in CI right after `pnpm build`; all five ceilings sit at the measured value. Do not raise one to get green — that needs a fresh three-round derivation (doc 10 §12). Current ceilings after the R-7 and R-5 re-bases: `static-entry` 1,048,919 B, `lazy-chunk` 82,325 B, and the other three unchanged. | doc 10 §12 (fourth data point), `scripts/measure-bundle.mjs`                                  |
| **R-5's contract is APPROVED** with three readings recorded (contract §9): §3–§6 as drafted; §4.5 `Date` quarantine kept byte-identical; §7.4 thresholds set during dispatch. Do not re-litigate them.                                                                                                                                                                        | `20261123-wfo2-type-propagation-contract.md`                                                  |
| **R-14's four selections are decided** (all three waits; one fixed 15s constant; no new copy — reuse recovery surfaces; retry then reload). Recorded, **not implemented**.                                                                                                                                                                                                    | `20261122-h2-technical-carry-briefs.md` §R-14                                                 |
| **R-7's reading is CONFIRMED**: overlay-aware Profile defaults to **the current (edited) view**, labelled explicitly. ADR amendment first (package-boundary crossing), then the slice.                                                                                                                                                                                        | this file §6 prompt A                                                                         |
| **R-5's union gap is DECIDED and SHIPPED**: the labelled synthetic slice landed at `7745243` (synthetic member decode + scalar rendering + §7.5 rewrite) and `1302240` (§12 budget re-base). Engine-produced union coverage is still NOT claimed; contract §7.5 stays open about exactly that.                                                                                | contract §7.5, this file §6 prompt B                                                          |

## 1. Closed in this batch

| Item                                      | Commit               | Note                                                                                                                                           |
| ----------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Focus treatment (finding 3)               | `45c4db2`            | Container-scoped ring; **47 of 68** button/summary classes had no rule. Falsified by mutation.                                                 |
| Footer separator contrast (finding 2)     | `45c4db2`            | 4.29:1 → 7.14:1                                                                                                                                |
| Primary action below the fold (finding 1) | `8019f69`            | Pinned action rows + viewport-bounded pane; `validation-run` inside 700px at 1024/1440/1920.                                                   |
| Review response for the shell change      | `c381ee9`            | `scroll-padding-bottom` so a focused control is never hidden behind the pinned row; 3 viewports; pane floor.                                   |
| R-11 budgets adopted, then re-based       | `073dc4f`, `2c596a0` | Five ceilings; three were over on adoption, so they became a **ratchet** (two identical runs, attributed movement) and are now enforced in CI. |
| R-5 + WF-O2 contract approval             | `e690f03`            | Contract DRAFT → APPROVED with the three readings.                                                                                             |
| R-14 four selections                      | `e690f03`            | Recorded in the R-14 brief.                                                                                                                    |
| R-5 temporal parity (runtime)             | `1dbf99f`            | Declared types into nested previews, Record tree, typed SQL results; fixture `nested-temporal.parquet`.                                        |
| R-5 review fixes                          | `69b5f31`            | No invented MAP key type; zoned non-µs raw; decimal bounds; executable CLI cross-check; union claim retracted.                                 |

## 2. Open work, in the order I would take it

One **web writer at a time**: 2.1 and 2.2 are both `apps/web`, so they cannot run concurrently with each
other or with 2.4. 2.3 (`scripts/` + `fixtures/`) and 2.5 (document) can run beside a web writer.

### 2.1 R-7 — overlay-aware Profile (prompt A below) — CLOSED 2026-12-05

Shipped at `1f3cfc6` (ADR 0012 amendment first), `9634388` (slice) and `ef5f6cb` (§12 budget re-base + changeset), after an independent reviewer's request-changes round and final approval. The R-11 ceilings were re-based from a fresh three-round derivation, not raised to get green; the named ~5,835 B `overlay-query.ts` eager-placement artifact remains a follow-up. Retroactive scope authorization covered one `App.tsx` prop pass, the regenerated dependency manifest and retargeted e2e pins. Approved with the confirmed reading. **First** an ADR amendment (the slice crosses the
profile↔editing package boundary, and the repo's own stop rule requires the amendment before code),
**then** the slice: statistics for the current (edited) view, defaulting to it, labelled explicitly so
the panel cannot silently start describing something other than the file as opened.

Watch the existing honesty pins (`App.profile-honesty.test.tsx`, `App.profile-filter.test.tsx`): they
encode "file as opened". Retarget them deliberately with the label change; do not delete them.

### 2.2 R-5 union — labelled synthetic path (prompt B below) — CLOSED 2026-12-05

Shipped at `7745243` (synthetic Arrow union member decode, scalar rendering with raw fallbacks, and
§7.5 rewritten to separate covered from not-covered) and `1302240` (fresh §12 derivation and
`lazy-chunk` re-base by +195 B), independently approved. No document claims engine union parity:
contract §7.5 remains open on engine-produced payloads, fixtures/e2e and the grid/preview/tree paths.
The decision was to spend a slice on a synthetic-but-**labelled** path, not to chase engine-produced
coverage.

### 2.3 R-19 demo dataset — "go" given, not started

Ruling already taken: **generate it, do not source it** (successor queue §15.4). `scripts/` + `fixtures/`
lane. `fixtures/parquet/` changed in this batch (R-5 added `nested-temporal.parquet` and a `generate.sh`
section), so re-read `manifest.json` checksums first.

### 2.4 R-14 — decisions taken, implementation outstanding

Implement per the recorded selections. The waits are in `apps/web/src/edit/session.ts` (two
`effects.refresh()` calls) and `apps/web/src/sessions/useEditingSession.ts`
(`MAX_CAST_CHECK_ATTEMPTS` sequential `overlayCastCheck` awaits). R-9's cancel op exists, so a timer can
act instead of lie. No new copy: reuse the existing recovery surfaces.

### 2.5 R-4 / WF-08 — commissioned, brief not written

A **document-only** study (three viewports + 900px fallback + 200% zoom, both schemes, fixed synthetic
cases). It ships nothing. It is also the only route to settling the _other_ half of finding 1: the action
is reachable now, but ~400px of panel prose above a button at 320px width is a layout question, not a bug
to paper over.

### 2.6 Human items (no analysis needed)

- **R-17 trademark/domain** — most time-sensitive thing in the queue now that the repo is public.
- **R-16** npm `@assay` org + 2FA, then R-15 publication.
- **R-21** usability study — the only path to a user-facing claim; agreed to run _after_ the next UI wave.

## 3. Traps that cost time in this batch

**Environment**

- `export DUCKDB=/tmp/duckdb PATH=/tmp:$PATH` and **verify `/tmp/duckdb --version`**. Without it 76
  real-CLI agreement tests silently **skip** and `pnpm test` still reports success. Read the skipped count.
- `rm -rf apps/web/dist` before any e2e run. A stale dist produces false reds.
- Two suites are contention-flaky and pass solo: `packages/engine-duckdb/src/row-diff-agreement.test.ts`
  and `apps/web/src/sql/SqlPanel.telemetry.test.tsx`. Re-run solo; never raise a ceiling.
- **Editing `package.json` shifts dependency-manifest use-site lines.** `scripts/dependency-report.test.mjs`
  then fails three cases. Fix: `node scripts/dependency-report.mjs --write` **then**
  `pnpm exec prettier --write docs/engineering/dependency-use-manifest.json` (without prettier the diff is
  ~2,000 lines of array reflow).

**Process / code conventions**

- **One web writer at a time.** Parallel agents editing `apps/web` produce merge-shaped review failures.
- **The reviewer is not optional, and it earns its keep.** It found two real defects in the shell change
  and two criticals in R-5 — including a test that was _pinning the bug_ (`MAP(VARCHAR, TIMESTAMP)` was
  only producible by the fabricated key label). When a fix makes an existing test fail, check whether the
  test asserted the defect before "fixing" the code.
- **The CSS source pins split selector lists on commas.** `:is(button, summary)` is mis-parsed as bare
  element selectors and fails `design-tokens.test.ts`. Write plain selectors.
- **A bare `button:focus-visible` selector is forbidden** (uxv-2 scope, pinned). Scope by container.
- **Mutation drill is expected:** revert your key change, watch the new test fail, restore, report the
  observed failure text. A test that has never failed is not evidence.
- **Do not commit a red gate.** The budget ratchet exists and is green; keep it that way by measuring,
  not by editing limits.

## 4. Verification recipe

```bash
export DUCKDB=/tmp/duckdb PATH=/tmp:$PATH && /tmp/duckdb --version
pnpm typecheck && pnpm lint && pnpm test          # expect 300 files / 4775 tests, 0 skipped
pnpm budgets:check                                # needs an existing dist/ (run pnpm build first)
rm -rf apps/web/dist && pnpm build
pnpm exec playwright test tests/e2e/<target>.spec.ts
pnpm docs:links && pnpm current-state:check && pnpm adr:index:check && pnpm assurance-map:check
```

## 5. Questions for the maintainer

None outstanding — the three from the previous round were answered and are recorded in §0. New questions
go here, with the decision they block.

## 6. Paste-ready worker prompts

Both are **web slices** and must not run concurrently. Dispatch 2.1 first, then 2.2.

### Prompt A — R-7 overlay-aware Profile

```text
You are implementing R-7 (overlay-aware Profile) in /home/howt/work/dataworkbench — the Assay data
workbench (TypeScript strict, React, DuckDB-WASM, pnpm monorepo). You are the ONLY web writer: no other
agent edits apps/web while you work.

Read first, in full:
- docs/process/handoff/20261205-next-agent.md §0 and §2.1 (the confirmed reading and the traps)
- docs/adr/template.md and the most recent ADR (docs/adr/0054-*.md) for house style
- apps/web/src/profile/ProfilePanel.tsx, apps/web/src/profile/profile-query.ts
- apps/web/src/edit/session.ts and apps/web/src/sessions/useEditingSession.ts (the overlay/edits source)
- apps/web/src/App.profile-honesty.test.tsx, App.profile-filter.test.tsx (the pins you will retarget)

The decision (already taken — do not reopen it): the Profile panel describes the CURRENT (EDITED) view by
default, and labels that explicitly. "File as opened" statistics stay reachable, but the default and the
label must agree — the panel must never silently describe something other than what it says.

Order of work:
1. ADR amendment FIRST. The slice crosses the profile<->editing package boundary, and this repo's stop
   rule requires the amendment before code. Amend the existing ADR that governs the profile/editing
   boundary (find it; do not create a new ADR if one already owns this boundary), recording the decision,
   the reason (users profile what they have, not what they opened) and the boundary being crossed.
   Run `pnpm adr:index` afterwards.
2. The slice: compute statistics for the current (edited) view, default to it, label it explicitly using
   the vocabulary the context bar already uses (`Current dataset view`). Keep the file-as-opened view
   available and clearly distinguished.
3. Retarget the honesty pins DELIBERATELY — every changed assertion gets a named replacement; no silent
   deletions. If a pin becomes impossible, say so and why rather than deleting it.

Constraints:
- No change to engine/wire/`projectBatchToRows`, no new dependency, no raw-value or export fidelity change.
- The overlay path must not run a second engine request where one already exists; reuse the existing
  session/overlay surface and report the request count you measured.
- Fail soft: if the overlay is unavailable, say so in the panel and fall back to the file-as-opened
  statistics rather than showing nothing.

Verify and report: `pnpm typecheck`, `pnpm lint`, `pnpm exec prettier --check <files>`, full `pnpm test`
with `DUCKDB=/tmp/duckdb PATH=/tmp:$PATH` (verify /tmp/duckdb exists first; read the SKIPPED count), and
the targeted e2e after `rm -rf apps/web/dist && pnpm build`. Include a mutation check: revert one key
change, confirm the new test fails, restore it, and report the observed failure text.

Commit on main in Conventional Commits style (one or a few focused commits). Do NOT push. Do not touch
ADRs other than the amendment above, or any file outside apps/web/src/profile, the overlay surface, its
tests, and the ADR. If you believe the slice requires widening, STOP and report instead of widening.
Report under 500 words: what changed per file, the ADR amended, the request-count measurement, the
mutation result, gate outcomes with skipped counts, and anything you could not do with evidence why.
```

### Prompt B — R-5 union, labelled synthetic path

```text
You are implementing the R-5 union residual in /home/howt/work/dataworkbench — the Assay data workbench
(TypeScript strict, React, DuckDB-WASM). You are the ONLY web writer while you work.

Read first, in full:
- docs/process/handoff/20261123-wfo2-type-propagation-contract.md — especially §3.1 union member
  ownership, §7.2 (the fixture matrix), §7.5 (the open residual you are working inside) and §9.
- docs/process/handoff/20261205-next-agent.md §0 and §2.2
- apps/web/src/sql/paged-query.ts (`duckDbLabelForArrowType`, the union rule) and its test file
- apps/web/src/grid/format.ts and grid/temporal-display.ts (the scalar display rules you must reuse)
- fixtures/parquet/generate.sh (why a union column cannot be a Parquet fixture)

The decision (already taken — do not reopen it): spend this slice on a LABELLED SYNTHETIC path. A Parquet
fixture cannot carry a union (Parquet has no union type; CLI 1.5.5 flattens it to
STRUCT(utinyint, date, timestamp)). Do NOT try to fake engine coverage, and do NOT delete §7.5.

Deliver:
1. A test (or tests) that exercise union member-type ownership through a SYNTHETIC Arrow union shape —
   values decoded per member type, not just the label parsed. The test title and its comment must say
   "synthetic" plainly.
2. If a union value renders, it must render by the scalar rules: a temporal member gets the same display
   text as a scalar cell; `TIMESTAMP_NS` stays raw; an unmapped member falls back to raw. A wrong member
   type must never produce a plausible-but-wrong value — fall back to raw instead.
3. Update contract §7.5 to state exactly what IS covered (synthetic shape + rendering rules) and what is
   NOT (engine-produced union payloads), so no reader can mistake one for the other.

Constraints: no engine/wire/projection change, no new dependency, no invented type label anywhere (a
missing type means raw), and the nested-preview / record-tree invariants are untouched.

Verify and report: typecheck, lint, prettier check, full `pnpm test` with DUCKDB set (read skipped
counts), and a mutation check (break the member-type decode, watch the new test fail, restore, report the
message). Commit on main, Conventional Commits, do NOT push. Report under 400 words.
```
