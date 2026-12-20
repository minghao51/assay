// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Capability tour (ADR 0057) — the pure, static overview of what the web
 * workbench can do and where each capability lives.
 *
 * This module is navigation and information only: it holds copy and section
 * targets, with no engine, session, storage or telemetry import. Opening,
 * reading or navigating from the tour never runs validation/diff/pipeline,
 * loads a file, emits telemetry, persists anything or reads a dataset value.
 *
 * Copy rules: every string lives here as an exported constant, describes only
 * shipped behaviour, and makes no claim that a capability is "validated",
 * "intuitive", "easier", "fastest", "offline", "seamless" or "instant". The
 * source-scan test rejects those words.
 */

import type { WorkbenchSectionId } from '../workbench/tasks'

/** The dialog's accessible name and the header control's visible label. */
export const CAPABILITY_TOUR_TITLE = 'Capability tour'
export const CAPABILITY_TOUR_OPEN_LABEL = 'Capabilities'
export const CAPABILITY_TOUR_CLOSE_LABEL = 'Close'

/** One-line framing under the title. */
export const CAPABILITY_TOUR_INTRO =
  'The workbench groups its tools into four tasks. Each capability below names the section where it lives; opening a section only reveals it, and nothing runs until you choose an action.'

/** Shown in place of section buttons while the workbench is not ready. */
export const CAPABILITY_TOUR_NOT_READY_HINT =
  'Open a data file or a demo scenario to make the section buttons available.'

interface CapabilityTourEntryBase {
  readonly id: string
  readonly title: string
  /** One or two honest sentences on what the capability actually does. */
  readonly summary: string
}

export type CapabilityTourEntry = CapabilityTourEntryBase &
  (
    | { readonly target: WorkbenchSectionId; readonly actionLabel: string }
    | { readonly target?: undefined; readonly actionLabel?: undefined }
  )

/**
 * The capabilities in reading order: explore, query, profile, validate,
 * repair/export, compare, pipeline, then the two cross-cutting boundaries
 * (local-first/privacy and the shared core across surfaces).
 */
export const CAPABILITY_TOUR_ENTRIES: readonly CapabilityTourEntry[] = [
  {
    id: 'explore-inspect',
    title: 'Explore and inspect data',
    summary:
      'Schema lists fields and nested types, with Flatten and Explode actions that compose a SQL query for the SQL editor. The Grid renders visible rows as you scroll, and the Record inspector shows the selected row in full.',
    target: 'schema',
    actionLabel: 'Open Schema section',
  },
  {
    id: 'query-sql',
    title: 'Query with SQL',
    summary:
      'The SQL editor runs DuckDB SQL against the file as opened, showing results one page at a time with previous and next paging.',
    target: 'sql',
    actionLabel: 'Open SQL section',
  },
  {
    id: 'profile-filter',
    title: 'Profile and filter',
    summary:
      'Profile shows per-column statistics for the current edited view, and clicking a top-k value or a NULL count applies a matching grid filter.',
    target: 'profile',
    actionLabel: 'Open Profile section',
  },
  {
    id: 'validate-contract',
    title: 'Check data against a contract',
    summary:
      'Load a native YAML contract to get a per-rule validation report; from a failing rule you can jump to a row or show only failing rows, and the verdict is marked stale when the data changes. The report can be exported as a new file.',
    target: 'validation',
    actionLabel: 'Open Validation section',
  },
  {
    id: 'stage-repairs-export',
    title: 'Stage repairs and export',
    summary:
      'Edits are staged in this session over the unchanged source; History records each step with undo and redo, and column repair previews a fix before you apply it. Export writes the edited dataset as a new copy.',
    target: 'editing',
    actionLabel: 'Open Editing section',
  },
  {
    id: 'compare-versions',
    title: 'Compare two versions',
    summary:
      'Stage a second dataset to see schema drift and column distribution deltas first, then run a keyed row diff using keys you confirm explicitly. The comparison report can be exported as a new file.',
    target: 'compare',
    actionLabel: 'Open Compare section',
  },
  {
    id: 'prepare-pipeline',
    title: 'Prepare a pipeline',
    summary:
      'Load a pipeline YAML to see its nodes; bind each source and contract explicitly, run the chain to inspect gate results, preview a materialized node, and export a Dataset Change Request (DCR) artifact when the run allows it.',
    target: 'pipeline',
    actionLabel: 'Open Pipeline section',
  },
  {
    id: 'local-privacy',
    title: 'Local-first and privacy',
    summary:
      "Dataset contents are processed locally in this browser; edits are staged in this session and export writes a copy. Usage telemetry is allowlisted, contains no dataset contents, and is disclosed with an opt-out in Settings; this browser app may download DuckDB's Parquet or JSON reader from extensions.duckdb.org on first use, so opening those formats without a network connection is not guaranteed.",
  },
  {
    id: 'shared-core',
    title: 'Shared core across surfaces',
    summary:
      'The CLI (assay validate, assay diff, assay profile) and the desktop VS Code extension share the core packages for contracts, validation and diff. A browser editing session is not visible to the CLI until you export a copy.',
  },
]
