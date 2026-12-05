# Next agent — open findings, remaining queue, and the traps that cost time

**Base:** `main` at `69b5f31` (public repo `minghao51/assay`), clean and pushed. **Read first:**
[handoff §0](../handoff.md) → [2026-11-27 collector handoff](20261127-collector-live-and-remaining.md) §0
→ this file. Everything below was measured in this batch unless it says otherwise.

## 0. Do not re-derive these

Each was measured or decided here; re-deriving them wastes a day and has already produced two wrong
conclusions in earlier threads.

| Fact                                                                                                                                                                                                                                                                                                                                      | Where the evidence is                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **The web app is not hosted anywhere.** The Netlify site serves the collector function plus a placeholder `netlify/publish/index.html`. "Deployed app" comparisons are local builds only.                                                                                                                                                 | `20261127-collector-live-and-remaining.md` §2.3                                               |
| **The collector site has ONE writer** (the deploy workflow). Netlify's Git integration is disconnected by decision — do not reconnect it. `verify-production` probes the canonical URL on every push to `main` and reads `vars.ASSAY_COLLECTOR_URL`.                                                                                      | ADR 0054, workflow header                                                                     |
| **`--probe` never dialled its argument** until this batch (it addressed `collector.example.invalid`), and the deploy step's URL reader assumed compact JSON. Both fixed and pinned. If a probe "fails" 8/8 with `fetch failed`, suspect the tool, not the endpoint.                                                                       | `scripts/build-collector.mjs`, `scripts/netlify-deploy-url.mjs`                               |
| **The panel action geometry** at 1024×700: `validation-run` was at 812–836; the 736px above it decomposes as pane head 32 + task strip 164 + nav links 65 + panel heading/intro ~400. Compacting the nav is **not** the lever — the panel's own prose is. The fix is the pinned action row + a viewport-bounded pane, not a nav redesign. | `apps/web/src/index.css` (`.workbench-tools`, the pinned-row block), `shell-geometry.test.ts` |
| **R-11 budgets are adopted but NOT enforced.** `pnpm measure:bundle --check` exists and is opt-in; **three of five ceilings are currently exceeded** (§2.4). Do not wire it into `pnpm test`/CI until they are re-derived.                                                                                                                | doc 10 §12, `scripts/measure-bundle.mjs`                                                      |
| **R-5's contract is APPROVED** with three readings recorded (contract §9): §3–§6 as drafted; §4.5 `Date` quarantine kept byte-identical; §7.4 thresholds set during dispatch. Do not re-litigate them.                                                                                                                                    | `20261123-wfo2-type-propagation-contract.md`                                                  |
| **R-14's four selections are decided** (all three waits; one fixed 15s constant; no new copy — reuse recovery surfaces; retry then reload). Recorded, **not implemented**.                                                                                                                                                                | `20261122-h2-technical-carry-briefs.md` §R-14                                                 |

## 1. Closed in this batch

| Item                                      | Commit    | Note                                                                                                           |
| ----------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------- |
| Focus treatment (finding 3)               | `45c4db2` | Container-scoped ring; **47 of 68** button/summary classes had no rule. Falsified by mutation.                 |
| Footer separator contrast (finding 2)     | `45c4db2` | 4.29:1 → 7.14:1                                                                                                |
| Primary action below the fold (finding 1) | `8019f69` | Pinned action rows + viewport-bounded pane; `validation-run` inside 700px at 1024/1440/1920.                   |
| Review response for the shell change      | `c381ee9` | `scroll-padding-bottom` so a focused control is never hidden behind the pinned row; 3 viewports; pane floor.   |
| R-11 budgets adopted                      | `073dc4f` | Five ceilings from the third baseline; opt-in `--check`; breach table in doc 10 §12.                           |
| R-5 + WF-O2 contract approval             | `e690f03` | Contract DRAFT → APPROVED with the three readings.                                                             |
| R-14 four selections                      | `e690f03` | Recorded in the R-14 brief.                                                                                    |
| R-5 temporal parity (runtime)             | `1dbf99f` | Declared types into nested previews, Record tree, typed SQL results; fixture `nested-temporal.parquet`.        |
| R-5 review fixes                          | `69b5f31` | No invented MAP key type; zoned non-µs raw; decimal bounds; executable CLI cross-check; union claim retracted. |

## 2. Open work, in the order I would take it

### 2.1 R-5 residual — no engine-produced union coverage (contract §7.5)

Union child-type ownership is **specified and shape-tested, not proven**. The §7.2 union column cannot
be a Parquet fixture (Parquet has no union type; CLI 1.5.5 flattens to `STRUCT(utinyint, date,
timestamp)`), and the synthetic Arrow test only pins the crosswalk's shape.

**Next step:** one SQL-path test that runs a union-producing statement through the browser engine
(`SELECT union_value(a := DATE '2024-01-01') AS u`) and asserts what renders. If DuckDB-WASM's Arrow
export does not carry a `Union<…>` there, the honest outcome is to say so and leave §7.5 open — not to
soften the claim.

**Done when:** a committed test renders a union the engine produced, or §7.5 records why it cannot.

### 2.2 R-5 residual — computed-expression metadata is not isolated

`tests/e2e/sql-editor.spec.ts` asserts a hand-written expected date for `d + 1 AS next_day` against a
real query. That is decent evidence but does not isolate _metadata_ as the cause.

**Next step:** a contrast assertion in the same spec — the same value must render raw when the declared
type is absent (the untyped path), so "display text ⇒ metadata arrived" is proven rather than assumed.

### 2.3 R-19 demo dataset — "go" given, not started

Ruling already taken: **generate it, do not source it** (successor queue §15.4). `scripts/` + `fixtures/`
lane, so it never competes with a web writer. Note `fixtures/parquet/` just changed (R-5 added
`nested-temporal.parquet` and a `generate.sh` section), so re-read `manifest.json` checksums first.

### 2.4 R-11 — re-baseline, then wire `--check`

Three of five ceilings are exceeded on the current tree:

| bucket           | limit     | current   | Δ           |
| ---------------- | --------- | --------- | ----------- |
| `static-entry`   | 1,034,900 | 1,042,860 | **+7,960**  |
| `lazy-chunk`     | 75,400    | 76,187    | **+787**    |
| `webview-script` | 3,235,200 | 3,309,697 | **+74,497** |
| `host-bundle`    | 60,100    | 58,448    | ok          |
| CLI `files` raw  | 510,200   | 509,757   | ok          |

`lazy-chunk` went over during this very batch, which is the argument for the method: run doc 10 §12's
three-round stable measurement over the current tree, re-derive the exceeded ceilings from that range's
high-water mark, **then** add `--check` to the gate. Raising a limit to get green is explicitly forbidden
there.

### 2.5 R-14 — decisions taken, implementation outstanding

Implement per the recorded selections. The waits are in `apps/web/src/edit/session.ts` (two
`effects.refresh()` calls) and `apps/web/src/sessions/useEditingSession.ts`
(`MAX_CAST_CHECK_ATTEMPTS` sequential `overlayCastCheck` awaits). R-9's cancel op exists, so a timer can
act instead of lie. No new copy: reuse the existing recovery surfaces.

### 2.6 R-7 — approved, one reading to confirm, ADR first

The maintainer approved the package-boundary crossing. My reading of "the results default" is: the
Profile panel defaults to **the current (edited) view**, labelled explicitly (the `Current dataset view`
string the context bar already uses) so it does not silently start describing something else. **Confirm
before implementing.** The repo's own stop rule says a package-boundary crossing needs an ADR amendment
first.

### 2.7 R-4 / WF-08 — commissioned, brief not written

A **document-only** study (three viewports + 900px fallback + 200% zoom, both schemes, fixed synthetic
cases). It ships nothing. It is also the only route to settling the _other_ half of finding 1: the action
is reachable now, but ~400px of panel prose above a button at 320px width is a layout question, not a bug
to paper over.

### 2.8 Human items (no analysis needed)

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
- The build cache is keyed by source hashes; a CSS-only change does invalidate `apps/web/dist`, but
  verify with a grep for your new rule rather than trusting "FULL TURBO".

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
- **Do not commit a red gate.** `--check` exists and is opt-in precisely because three budgets are over.

## 4. Verification recipe

```bash
export DUCKDB=/tmp/duckdb PATH=/tmp:$PATH && /tmp/duckdb --version
pnpm typecheck && pnpm lint && pnpm test          # expect 300 files / 4775 tests, 0 skipped
rm -rf apps/web/dist && pnpm build
pnpm exec playwright test tests/e2e/<target>.spec.ts
pnpm docs:links && pnpm current-state:check && pnpm adr:index:check && pnpm assurance-map:check
```

## 5. Questions for the maintainer

1. **R-7**: confirm the "results default = current edited view, explicitly labelled" reading.
2. **R-11**: after the re-baseline, wire `--check` into `pnpm test`, or keep it a separate manual gate?
3. **R-5 union**: if the engine cannot produce an Arrow union for a SQL result, accept §7.5 as permanent
   residual, or spend the slice on a synthetic-but-labelled path?
