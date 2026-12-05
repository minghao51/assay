# ADR 0012: Use an Edit Overlay with Transaction-Like Semantics

## Status

Accepted

## Context

Parquet and similar analytical formats are not designed for arbitrary in-place row updates. Direct mutation complicates undo, diff, validation, and reproducibility.

## Decision

Represent edits as an overlay over an immutable base: cell updates, inserts, deletes, renames, casts, and schema changes. Users work against a logical view; commit creates a new file/version or explicit transaction on a mutable governed source.

## Consequences

This provides staged changes, preview, undo/redo, validation-before-commit, and clean diffs. Stable row identity is required; temporary positional row numbers are not durable identity.

## Amendment (2026-12-05) — profile statistics follow the current dataset view

**Ruling.** The Profile panel's default subject is the **current (edited) dataset view** — the view
the grid, filters and validation already run on — and the panel names that view in words that match
the numbers it shows. Statistics for the file as opened stay reachable and are labelled as such. No
surface may describe one view while displaying another view's numbers. Reason: users profile what
they have, not what they opened.

**The boundary this crosses, recorded before the code (the repo's stop rule).** The profile panel now
reads the editing session's active overlay snapshot (`apps/web/src/sessions/useEditingSession.ts`,
`overlayRef`) and the engine's _exported_ effective-relation composer — the `profile` module taking a
dependency on the `edit`/`sessions` overlay surface that ADR 0012 owns. Until now the overlay was a
_write_-side concept for the grid and validation; this amendment makes it a _read_-side subject for
statistics too. Nothing in `packages/**` changes: no protocol, worker, client or `DataEngine` target
change, no new dependency.

**Mechanism (recorded because it is the decision a reviewer must be able to falsify).** `engine/profile`
stays byte-identical and base-only. When the run's subject is the current view _and_ staged operations
are active, the web composes the aggregate over the composed effective relation from the engine's own
pieces — `composeSourceSql` (effective relation), `composeProfileBaseSql` / `composeProfileTopKSql`
(the shipped slot layout and top-k tie-break), `classifyProfileColumnType`, `viewNameForTableId` — and
executes it through the **existing** `engine/query` op on the query lane (ADR 0040). This is the same
web-side-composition posture the SQL pager already records ("the engine's `query()` op sends SQL
verbatim… this task must not change the engine", `apps/web/src/sql/paged-query.ts`), and it keeps the
scan budget identical to the engine's own profile (`1 + #categorical` scans, `profile-query.ts`). With
no staged operations the current view _is_ the file, so the base op runs — no overlay traffic through
the composer for a base case. The overlay-track `engine/overlay-profile` protocol proposal
([2026-11-23 contract](../process/handoff/20261123-overlay-profile-consistency-contract.md) §4) is
**not** adopted or pre-empted here; it remains unimplemented, and this amendment adds no op to the wire.

**Supersession.** R-16's base-only reading is replaced as the standing contract: the sentence
"Statistics describe the file as opened — staged changes are not included." no longer renders as the
universal hint, and the note "N staged changes are not reflected here — the grid uses the edited view"
is gone. The properties R-16 protected survive as named pins: exactly one labeling contract on screen
at a time; the label follows the _run's_ stamp, never live history; the staged count is an active-entry
count (never a net-difference claim); no freshness/staleness claim and no re-run affordance; the panel
never auto-recomputes when an edit is staged. A current-view run that cannot use the overlay says so
and falls back to file-as-opened statistics instead of showing nothing; a refusal (the shipped
live-insert budget) shows no numbers and never substitutes base numbers silently.
