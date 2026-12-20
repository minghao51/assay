// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEMO_COMPARISON_ACTION,
  DEMO_COMPARISON_HELPER,
  DEMO_CONTRACT_ACTION,
  DEMO_CONTRACT_HELPER,
  DEMO_PIPELINE_ACTION,
  DEMO_PIPELINE_HELPER,
  SCENARIO_IDS,
  SHOWCASE_SCENARIOS,
  SHOWCASE_SECTION_ARIA_LABEL,
  SHOWCASE_SECTION_LABEL,
  type ScenarioId,
} from './scenarios'
import {
  SCENARIO_FILE_NAMES,
  demoComparisonFile,
  demoContractFile,
  demoPipelineFile,
  scenarioDatasetFile,
} from './assets'

/**
 * ADR 0056 — pure registry, copy and bundled-asset pins for the built-in demo
 * scenarios. These are the cheap, fast pins that fail when a scenario loses its
 * asset, a claim word creeps into the demo copy, or a large fixture is bundled
 * by accident.
 */

/** The exact tiny fixture each scenario dataset is built from. */
const DATASET_FIXTURES: Readonly<Record<ScenarioId, string>> = {
  'explore-nested': 'fixtures/jsonl/nested.jsonl',
  'validate-repair': 'fixtures/parquet/r19-j2-dataset.csv',
  'compare-versions': 'fixtures/csv/customers.csv',
  'csv-review': 'fixtures/csv/semicolon.csv',
  'pipeline-demo': 'fixtures/csv/customers.csv',
}

/** Claim wording forbidden in demo copy (WA-06 honesty boundaries, ADR 0056). */
const FORBIDDEN_CLAIMS = [
  'validated',
  'intuitive',
  'easier',
  'offline',
  'instant',
  'fastest',
  'faster',
  'automatically',
  'leaves your machine',
  'never leaves',
  'nothing leaves',
] as const

function sourceWithoutComments(relativePath: string): string {
  const source = readFileSync(resolve(process.cwd(), relativePath), 'utf8')
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

describe('showcase scenario registry', () => {
  it('has unique ids and expects all five scenarios in order', () => {
    const ids = SHOWCASE_SCENARIOS.map((scenario) => scenario.id)
    expect(new Set(ids).size).toBe(SCENARIO_IDS.length)
    expect(ids).toEqual([...SCENARIO_IDS])
  })

  it('labels every scenario as synthetic and gives each a title and description', () => {
    expect(SHOWCASE_SECTION_LABEL.toLowerCase()).toContain('synthetic')
    expect(SHOWCASE_SECTION_ARIA_LABEL).toBe('Demo scenarios')
    for (const scenario of SHOWCASE_SCENARIOS) {
      expect(scenario.title.trim().length).toBeGreaterThan(0)
      expect(scenario.description.trim().length).toBeGreaterThan(0)
      expect(scenario.description.toLowerCase()).toContain('synthetic')
    }
  })

  it('keeps every demo copy constant free of forbidden claim words', () => {
    const copy = [
      SHOWCASE_SECTION_LABEL,
      SHOWCASE_SECTION_ARIA_LABEL,
      ...SHOWCASE_SCENARIOS.flatMap((scenario) => [scenario.title, scenario.description]),
      DEMO_CONTRACT_ACTION,
      DEMO_CONTRACT_HELPER,
      DEMO_COMPARISON_ACTION,
      DEMO_COMPARISON_HELPER,
      DEMO_PIPELINE_ACTION,
      DEMO_PIPELINE_HELPER,
    ]
    for (const text of copy) {
      const lower = text.toLowerCase()
      for (const claim of FORBIDDEN_CLAIMS) {
        expect(lower, `"${text}" must not contain "${claim}"`).not.toContain(claim)
      }
    }
  })

  it('source-scans the showcase copy module for forbidden claim words', () => {
    const code = sourceWithoutComments('apps/web/src/showcase/scenarios.ts')
    const lower = code.toLowerCase()
    for (const claim of FORBIDDEN_CLAIMS) {
      expect(lower, `showcase code must not contain "${claim}"`).not.toContain(claim)
    }
  })
})

describe('showcase bundled assets', () => {
  it('builds every scenario dataset from the expected tiny committed fixture', async () => {
    let total = 0
    for (const id of SCENARIO_IDS) {
      const file = scenarioDatasetFile(id)
      expect(file.name).toBe(SCENARIO_FILE_NAMES[id])
      const text = await file.text()
      const fixture = readFileSync(resolve(process.cwd(), DATASET_FIXTURES[id]), 'utf8')
      expect(text).toBe(fixture)
      expect(text.length).toBeGreaterThan(0)
      expect(text.length, `${id} asset stays small`).toBeLessThan(8 * 1024)
      total += text.length
    }
    expect(total, 'all scenario dataset assets together stay small').toBeLessThan(12 * 1024)
  })

  it('pins the three follow-up assets and their sizes', async () => {
    const assets = [
      ['demoContractFile', demoContractFile(), 'r19-j2-contract.yaml'],
      ['demoComparisonFile', demoComparisonFile(), 'customers-v2.csv'],
      ['demoPipelineFile', demoPipelineFile(), 'cli_run.yaml'],
    ] as const
    for (const [label, file, name] of assets) {
      expect(file.name, label).toBe(name)
      const text = await file.text()
      expect(text.length, `${label} stays small`).toBeGreaterThan(0)
      expect(text.length, `${label} stays small`).toBeLessThan(4 * 1024)
    }
  })

  it('does not import the large R-19 orders artifacts or any Parquet fixture', () => {
    const code = sourceWithoutComments('apps/web/src/showcase/assets.ts')
    expect(code).not.toContain('r19-orders')
    expect(code).not.toContain('.parquet?raw')
    const rawImports = [...code.matchAll(/^import\s+\w+\s+from\s+'([^']+\?raw)'$/gm)].map(
      (match) => match[1],
    )
    expect(rawImports).toHaveLength(7)
  })
})
