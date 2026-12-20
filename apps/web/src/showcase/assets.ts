// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Built-in demo scenario assets (ADR 0056).
 *
 * Only small, already-committed synthetic fixtures are bundled here via Vite
 * `?raw` imports. The large R-19 orders artifacts (the 586 KB Parquet fact
 * table and its 54 KB JSONL sibling) are deliberately NOT imported: every
 * scenario input is a few KB at most, and the Parquet/JSONL inputs would also
 * depend on the CDN-autoloaded DuckDB reader extension (D-05). The CSV inputs
 * ride the statically linked CSV reader, so the demo path has no network
 * dependency on the extension host.
 *
 * `File` construction uses the same in-memory `new File([text], name)` pattern
 * as the existing bundled example open: it bypasses only the picker and rejoins
 * the ordinary guarded open/review paths. Filenames reach the engine for format
 * detection only and are never rendered (ADR 0025).
 */
import nestedJsonlText from '../../../../fixtures/jsonl/nested.jsonl?raw'
import r19J2DatasetText from '../../../../fixtures/parquet/r19-j2-dataset.csv?raw'
import r19J2ContractText from '../../../../fixtures/parquet/r19-j2-contract.yaml?raw'
import customersText from '../../../../fixtures/csv/customers.csv?raw'
import customersV2Text from '../../../../fixtures/csv/customers-v2.csv?raw'
import semicolonText from '../../../../fixtures/csv/semicolon.csv?raw'
import cliRunPipelineText from '../../../../fixtures/pipeline/cli_run.yaml?raw'
import type { ScenarioId } from './scenarios'

/** The dataset file name each scenario opens (format detection only). */
export const SCENARIO_FILE_NAMES: Readonly<Record<ScenarioId, string>> = {
  'explore-nested': 'nested.jsonl',
  'validate-repair': 'r19-j2-dataset.csv',
  'compare-versions': 'customers.csv',
  'csv-review': 'semicolon.csv',
  'pipeline-demo': 'customers.csv',
}

const SCENARIO_DATASET_TEXTS: Readonly<Record<ScenarioId, string>> = {
  'explore-nested': nestedJsonlText,
  'validate-repair': r19J2DatasetText,
  'compare-versions': customersText,
  'csv-review': semicolonText,
  'pipeline-demo': customersText,
}

/** Build the in-memory dataset `File` for one scenario (no picker involved). */
export function scenarioDatasetFile(id: ScenarioId): File {
  return new File([SCENARIO_DATASET_TEXTS[id]], SCENARIO_FILE_NAMES[id])
}

/** The follow-up contract for the `validate-repair` scenario. */
export function demoContractFile(): File {
  return new File([r19J2ContractText], 'r19-j2-contract.yaml')
}

/** The follow-up B-side comparison file for the `compare-versions` scenario. */
export function demoComparisonFile(): File {
  return new File([customersV2Text], 'customers-v2.csv')
}

/**
 * The follow-up pipeline for `pipeline-demo`: `fixtures/pipeline/cli_run.yaml`
 * is the small CLI-friendly runnable pipeline over `fixtures/csv/customers.csv`
 * (source → rename → filter → sql) that validates, compiles its data subgraph
 * and binds to the open customers.csv via the existing "Use the open dataset"
 * per-node binding. It has no gate nodes, so loading it requires no contract.
 */
export function demoPipelineFile(): File {
  return new File([cliRunPipelineText], 'cli_run.yaml')
}
