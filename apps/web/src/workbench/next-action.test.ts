// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { deriveNextAction } from './next-action'
import type { NextAction, NextActionInput } from './next-action'

function input(overrides: Partial<NextActionInput> = {}): NextActionInput {
  return {
    contract: 'loaded',
    validation: 'idle',
    validationStale: false,
    failingRules: 0,
    diff: 'idle',
    diffStale: false,
    ...overrides,
  }
}

const CANCEL_DIFF = {
  kind: 'cancel-diff',
  action: 'Cancel',
  state: 'Comparing datasets…',
} as const

const MAPPING_ROWS: readonly {
  readonly name: string
  readonly input: NextActionInput
  readonly expected: Partial<NextAction>
}[] = [
  {
    name: 'nothing loaded → offers the contract picker',
    input: input({ contract: 'none' }),
    expected: {
      kind: 'open-contract',
      action: 'Open a contract…',
      tone: 'neutral',
      secondaryReview: false,
    },
  },
  {
    name: 'unreadable contract → asks for review',
    input: input({ contract: 'unreadable' }),
    expected: { kind: 'review-contract', action: 'Review contract' },
  },
  {
    name: 'contract loaded but unchecked → offers Validate',
    input: input(),
    expected: {
      kind: 'validate',
      state: 'Contract loaded — not checked yet',
      action: 'Validate',
    },
  },
  {
    name: 'running check → always lets the user cancel',
    input: input({ validation: 'running' }),
    expected: {
      kind: 'cancel-validation',
      action: 'Cancel',
      state: 'Validating the current dataset view…',
    },
  },
  {
    name: 'running check wins over an unreadable contract (cancel first)',
    input: input({ contract: 'unreadable', validation: 'running' }),
    expected: {
      kind: 'cancel-validation',
      action: 'Cancel',
      state: 'Validating the current dataset view…',
    },
  },
  {
    name: 'failed check → offers a retry',
    input: input({ validation: 'failed' }),
    expected: { kind: 'validate', action: 'Retry check' },
  },
  {
    name: 'binding errors → sends to the findings',
    input: input({ validation: 'binding-errors' }),
    expected: {
      kind: 'review-findings',
      action: 'Review findings',
      state: 'The contract does not bind to the current schema',
    },
  },
  {
    name: 'cancelled check → keeps the previous result readable',
    input: input({ validation: 'cancelled' }),
    expected: {
      kind: 'validate',
      state: 'Check cancelled — the previous result is unchanged',
      action: 'Validate',
    },
  },
  {
    name: 'current valid verdict → offers delivery',
    input: input({ validation: 'verdict', failingRules: 0 }),
    expected: {
      kind: 'export',
      action: 'Export a copy…',
      tone: 'ok',
      state: 'Verdict is current — no violations',
    },
  },
  {
    name: 'failed comparison → offers review',
    input: input({ validation: 'verdict', failingRules: 0, diff: 'failed' }),
    expected: { kind: 'rerun-diff', state: 'The last comparison failed' },
  },
  {
    name: 'comparison binding errors → offers review',
    input: input({ validation: 'verdict', failingRules: 0, diff: 'binding-errors' }),
    expected: { kind: 'review-comparison', action: 'Review comparison' },
  },
  {
    name: 'comparison state does not hide an unrun check',
    input: input({ validation: 'idle', diffStale: true, diff: 'result' }),
    expected: { kind: 'validate', state: 'Contract loaded — not checked yet' },
  },
  {
    name: 'running comparison with no contract stays cancellable',
    input: input({ contract: 'none', diff: 'running' }),
    expected: CANCEL_DIFF,
  },
  {
    name: 'running comparison with unreadable contract stays cancellable',
    input: input({ contract: 'unreadable', diff: 'running' }),
    expected: CANCEL_DIFF,
  },
  {
    name: 'running comparison with failed check stays cancellable',
    input: input({ validation: 'failed', diff: 'running' }),
    expected: CANCEL_DIFF,
  },
  {
    name: 'running comparison with binding errors stays cancellable',
    input: input({ validation: 'binding-errors', diff: 'running' }),
    expected: CANCEL_DIFF,
  },
  {
    name: 'running comparison with a stale verdict stays cancellable',
    input: input({
      validation: 'verdict',
      validationStale: true,
      failingRules: 2,
      diff: 'running',
    }),
    expected: CANCEL_DIFF,
  },
  {
    name: 'running comparison with a failing verdict stays cancellable',
    input: input({ validation: 'verdict', failingRules: 2, diff: 'running' }),
    expected: CANCEL_DIFF,
  },
  {
    name: 'running comparison with a current verdict stays cancellable',
    input: input({ validation: 'verdict', failingRules: 0, diff: 'running' }),
    expected: CANCEL_DIFF,
  },
]

const TRUTH_ROWS: readonly {
  readonly name: string
  readonly input: NextActionInput
  readonly expected: Partial<NextAction>
  readonly stateHas?: readonly string[]
  readonly stateLacks?: readonly RegExp[]
}[] = [
  {
    name: 'stale verdict → Recheck without claiming changed contents',
    input: input({ validation: 'verdict', validationStale: true, failingRules: 3 }),
    expected: {
      kind: 'validate',
      action: 'Recheck',
      tone: 'stale',
      secondaryReview: true,
    },
    stateHas: ['session’s staged state changed'],
    stateLacks: [/dataset changed/i, /\d/],
  },
  {
    name: 'fresh failing verdict → findings without copying the count',
    input: input({ validation: 'verdict', failingRules: 3, diffStale: true }),
    expected: {
      kind: 'review-findings',
      action: 'Review findings',
      state: 'The current check found failures',
    },
    stateLacks: [/\d/],
  },
  {
    name: 'stale comparison → review, not a hidden second run',
    input: input({ validation: 'verdict', failingRules: 0, diffStale: true, diff: 'result' }),
    expected: { kind: 'rerun-diff', action: 'Review comparison', tone: 'stale' },
    stateHas: ['session’s staged state changed after it ran'],
  },
]

describe('deriveNextAction — state mapping', () => {
  it.each(MAPPING_ROWS)('$name', ({ input: state, expected }) => {
    expect(deriveNextAction(state)).toMatchObject(expected)
  })
})

describe('deriveNextAction — verdict and comparison truthfulness', () => {
  it.each(TRUTH_ROWS)('$name', ({ input: state, expected, stateHas, stateLacks }) => {
    const action = deriveNextAction(state)
    expect(action).toMatchObject(expected)
    for (const needle of stateHas ?? []) expect(action.state).toContain(needle)
    for (const pattern of stateLacks ?? []) expect(action.state).not.toMatch(pattern)
  })
})

/**
 * Approved-copy enforcement (integration accountability, 2026-11-04).
 *
 * The context bar may only say what the approved table says. The table lives in
 * docs/process/handoff/20261104-rd-decisions-and-runtime-scope.md §2; this list
 * is its machine-enforced mirror, extended once at integration with the row the
 * table did not originally enumerate (the comparison `binding-errors` state, see
 * the amendment note in that record).
 *
 * The test drives the FULL input cross-product, so a new state, action or
 * sentence cannot ship without failing here: every derived row must be in the
 * approved set (no unenumerated copy) and every approved row must be produced by
 * at least one reachable state (no dead or orphaned copy). The single-action
 * invariants (non-empty state, string-or-null action, secondary review only for
 * the stale Recheck verdict) are checked in the same loop. Keep the two lists in
 * step — that is the point.
 */
const APPROVED_COPY = [
  'Validating the current dataset view… → Cancel',
  'Comparing datasets… → Cancel',
  'No contract loaded → Open a contract…',
  'The contract could not be loaded → Review contract',
  'The last check failed → Retry check',
  'The contract does not bind to the current schema → Review findings',
  'Verdict stale — the session’s staged state changed after it was computed → Recheck',
  'The current check found failures → Review findings',
  'Check cancelled — the previous result is unchanged → Validate',
  'Contract loaded — not checked yet → Validate',
  'The comparison needs attention → Review comparison',
  'The last comparison failed → Review comparison',
  'Comparison stale — the session’s staged state changed after it ran → Review comparison',
  'Verdict is current — no violations → Export a copy…',
] as const

describe('deriveNextAction — approved copy is exhaustive and closed', () => {
  const contracts: NextActionInput['contract'][] = ['none', 'unreadable', 'loaded']
  const validations: NextActionInput['validation'][] = [
    'idle',
    'running',
    'cancelled',
    'failed',
    'binding-errors',
    'verdict',
  ]
  const diffs: NextActionInput['diff'][] = [
    'idle',
    'running',
    'cancelled',
    'failed',
    'binding-errors',
    'result',
  ]

  function row(action: ReturnType<typeof deriveNextAction>): string {
    return `${action.state} → ${action.action ?? '(no action)'}`
  }

  it('only ever emits approved copy and single-action invariants across the full input cross-product', () => {
    const produced = new Set<string>()
    for (const contract of contracts) {
      for (const validation of validations) {
        for (const diff of diffs) {
          // Stale and failing variants are part of the reachable domain; cover
          // both so a stale/failing branch cannot carry private copy.
          for (const validationStale of [false, true]) {
            for (const diffStale of [false, true]) {
              for (const failingRules of [0, 2]) {
                const action = deriveNextAction({
                  contract,
                  validation,
                  validationStale,
                  failingRules,
                  diff,
                  diffStale,
                })
                // Single-action invariants (folded from the former per-state
                // loop): every state has a non-empty sentence, a string-or-null
                // primary action, and the only secondary control is the stale
                // verdict's Recheck.
                expect(action.state.length).toBeGreaterThan(0)
                expect(typeof action.action === 'string' || action.action === null).toBe(true)
                expect(action.secondaryReview).toBe(
                  action.tone === 'stale' && action.action === 'Recheck',
                )
                produced.add(row(action))
              }
            }
          }
        }
      }
    }
    expect([...produced].sort()).toEqual([...APPROVED_COPY].sort())
  })
})
