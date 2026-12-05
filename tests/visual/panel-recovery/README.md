# Isolated panel-recovery proof (WA-02a)

One clean-checkout entrypoint builds the prerequisites, the isolated real-App
artifact and runs only the two keyboard recovery scenarios:

```bash
# From the repository root; Node 24 + pnpm install + Chromium are prerequisites.
node tests/visual/run-panel-recovery.mjs
```

The launcher runs `pnpm build` (the engine/data-sources preview servers use
their normal `dist`), then builds the aliased Vite web app into a unique
temporary directory and runs
`playwright test -c tests/visual/playwright.panel-recovery.config.ts --retries=0`.
It verifies that the configured isolated output contains `index.html` before
Playwright starts, refuses `apps/web/dist` as that output, and never deletes
caller-owned paths. On success its auto-owned scratch directory is removed;
on failure it is retained and printed with the Playwright output path.

Defaults and overrides:

| Variable                           | Default                     | Meaning                                                  |
| ---------------------------------- | --------------------------- | -------------------------------------------------------- |
| `ASSAY_E2E_PORT_WEB`               | `4473`                      | isolated web preview port                                |
| `ASSAY_E2E_PORT_ENGINE`            | `4479`                      | engine preview port                                      |
| `ASSAY_E2E_PORT_DS`                | `4480`                      | data-sources preview port                                |
| `ASSAY_PANEL_RECOVERY_OUT_DIR`     | unique temp dir             | caller-owned isolated build output; never deleted        |
| `ASSAY_PANEL_RECOVERY_RESULTS_DIR` | sibling of the build output | Playwright output directory                              |
| `ASSAY_PANEL_RECOVERY_KEEP=1`      | unset                       | retain the launcher-owned scratch directory after a pass |
| `DUCKDB`                           | unset                       | passed through when a pinned native binary is needed     |

Example with all paths and ports owned by the caller:

```bash
scratch=$(mktemp -d)
ASSAY_PANEL_RECOVERY_OUT_DIR="$scratch/dist" \
ASSAY_PANEL_RECOVERY_RESULTS_DIR="$scratch/results" \
ASSAY_E2E_PORT_WEB=4573 ASSAY_E2E_PORT_ENGINE=4579 ASSAY_E2E_PORT_DS=4580 \
DUCKDB=/tmp/duckdb \
node tests/visual/run-panel-recovery.mjs
```

The config in `tests/visual/vite.panel-recovery.config.ts` now requires
`ASSAY_PANEL_RECOVERY_OUT_DIR`; an unset/blank value fails immediately instead
of silently reusing a historical worker directory. The regular web app's
`apps/web/dist` is not the recovery artifact. This runner is deliberately
outside the stock `tests/e2e` discovery and does not touch the configured
telemetry/Help Playwright lane.
