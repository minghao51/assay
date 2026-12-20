# Web Demo Showcase (GitHub Pages)

**Status:** current static demo hosting record (2026-12-20, ADR 0055; built-in demo scenarios
2026-12-20, ADR 0056; capability tour 2026-12-20, ADR 0057). This document describes what is hosted
and how it is published; the local rehearsal pack and its observed counts live in
[`10-ux-ui-demo-rehearsal.md`](10-ux-ui-demo-rehearsal.md).

## What is hosted

- **URL:** <https://minghao51.github.io/assay/> (GitHub Pages project page, so the base path is
  `/assay/`).
- **Content:** the built **static web app only** (`apps/web/dist` plus `.nojekyll`), served from
  the root of the generated `gh-pages` branch.
- **Decision record:** [ADR 0055](../adr/0055-static-web-demo-on-github-pages.md).

## How to build and publish

The publisher is [`scripts/publish-pages.mjs`](../../scripts/publish-pages.mjs), the single writer
to `gh-pages` (there is no Pages Actions workflow; remote GitHub Actions is billing-blocked). The
root scripts are:

```bash
pnpm demo:build     # build apps/web/dist with ASSAY_WEB_BASE=/assay/ only (no git/push)
pnpm demo:publish   # build, replace the gh-pages tree, commit, and push origin gh-pages
```

By default `pnpm demo:publish` refuses to run from a worktree with tracked or untracked changes
unless `--allow-dirty` is passed. Useful flags:

```bash
node scripts/publish-pages.mjs --dry-run      # build and stage/commit locally, print what would push, no push
node scripts/publish-pages.mjs --build-only   # same as pnpm demo:build
node scripts/publish-pages.mjs --allow-dirty  # override the clean-worktree guard
```

What a publish does:

1. Runs `pnpm --filter @assay/web build` with `ASSAY_WEB_BASE=/assay/` and with
   `ASSAY_TELEMETRY_ENDPOINT`, `ASSAY_TELEMETRY_TOKEN` and `ASSAY_NO_TELEMETRY` removed from the
   child environment.
2. Stages the build output in a temporary index/work-tree (never touching tracked files), adds
   `.nojekyll`, and creates a commit replacing the **whole** `gh-pages` tree so stale hashed chunks
   cannot linger.
3. Parents the new commit on the current remote `gh-pages` tip when the branch exists (or creates a
   root commit on first publish), then pushes `gh-pages` to `origin`. It never pushes `main`.

The GitHub Pages source setting (serve from the `gh-pages` branch root) is repository
configuration outside this checkout.

## Built-in demo scenarios

The idle screen of the web workbench offers five **built-in demo scenarios**
(ADR 0056). They are built only from existing committed small synthetic fixtures
imported with Vite `?raw`; `fixtures/` is not modified and the large R-19
`orders` Parquet/JSONL artifacts are deliberately not bundled.

| Scenario                                          | Opens / prepares                                                                                                          | What it demonstrates                                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Explore nested data (`explore-nested`)            | `fixtures/jsonl/nested.jsonl`                                                                                             | Nested schema inspection, generated SQL and an observable result on the existing synthetic example.     |
| Check data against a contract (`validate-repair`) | `fixtures/parquet/r19-j2-dataset.csv`, with a Validation zero-state follow-up for `fixtures/parquet/r19-j2-contract.yaml` | Contract import and validation with exactly one failing scalar rule (`amount >= 0` on row 2).           |
| Compare two versions (`compare-versions`)         | `fixtures/csv/customers.csv`, with a Compare zero-state follow-up for `fixtures/csv/customers-v2.csv`                     | Staging a second version and the schema/deltas/keyed row-diff flow.                                     |
| Review CSV read options (`csv-review`)            | `fixtures/csv/semicolon.csv`                                                                                              | The existing non-adopting CSV review (dialect sniff, bounded sample, explicit Open this file adoption). |
| Try a sample pipeline (`pipeline-demo`)           | `fixtures/csv/customers.csv`, with a Pipeline zero-state follow-up for `fixtures/pipeline/cli_run.yaml`                   | Loading a pipeline YAML, then the existing per-node binding and run controls.                           |

**No-auto-run rule.** A scenario only opens or prepares: clicking one loads no
contract, stages no comparison B side, binds no pipeline source, runs no
validation/diff/pipeline, adopts no CSV review and exports nothing. The matching
panel's zero state offers one explicit follow-up button, and Validate / Run row
diff / Run pipeline each still require their own click. Opening any other
dataset, replacing the session or hitting a session reset clears the scenario
context so demo follow-ups never appear for an unrelated dataset.

**Synthetic fixtures only.** Every scenario dataset and follow-up asset is a
small committed synthetic fixture labelled as demo/synthetic in the UI. Demo
copy avoids claim wording (validated, intuitive, easier, offline, instant,
fastest) and makes no claim that data leaves the machine; the bundled dataset
texts total a few KB and the CSV inputs use the statically linked CSV reader.
Exact bundle movement and the R-11 ratchet re-base are recorded in
[doc 10 §12](../engineering/10-dependency-and-bundle-measurements.md#12-budgets-deliberately-not-set).

## Capability tour

A **Capability tour** control sits beside Help in the header in every phase
(ADR 0057). It opens a native `<dialog>` with a static overview of the
workbench's capabilities and the section where each lives: explore and inspect
data (Schema, Grid, Record inspector), query with SQL, profile and filter,
validate against a contract, stage repairs and export, compare two versions,
prepare a pipeline, local-first and privacy, and the shared core across the
CLI and desktop VS Code extension.

**Navigation only.** Opening, reading or navigating from the tour never runs
validation, diff or a pipeline, loads a file, calls the engine, emits
telemetry, persists anything, alters the session/overlay, or reads or displays
a dataset value, filename or row count. Section buttons appear only when the
workbench is ready; in idle, opening and error the tour shows the capability
list and a short hint instead of dead controls. Clicking a section button
closes the tour and reveals the mapped section through the existing
task-aware reveal path (activate task, expand and scroll) without running
anything.

**Honesty boundaries.** The copy describes shipped behaviour only and is
scanned for forbidden claim words (validated, intuitive, easier, fastest,
offline, seamless, instant and similar). It makes no offline promise: the
local-first entry states that the browser app may download DuckDB's Parquet or
JSON reader from `extensions.duckdb.org` on first use, mirroring Help. The
tour adds no new section, does not change the approved Help copy, and is not a
marketing landing page. Its bundle movement and the R-11 ratchet re-base are
recorded in
[doc 10 §12](../engineering/10-dependency-and-bundle-measurements.md#12-budgets-deliberately-not-set).

## Honest scope notes

- **Static app only; the collector is not hosted here.** Pages has no server runtime. The telemetry
  collector remains on Netlify (ADR 0053/0054) and receives nothing from this demo.
- **Stock endpoint-free build.** Clearing the endpoint/token in the child build environment leaves
  telemetry inert; `ASSAY_NO_TELEMETRY` is not set, so the normal disclosure and opt-out stay in
  their default state. No collector URL is baked into the demo bundle.
- **Not an offline build.** DuckDB-WASM's reader extension for Parquet/JSON is still autoloaded
  from `extensions.duckdb.org` on first open (D-05), so those formats need network access on the
  hosted demo.
- **Dataset contents never leave the browser.** Opening a file uses the browser's local file access
  and processing stays local in the demo; no dataset is uploaded to GitHub Pages.
- **Not a product or marketing claim.** This page records demo hosting only; the demo is not a
  benchmark, a user study or a claim about ease of use. For the observed workflows, counts and
  explicit non-claims, see [the demo rehearsal document](10-ux-ui-demo-rehearsal.md).
- **Default build unchanged.** `ASSAY_WEB_BASE` defaults to `/`, so local dev, preview, e2e and
  tests keep the root-based URLs.
