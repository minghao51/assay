// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { EngineSchemaColumn } from '@assay/validation'
import type { DiffIssue } from './issues.js'
import { validateSchema } from './input-validation.js'

/**
 * Schema-input pins (AU-3 au3-12): the per-side schema validator refuses
 * exact duplicate column names (existing behavior) and now also case-variant
 * spellings — `Name` and `name` collide for every case-insensitive engine
 * purpose, so accepting both would fabricate a two-column schema the engine
 * cannot address. Distinct names that merely look case-similar (`Name` vs
 * `name_`) stay accepted. Duplicates are typed issues with
 * first-occurrence-wins, never a silent merge. The issue *codes*, sides and
 * columns are the contract; the message wording is not pinned (substring
 * probes only).
 */

const schema = (...names: string[]): readonly EngineSchemaColumn[] =>
  names.map((name) => ({ name, type: 'BIGINT' }))

describe('validateSchema — duplicate-name guards', () => {
  const DUPLICATE_ROWS: readonly {
    readonly label: string
    readonly names: readonly string[]
    readonly side: 'A' | 'B'
    readonly kept: readonly string[]
    readonly issues: readonly {
      readonly code: string
      readonly side: 'A' | 'B'
      readonly column: string
    }[]
    readonly messageIncludes?: string
    readonly messageExcludes?: string
  }[] = [
    {
      label: 'refuses an exact duplicate with the existing issue shape (first occurrence wins)',
      names: ['x', 'x'],
      side: 'A',
      kept: ['x'],
      issues: [{ code: 'duplicate-column-name', side: 'A', column: 'x' }],
      messageIncludes: 'first occurrence is kept',
      // an exact duplicate is not reported as a case-insensitive collision
      messageExcludes: 'case-insensitive',
    },
    {
      label: 'refuses a case-variant duplicate (`Name` + `name`) as a case-insensitive collision',
      names: ['Name', 'name'],
      side: 'B',
      kept: ['Name'],
      issues: [{ code: 'duplicate-column-name', side: 'B', column: 'name' }],
      messageIncludes: 'case-insensitive',
    },
    {
      label: 'still accepts distinct names that only look case-similar',
      names: ['Name', 'name_', 'NAME2'],
      side: 'A',
      kept: ['Name', 'name_', 'NAME2'],
      issues: [],
    },
  ]

  it.each(DUPLICATE_ROWS)('$label', (row) => {
    const issues: DiffIssue[] = []
    const result = validateSchema(schema(...row.names), row.side, issues)
    // The first occurrence is kept; later colliding spellings are dropped.
    expect(result?.columns.map((column) => column.name)).toEqual(row.kept)
    expect(issues.map(({ code, side, column }) => ({ code, side, column }))).toEqual(row.issues)
    if (row.messageIncludes !== undefined) {
      expect(issues[0]?.message).toContain(row.messageIncludes)
    }
    if (row.messageExcludes !== undefined) {
      expect(issues[0]?.message).not.toContain(row.messageExcludes)
    }
  })
})
