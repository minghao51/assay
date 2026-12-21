// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { createSqlRequestLedger } from './App'
import type { SqlRunRequest } from './sql/SqlPanel'

/**
 * R-07 — the App-owned request-consumption ledger.
 *
 * `createSqlRequestLedger` is the **App-owned** record of which external SQL
 * request sequences a dataset session has already consumed. It is synchronous
 * (the SQL pane claims BEFORE it issues the engine query), per-session (a
 * request carrying a replaced session token is refused outright), and
 * monotonic (a claim can only be superseded by a HIGHER sequence — never
 * cleared by a late acknowledgment of an older one).
 *
 * That monotonicity is the data-integrity contract: a boundary retry or late
 * remount that re-acknowledges an older sequence must neither re-run it nor
 * erase the newer sequence's claim. The pane-side effects of the ledger
 * (zero/one queries per sequence) are pinned in `SqlPanel.reveal.test.tsx`.
 */

describe('createSqlRequestLedger', () => {
  const request: SqlRunRequest = { sql: 'SELECT nested', seq: 1, session: 1 }
  const newer: SqlRunRequest = { sql: 'SELECT newer', seq: 2, session: 1 }

  it('never lets a late acknowledgment of an older sequence erase a newer claim', () => {
    const ledger = createSqlRequestLedger()
    expect(ledger.claim(request, 1)).toBe(true)
    expect(ledger.claim(newer, 1)).toBe(true)
    // A late remount/re-acknowledgment of the older sequence is not new and
    // cannot reset the ledger; the newer sequence stays consumed too.
    expect(ledger.claim(request, 1)).toBe(false)
    expect(ledger.claim(newer, 1)).toBe(false)
  })
})
