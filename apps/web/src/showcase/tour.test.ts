// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WORKBENCH_SECTION_IDS } from '../workbench/tasks'
import {
  CAPABILITY_TOUR_CLOSE_LABEL,
  CAPABILITY_TOUR_ENTRIES,
  CAPABILITY_TOUR_INTRO,
  CAPABILITY_TOUR_NOT_READY_HINT,
  CAPABILITY_TOUR_OPEN_LABEL,
  CAPABILITY_TOUR_TITLE,
} from './tour'

/**
 * ADR 0057 — pure content pins for the capability tour. The copy lives in one
 * module so these fast checks catch the regressions that matter: a duplicate or
 * dangling section target, a claim word entering the overview, or the constant
 * module becoming dead copy that the dialog no longer renders.
 */

/** Claim wording forbidden in the tour copy (WA-06 / ADR 0056 boundaries). */
const FORBIDDEN_CLAIMS = [
  'validated',
  'intuitive',
  'easier',
  'fastest',
  'faster',
  'offline',
  'seamless',
  'instant',
  'automatically',
  'leaves your machine',
  'never leaves',
  'nothing leaves',
  'user-tested',
  'usability',
] as const

const EXPECTED_IDS = [
  'explore-inspect',
  'query-sql',
  'profile-filter',
  'validate-contract',
  'stage-repairs-export',
  'compare-versions',
  'prepare-pipeline',
  'local-privacy',
  'shared-core',
] as const

/** The module's code with comments removed, so prose cannot satisfy a pin. */
function tourSourceWithoutComments(): string {
  const source = readFileSync(
    resolve(process.cwd(), 'apps', 'web', 'src', 'showcase', 'tour.ts'),
    'utf8',
  )
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

function sourceWithoutComments(relativePath: string): string {
  const source = readFileSync(resolve(process.cwd(), relativePath), 'utf8')
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

describe('ADR 0057 capability tour content', () => {
  it('lists the nine capabilities once each, in the documented order', () => {
    const ids = CAPABILITY_TOUR_ENTRIES.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(EXPECTED_IDS.length)
    expect(ids).toEqual([...EXPECTED_IDS])
  })

  it('gives every entry a non-empty title and summary', () => {
    for (const entry of CAPABILITY_TOUR_ENTRIES) {
      expect(entry.title.trim().length, entry.id).toBeGreaterThan(0)
      expect(entry.summary.trim().length, entry.id).toBeGreaterThan(0)
    }
  })

  it('maps every targeted capability to a valid WorkbenchSectionId with an action label', () => {
    const validSections: readonly string[] = WORKBENCH_SECTION_IDS
    const targets: string[] = []
    for (const entry of CAPABILITY_TOUR_ENTRIES) {
      if (entry.target === undefined) {
        expect(
          entry.actionLabel,
          `${entry.id} has an action label without a target`,
        ).toBeUndefined()
        continue
      }
      expect(validSections, `${entry.id} target must be a real section id`).toContain(entry.target)
      expect(entry.actionLabel?.trim().length ?? 0, entry.id).toBeGreaterThan(0)
      targets.push(entry.target)
    }
    // The seven navigable capabilities cover the real tool sections the tour
    // promises to jump to, and the two boundary entries carry no target.
    expect(targets).toEqual([
      'schema',
      'sql',
      'profile',
      'validation',
      'editing',
      'compare',
      'pipeline',
    ])
    expect(
      CAPABILITY_TOUR_ENTRIES.filter((entry) => entry.target === undefined).map((e) => e.id),
    ).toEqual(['local-privacy', 'shared-core'])
  })

  it('keeps the intro, labels and every entry free of forbidden claim wording', () => {
    const copy = [
      CAPABILITY_TOUR_TITLE,
      CAPABILITY_TOUR_OPEN_LABEL,
      CAPABILITY_TOUR_CLOSE_LABEL,
      CAPABILITY_TOUR_INTRO,
      CAPABILITY_TOUR_NOT_READY_HINT,
      ...CAPABILITY_TOUR_ENTRIES.flatMap((entry) => [
        entry.title,
        entry.summary,
        entry.actionLabel ?? '',
      ]),
    ]
    for (const text of copy) {
      const lower = text.toLowerCase()
      for (const claim of FORBIDDEN_CLAIMS) {
        expect(lower, `"${text}" must not contain "${claim}"`).not.toContain(claim)
      }
    }
  })

  it('source-scans the tour module for forbidden claim wording', () => {
    const lower = tourSourceWithoutComments().toLowerCase()
    for (const claim of FORBIDDEN_CLAIMS) {
      expect(lower, `tour.ts code must not contain "${claim}"`).not.toContain(claim)
    }
  })

  it('carries no dataset value, file name or row count', () => {
    const copy = [
      CAPABILITY_TOUR_INTRO,
      CAPABILITY_TOUR_NOT_READY_HINT,
      ...CAPABILITY_TOUR_ENTRIES.flatMap((entry) => [entry.title, entry.summary]),
    ].join(' ')
    expect(copy).not.toMatch(/\.parquet|\.csv|\.jsonl|\.json\b/i)
    expect(copy).not.toMatch(/\b\d+\s?(rows?|columns?|files?)\b/i)
    expect(copy).not.toMatch(/[/\\][\w.-]+[/\\]/)
  })

  it('is actually rendered by the dialog and wired into App (not dead copy)', () => {
    const component = sourceWithoutComments('apps/web/src/showcase/CapabilityTour.tsx')
    expect(component).toContain('CAPABILITY_TOUR_TITLE')
    expect(component).toContain('CAPABILITY_TOUR_INTRO')
    expect(component).toContain('CAPABILITY_TOUR_ENTRIES')
    expect(component).toContain('CAPABILITY_TOUR_NOT_READY_HINT')
    expect(component).toContain('CAPABILITY_TOUR_CLOSE_LABEL')
    const app = sourceWithoutComments('apps/web/src/App.tsx')
    expect(app).toContain('CAPABILITY_TOUR_OPEN_LABEL')
    expect(app).toContain('<CapabilityTour')
    expect(app).toContain('setTourOpen(true)')
  })
})
