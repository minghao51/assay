// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Unit tests for the CLI argument parser (q-4 adds `--quiet`; AR-C8 noted the
 * missing direct coverage). The parser is total: `--quiet` is a global
 * boolean that never consumes a value, and `--` still makes everything after
 * it a verbatim positional.
 */
import { describe, expect, it } from 'vitest'
import { parseArgs } from './args.js'
import { CliError } from './errors.js'

describe('args — the total parser', () => {
  interface BooleanFlagRow {
    readonly token: string
    readonly flag: 'quiet' | 'noTelemetry'
    readonly set: readonly string[]
    readonly setCommand: string
    readonly setPositionals: readonly string[]
    readonly setFlags: Readonly<Record<string, unknown>>
    readonly defaultArgv: readonly string[]
    readonly trailing?: readonly string[]
    readonly trailingPositionals?: readonly string[]
    readonly rejected: readonly string[]
  }

  it.each<BooleanFlagRow>([
    {
      token: '--quiet',
      flag: 'quiet',
      set: ['validate', 'data.csv', '--contract', 'c.yaml', '--quiet'],
      setCommand: 'validate',
      setPositionals: ['data.csv'],
      setFlags: { contract: 'c.yaml' },
      defaultArgv: ['diff', 'a.csv', 'b.csv', '--key', 'id'],
      trailing: ['profile', 'data.csv', '--quiet', 'extra'],
      trailingPositionals: ['data.csv', 'extra'],
      rejected: ['--quiet=true'],
    },
    {
      token: '--no-telemetry',
      flag: 'noTelemetry',
      set: ['profile', 'data.csv', '--no-telemetry'],
      setCommand: 'profile',
      setPositionals: ['data.csv'],
      setFlags: {},
      defaultArgv: ['profile', 'data.csv'],
      rejected: ['--no-telemetry=true'],
    },
  ])(
    '$token is a global boolean: parses true, defaults false, refuses a value, never consumes',
    (row) => {
      const parsed = parseArgs(row.set)
      expect(parsed.flags[row.flag]).toBe(true)
      expect(parsed.command).toBe(row.setCommand)
      expect(parsed.positionals).toEqual(row.setPositionals)
      expect(parsed.flags).toMatchObject(row.setFlags)
      expect(parseArgs(row.defaultArgv).flags[row.flag]).toBe(false)
      if (row.trailing !== undefined) {
        const trailing = parseArgs(row.trailing)
        expect(trailing.flags[row.flag]).toBe(true)
        expect(trailing.positionals).toEqual(row.trailingPositionals)
      }
      expect(() => parseArgs(row.rejected)).toThrow(CliError)
    },
  )

  it('-- makes the rest positional verbatim, so --quiet after it is inert', () => {
    const invocation = parseArgs(['validate', '--', '--quiet', '-weird.csv'])
    expect(invocation.positionals).toEqual(['--quiet', '-weird.csv'])
    expect(invocation.flags.quiet).toBe(false)
  })
})
