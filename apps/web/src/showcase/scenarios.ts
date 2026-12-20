// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Built-in demo scenarios (ADR 0056) — the pure registry and copy.
 *
 * The idle screen offers a small curated set of scenarios built from existing
 * committed synthetic fixtures (see `./assets.ts` for the Vite `?raw` imports).
 * A scenario only OPENS or PREPARES: clicking one never loads a contract, stages
 * a comparison, binds a pipeline source, runs validation/diff/pipeline, adopts
 * a CSV review or exports anything. The matching panel zero state offers one
 * explicit follow-up button, and every existing run/book control still needs
 * its own click (WA-06 "user must deliberately choose each action").
 *
 * Copy rules: every new string lives in this module's constants; none claims
 * "validated", "intuitive", "easier", "offline", "instant" or "fastest", and
 * none claims that data leaves the machine. The listed data is labelled
 * synthetic/bundled, never real. A source-scan test rejects those claim words.
 */

export const SCENARIO_IDS = [
  'explore-nested',
  'validate-repair',
  'compare-versions',
  'csv-review',
  'pipeline-demo',
] as const

export type ScenarioId = (typeof SCENARIO_IDS)[number]

export interface ScenarioDefinition {
  readonly id: ScenarioId
  readonly title: string
  readonly description: string
}

/** Label above the idle demo-scenarios list (names the data as synthetic). */
export const SHOWCASE_SECTION_LABEL = 'Demo scenarios — bundled synthetic data' as const

/** Accessible name for the idle scenarios list. */
export const SHOWCASE_SECTION_ARIA_LABEL = 'Demo scenarios' as const

export const SHOWCASE_SCENARIOS: readonly ScenarioDefinition[] = [
  {
    id: 'explore-nested',
    title: 'Explore nested data',
    description: 'Open a small synthetic JSONL file and inspect its nested fields.',
  },
  {
    id: 'validate-repair',
    title: 'Check data against a contract',
    description: 'Open a synthetic CSV, then optionally load a bundled contract in Validation.',
  },
  {
    id: 'compare-versions',
    title: 'Compare two versions',
    description: 'Open a synthetic CSV, then optionally stage a second version in Compare.',
  },
  {
    id: 'csv-review',
    title: 'Review CSV read options',
    description:
      'Open the CSV review on a synthetic semicolon-delimited file before choosing to open it.',
  },
  {
    id: 'pipeline-demo',
    title: 'Try a sample pipeline',
    description: 'Open a synthetic CSV, then optionally load a bundled pipeline YAML in Pipeline.',
  },
]

/** Validation zero-state follow-up: load the scenario's bundled contract. */
export const DEMO_CONTRACT_ACTION = 'Load demo contract' as const
export const DEMO_CONTRACT_HELPER =
  'Loads the bundled synthetic contract into Validation. Nothing runs until you choose Validate.' as const

/** Compare zero-state follow-up: stage the scenario's bundled B side. */
export const DEMO_COMPARISON_ACTION = 'Stage demo comparison' as const
export const DEMO_COMPARISON_HELPER =
  'Stages the bundled synthetic second version in Compare. Nothing runs until you choose Run row diff.' as const

/** Pipeline zero-state follow-up: load the scenario's bundled pipeline YAML. */
export const DEMO_PIPELINE_ACTION = 'Load demo pipeline' as const
export const DEMO_PIPELINE_HELPER =
  'Loads the bundled synthetic pipeline YAML in Pipeline. Nothing is bound or run until you choose it.' as const
