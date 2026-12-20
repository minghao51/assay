# ADR 0055: Static Web Demo on GitHub Pages

## Status

Accepted

## Date

2026-12-20

## Deciders

- Maintainer (GitHub Pages demo hosting)

## Context

Assay's web app has never been hosted. Every demonstration so far has been a local build: the
rehearsal pack ([`10-ux-ui-demo-rehearsal.md`](../product/10-ux-ui-demo-rehearsal.md)) serves
`apps/web/dist` with `vite preview`, and the 2026-12-05 handoff still records "The web app is not
hosted anywhere" as a measured fact. The Netlify site is single-purpose collector infrastructure
(ADR 0053, ADR 0054): it receives telemetry `POST`s and serves neither the app nor a static site.

A shareable demo is still useful for review and hand-off. Three constraints shape the hosting
choice:

- **The collector stays where it is.** ADR 0053 chose Netlify Functions because a static host
  cannot receive a `POST`, and ADR 0054 made the deploy workflow the only writer to that site.
  Hosting the static app must not touch the collector's host, writer or contract.
- **Remote GitHub Actions is billing-blocked** (handoff R-20), so an Actions-based Pages deploy
  cannot run today. It would also be a second writer to the published branch — the dual-writer
  failure ADR 0054 removed from the collector site.
- **The demo build must stay honest.** The stock source build is endpoint-free: with
  `ASSAY_TELEMETRY_ENDPOINT` and `ASSAY_TELEMETRY_TOKEN` unset, telemetry is inert while the normal
  disclosure and opt-out remain in their default state. The DuckDB-WASM extension for Parquet/JSON
  is still CDN-autoloaded from `extensions.duckdb.org` (D-05), so a static host does not make the
  app offline-capable.

## Decision

GitHub Pages serves the **static web app only**, as a project page at
`https://minghao51.github.io/assay/` (Vite base path `/assay/`), from the root of a generated
`gh-pages` branch with `.nojekyll` present. A single local script,
[`scripts/publish-pages.mjs`](../../scripts/publish-pages.mjs), is the only writer to that branch:
it builds the stock endpoint-free web app with `ASSAY_WEB_BASE=/assay/`, clears
`ASSAY_TELEMETRY_ENDPOINT` / `ASSAY_TELEMETRY_TOKEN` in the child build environment (rather than
setting `ASSAY_NO_TELEMETRY`), replaces the whole `gh-pages` tree with the new build, and pushes
it. No Pages Actions workflow is added. The collector remains on Netlify (ADRs 0053/0054
unchanged).

## Consequences

### Positive

- The web app has a stable public URL to share without a server runtime, application middleware,
  headers or redirects: GitHub Pages serves the static files and `.nojekyll` keeps Jekyll from
  filtering Vite's assets.
- A single local writer preserves the ADR 0054 property: no workflow or Git integration can race
  the publisher, and publishing works even though remote Actions is billing-blocked.
- The publish script replaces the branch's whole tree, so stale hashed chunks from an earlier build
  cannot linger and be served by accident.
- The demo is the stock endpoint-free build: no collector endpoint is baked in, telemetry stays
  inert, the normal disclosure/opt-out remains the default, and dataset contents still never leave
  the user's browser.
- `ASSAY_WEB_BASE` defaults to `/`, so local dev, preview, e2e and existing tests keep the
  root-based build unchanged.

### Negative / risks

- **No server runtime on Pages.** Anything requiring a `POST`, server headers or redirects cannot
  live there; the collector stays on Netlify and Pages is not a substitute for it.
- **No offline claim.** DuckDB-WASM's extension autoload (D-05) still fetches Parquet/JSON reader
  extensions from `extensions.duckdb.org` on first use, so those formats need network access on
  the hosted demo.
- **Manual publish, external configuration.** The demo can lag `main` until someone runs
  `pnpm demo:publish` from a clean worktree, and GitHub Pages serving `gh-pages` is a repository
  setting outside this codebase; a misconfigured Pages source fails silently until checked.
- `gh-pages` is generated output whose tree is replaced wholesale on every publish; it is not a
  source branch and must never be merged into `main`.

### Neutral

- The collector's host, workflow, probes and single-writer rule are unchanged (ADR 0053/0054).
- Root commands `pnpm demo:build` (build only, Pages base) and `pnpm demo:publish` are documented
  in [`17-web-demo-showcase.md`](../product/17-web-demo-showcase.md).
- Earlier documents that say the app is "not hosted anywhere" remain accurate as of their
  measurement dates; the dated current-state notes point to this decision.

## Alternatives considered

- **A static site on Netlify.** Rejected: the existing Netlify site is deliberately single-purpose
  collector infrastructure (ADR 0054), and a second site would add another external surface and
  account configuration for what GitHub Pages already hosts.
- **A GitHub Actions artifact/Pages deployment.** Rejected: remote Actions is billing-blocked
  (R-20) so it cannot run today, and a workflow would be a second writer to the published branch,
  re-introducing the dual-writer risk ADR 0054 eliminated.
- **Local-only builds (`vite preview`).** Rejected as the only path: it remains the rehearsal
  method in doc 10, but provides no shareable URL for review or hand-off.
- **Publishing into a folder on `main`.** Rejected: it would commit build output into the source
  branch and mix generated assets with tracked source.
