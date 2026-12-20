# ADR 0056: Built-in Demo Scenarios for the Web Workbench

## Status

Accepted

## Date

2026-12-20

## Deciders

- Maintainer (built-in demo scenarios request)

## Context

Assay's web capabilities were observable only by opening external files. The
[UX/UI engine showcase plan](../product/08-ux-ui-engine-showcase-plan.md) asks
that strengths be made observable through a real workflow and warns against
turning the workbench into a marketing landing page. The R-19 synthetic fixtures
already exist (`r19-j2-dataset.csv` + `r19-j2-contract.yaml`, the
`r19-j3-a.csv`/`r19-j3-b.csv` pair, `customers.csv`/`customers-v2.csv`,
`semicolon.csv`, `nested.jsonl`), but no built-in demo shipped from them. The
R-21 usability study and the WA-06 onboarding proposal both assume a user can
reach a contract or comparison without authoring files by hand, while the
accepted boundary is that a user must deliberately choose each action: no
automatic validation, diff, dataset replacement or export.

The static demo hosting (ADR 0055) also makes bundle cost visible: the R-11
bundle ceilings are enforced as a ratchet (doc 10 §12), so any bundled demo
material has to stay small and be measured honestly in the same commit.

## Decision

We ship a small curated set of **built-in demo scenarios** in the web workbench,
built from existing committed small synthetic fixtures imported with Vite
`?raw`. The idle screen lists them as labelled synthetic demos; choosing one
reuses an existing guarded path to open (or, for CSV review, preview) that
fixture. While the matching scenario context is active, the Validation, Compare
and Pipeline zero states offer one explicit follow-up button that feeds the
bundled contract, comparison B side or pipeline YAML through the existing
file-handling path. Every scenario **opens or prepares only**: no contract,
comparison, pipeline, validation, diff, binding, adoption or export happens
without its own user click. No engine, wire, projection, edit or export
semantics change; no new dependency is added; the large R-19 Parquet/JSONL
artifacts are not bundled; and no offline capability is claimed.

## Consequences

### Positive

- The repo's existing synthetic fixtures make the core workflows one click
  away on the idle screen and in the matching panel zero states, without a
  marketing page or fabricated sample gallery.
- The no-auto-run rule is preserved concretely: scenario activation starts no
  validation, diff, pipeline load/bind/run, adoption or export; each panel's
  existing run control remains the separate explicit gesture (WA-06).
- Assets are a few KB of synthetic text, so the web bundle grows only slightly;
  the R-11 ceilings are re-based at the measured values with a doc 10 §12 data
  point rather than silently loosened.
- Panel follow-ups reuse the existing handlers and session reset lifecycle, so a
  non-scenario open/replacement clears the scenario context and no demo button
  can appear for an unrelated dataset.

### Negative / risks

- The static-entry and lazy-chunk web budgets grow by the bundled fixture texts
  and the new UI/component code; that growth is recorded and budgeted, not
  hidden.
- Bundling only the small CSV/YAML/JSONL inputs means the demo does not show the
  large Parquet study dataset; Parquet/JSONL inputs still depend on the
  CDN-autoloaded DuckDB reader extension (D-05), so the demo makes no offline
  claim.
- Demo copy must stay honest: it is scanned for prohibited claim words, and the
  synthetic-fixture label must remain visible wherever scenarios are offered.

### Neutral

- The existing `Try with example data` button, its copy, testids and behavior
  are unchanged; `explore-nested` builds its left-aligned synthetic JSONL file
  the same way.
- Validation's starter-contract download, all file pickers and their copy are
  unchanged; the demo follow-up sits beside them only in the matching scenario's
  empty zero state.
- `fixtures/` is untouched and the large R-19 orders artifacts stay unimported.

## Alternatives considered

- **An external sample gallery hosted only (download links / repository URLs).**
  Rejected because it leaves the capabilities hidden behind an external
  file-authoring step and risks network dependence, while the small synthetic
  fixtures already exist in-repo and can be bundled cheaply.
- **An auto-running tour.** Rejected because automatic validation, diff, binding
  or dataset replacement conflicts with the WA-06 rule that the user must
  deliberately choose each action, and it would blur the read/prepare versus
  run boundary the workbench honesty pins protect.
- **Bundling the large R-19 Parquet fact table and JSONL sibling.** Rejected for
  weight (~586 KB Parquet / ~54 KB JSONL) and because the Parquet/JSONL reader
  extensions are CDN-autoloaded (D-05), which would add a network dependency to
  the first-click demo path; the CSV/YAML pair demonstrates the same contract
  and comparison capabilities without it.
- **A marketing landing page / sample gallery.** Rejected by the showcase plan:
  make capabilities observable through the real workflow, not a wall of claims.
