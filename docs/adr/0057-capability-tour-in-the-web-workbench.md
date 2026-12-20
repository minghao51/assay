# ADR 0057: Capability Tour in the Web Workbench

## Status

Accepted

## Date

2026-12-20

## Deciders

- Maintainer (capability tour request)

## Context

The web workbench's capabilities live across four tasks and twelve sections
(`workbench/tasks.ts`): nested schema inspection and generated SQL, paged SQL,
profiling and filtering, contract validation, staged repair and export,
comparison, and pipelines. Most of them are only observable after the user
opens an external file or a built-in demo scenario, and the existing Help
surface (`help/WorkbenchHelp.tsx`) is deliberately a minimal guide whose copy
is approved byte-exact. The UX/UI engine showcase plan
([`08-ux-ui-engine-showcase-plan.md`](../product/08-ux-ui-engine-showcase-plan.md))
asks that capabilities be made observable through a useful interface and warns
against turning the workbench into a marketing landing page. The 2026-12-05
web audit (WA-06) adds that the user must deliberately choose each action: no
automatic validation, diff, dataset replacement or export.

The built-in demo scenarios (ADR 0056) and static GitHub Pages hosting
(ADR 0055) make the app reachable without a local setup, which makes a
presenter-friendly overview of what the workbench can do and where each
capability lives useful — provided it stays static, honest and navigation-only.

## Decision

The web workbench adds a **capability tour**: a static, presenter-friendly
overview of the product's capabilities and the section where each lives,
rendered in a native `<dialog>` (the same modal pattern as Help) and opened
from one header control button beside Help in every phase. It joins the
existing `OwnedModal` arbitration instead of adding a second modal mechanism:
at most one owned surface is open at a time, and the opener is disabled while
another owned surface or a replacement intent owns the shell.

The tour is navigation and information only. Opening, reading or navigating
from it never runs validation, diff or a pipeline, loads a file, calls the
engine, emits telemetry, persists anything, alters the session/overlay, or
reads/displays a dataset value, filename or row count. Target buttons render
only when the workbench is ready; in idle/opening/error the tour shows the
capability list and a short hint instead of dead controls. A target click
closes the dialog and reveals the mapped section through the existing
task-aware `revealSectionFromNav` path (activate task, expand and scroll),
without running anything or moving focus into a panel control. The tour copy
is exported from one pure content module, states only shipped behaviour, and
makes no marketing or validation claim.

## Consequences

### Positive

- The workbench's capabilities and their locations are discoverable before
  opening a file, without fattening the approved Help guide or adding a
  thirteenth section.
- The tour is a pure navigation surface: it reuses the existing native-dialog
  idiom, the existing modal ownership and the existing task/section reveal
  path, so it adds no engine, session, storage, telemetry or auto-run path.
- The content lives in one exported constant module pinned by tests (registry
  validity, forbidden-claim scan, usage by the dialog and App), so copy drift
  or dead content fails fast.

### Negative / risks

- The static copy can drift from shipped behaviour; tests pin the registry,
  section targets and claim wording, but semantic accuracy is maintained by
  review.
- The dialog and content module grow the web bundle slightly; the R-11
  ceilings are re-based at the measured values in the same commit with a
  doc 10 §12 data point, not silently loosened.
- The tour's entry set is a curated summary; adding a capability does not
  automatically add it to the tour.

### Neutral

- Help (`WorkbenchHelp.tsx`, its copy and tests) and the task/section
  structure and headings (ADR 0044) are unchanged; no new section is added.
- The tour is mounted only while open, so the closed state costs no DOM,
  heading or tab stop.
- `fixtures/` and the engine/wire/projection/edit/export/telemetry runtimes
  are untouched; no dependency is added.

## Alternatives considered

- **Fatten the Help guide with capability descriptions.** Rejected: the Help
  copy is approved byte-exact and deliberately minimal; growing it would
  break the copy contract and turn a guide into an overview.
- **Add a thirteenth "Overview" section to the workbench.** Rejected: ADR 0044
  and the shell structure pins fix the twelve sections and four tasks; a new
  section would alter the heading map and layout.
- **A marketing landing page or sample gallery.** Rejected by the showcase
  plan: capabilities should be observable through the real workflow, not a
  wall of claims, and this tour makes no validation, ease or offline claim.
- **An auto-running guided tour.** Rejected: WA-06 requires the user to
  deliberately choose each action; opening a section must not run validation,
  diff, a pipeline, a picker or an export.
