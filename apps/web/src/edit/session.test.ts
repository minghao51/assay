// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { EditOp, OpOutcome, OverlayBase, TransformationHistory } from '@assay/domain'
import {
  appendOp,
  baseRowId,
  emptyHistory,
  foldOverlay,
  insertRowId,
  redo,
  stateAtCursor,
  undo,
} from '@assay/domain'
import {
  ACTIVATION_RECOVERED_MESSAGE,
  ACTIVATION_UNKNOWN_MESSAGE,
  activeOps,
  castRefusalMessage,
  classifyOpenFailure,
  COLUMN_TYPE_REJECTED_SUMMARY,
  commitWithRollback,
  editOutcomeMessage,
  engineErrorDetail,
  engineErrorLine,
  engineErrorMessage,
  engineErrorSummary,
  engineRejectionMessage,
  hasAppliedChanges,
  openFailureMessage,
  overlaySnapshot,
  resolveProfileColumn,
} from './session'
import type { CommitEffects, EngineErrorOperation, OpenFailureCause } from './session'

const BASE: OverlayBase = {
  baseAnchor: 'fv-5-1000',
  overlayAnchor: 'ov-1',
  columns: [
    { name: 'id', type: 'BIGINT' },
    { name: 'label', type: 'VARCHAR' },
  ],
  baseRowCount: 2,
}

describe('activeOps / overlaySnapshot — the engine-facing history projection', () => {
  it('projects exactly the prefix left of the cursor, in order, and is empty after undoing every entry', () => {
    const first = appendOp(BASE, emptyHistory(), {
      kind: 'cell-set',
      rowId: baseRowId(BASE.baseAnchor, 0),
      column: 'label',
      value: { kind: 'string', value: 'a' },
    })
    const second = appendOp(BASE, first.history, {
      kind: 'cell-set',
      rowId: baseRowId(BASE.baseAnchor, 1),
      column: 'label',
      value: { kind: 'string', value: 'b' },
    })
    expect(activeOps(second.history)).toHaveLength(2)

    // Undoing is a cursor move: the engine-facing ops shrink with it.
    const undone = undo(second.history)
    expect(activeOps(undone.history)).toHaveLength(1)
    expect(overlaySnapshot(BASE, undone.history)).toEqual({
      base: BASE,
      ops: [
        {
          kind: 'cell-set',
          rowId: baseRowId(BASE.baseAnchor, 0),
          column: 'label',
          value: { kind: 'string', value: 'a' },
        },
      ],
    })

    // After undoing every entry the snapshot is empty and the fold equals the
    // initial state: the pure fold of the empty prefix carries no edits/inserts.
    const insertedId = insertRowId(BASE.overlayAnchor, 0)
    const appended = appendOp(BASE, emptyHistory(), {
      kind: 'row-insert',
      rowId: insertedId,
      position: { kind: 'end' },
      values: new Map(),
    })
    const undoneAll = undo(appended.history)
    const snapshot = overlaySnapshot(BASE, undoneAll.history)
    expect(snapshot.ops).toEqual([])
    const state = stateAtCursor(BASE, undoneAll.history)
    expect(state.edits.size).toBe(0)
    expect(state.inserts.size).toBe(0)
    expect(state.deletedBase.size).toBe(0)
  })

  it('is a pass-through of the raw ops (m4-4): the engine folds inserted-row edits itself', () => {
    // m4-2b made the engine merge folded cell edits over insert values, so the
    // m4-3 web-side projection is gone. The snapshot must be exactly the active
    // ops, and folding them must still carry an edit on an inserted row — the
    // behavior the m4-3 insert e2e observes end to end.
    const insertedId = insertRowId(BASE.overlayAnchor, 0)
    let history: TransformationHistory = appendOp(BASE, emptyHistory(), {
      kind: 'row-insert',
      rowId: insertedId,
      position: { kind: 'end' },
      values: new Map(),
    }).history
    history = appendOp(BASE, history, {
      kind: 'cell-set',
      rowId: insertedId,
      column: 'label',
      value: { kind: 'string', value: 'edited' },
    }).history

    const snapshot = overlaySnapshot(BASE, history)
    expect(snapshot.ops).toEqual(activeOps(history))
    const state = foldOverlay(BASE, snapshot.ops ?? []).state
    expect(state.inserts.get(insertedId)?.live).toBe(true)
    expect(state.edits.get(insertedId)?.get('label')).toEqual({
      kind: 'string',
      value: 'edited',
    })
  })
})

describe('editOutcomeMessage — surface typed outcomes, never swallow', () => {
  const rows: readonly {
    readonly name: string
    readonly outcome: OpOutcome
    readonly expected: string | null
  }[] = [
    {
      name: 'returns null for an applied op',
      outcome: { status: 'applied', notes: [] },
      expected: null,
    },
    // The six no-op reason fragments.
    {
      name: 'no-op cell-value-unchanged',
      outcome: { status: 'no-op', reason: 'cell-value-unchanged' },
      expected: 'No change: the cell already has that value.',
    },
    {
      name: 'no-op cell-already-base',
      outcome: { status: 'no-op', reason: 'cell-already-base' },
      expected: 'No change: the cell already shows its base value.',
    },
    {
      name: 'no-op row-already-deleted',
      outcome: { status: 'no-op', reason: 'row-already-deleted' },
      expected: 'No change: the row is already deleted.',
    },
    {
      name: 'no-op row-already-present',
      outcome: { status: 'no-op', reason: 'row-already-present' },
      expected: 'No change: the row is already present.',
    },
    {
      name: 'no-op rename-identity',
      outcome: { status: 'no-op', reason: 'rename-identity' },
      expected: 'No change: the column already has that name.',
    },
    {
      name: 'no-op cast-identity',
      outcome: { status: 'no-op', reason: 'cast-identity' },
      expected: 'No change: the column already has that type.',
    },
    // The nine conflict reason fragments.
    {
      name: 'conflict malformed-row-id',
      outcome: { status: 'conflict', reason: 'malformed-row-id' },
      expected: 'Cannot apply the edit: the row reference is malformed.',
    },
    {
      name: 'conflict not-an-insert-id',
      outcome: { status: 'conflict', reason: 'not-an-insert-id' },
      expected: 'Cannot apply the edit: a new row must use an insert id.',
    },
    {
      name: 'conflict row-anchor-mismatch',
      outcome: { status: 'conflict', reason: 'row-anchor-mismatch' },
      expected: 'Cannot apply the edit: the row belongs to a different file version.',
    },
    {
      name: 'conflict insert-anchor-mismatch',
      outcome: { status: 'conflict', reason: 'insert-anchor-mismatch' },
      expected: 'Cannot apply the edit: the row belongs to a different editing session.',
    },
    {
      name: 'conflict unknown-row',
      outcome: { status: 'conflict', reason: 'unknown-row' },
      expected: 'Cannot apply the edit: the row no longer exists.',
    },
    {
      name: 'conflict row-deleted',
      outcome: { status: 'conflict', reason: 'row-deleted' },
      expected: 'Cannot apply the edit: the row was deleted.',
    },
    {
      name: 'conflict unknown-column',
      outcome: { status: 'conflict', reason: 'unknown-column' },
      expected: 'Cannot apply the edit: the column does not exist.',
    },
    {
      // m4-4 column-op conflicts use the same surface.
      name: 'conflict rename-collision',
      outcome: { status: 'conflict', reason: 'rename-collision' },
      expected: 'Cannot apply the edit: a column with that name already exists.',
    },
    {
      name: 'conflict insert-id-collision',
      outcome: { status: 'conflict', reason: 'insert-id-collision' },
      expected: 'Cannot apply the edit: the new-row id is already in use.',
    },
    // Reasons with no authored fragment echo the reason itself.
    {
      name: 'no-op unknown reason echoes the reason',
      outcome: { status: 'no-op', reason: 'repair-identity' },
      expected: 'No change: repair-identity.',
    },
    {
      name: 'conflict unknown reason echoes the reason',
      outcome: { status: 'conflict', reason: 'state-anchor-mismatch' },
      expected: 'Cannot apply the edit: state-anchor-mismatch.',
    },
  ]

  it.each(rows)('$name', (row) => {
    const message = editOutcomeMessage(row.outcome)
    if (row.expected === null) {
      expect(message, row.name).toBeNull()
    } else {
      expect(message, row.name).toBe(row.expected)
    }
  })
})

describe('engineRejectionMessage — readable, text-only engine summary', () => {
  const rows: readonly {
    readonly name: string
    readonly error: unknown
    readonly exact?: string
    readonly contains?: readonly string[]
    readonly notContains?: readonly string[]
  }[] = [
    {
      name: 'keeps only the engine summary line, never the composed SQL tail',
      error: new Error(
        'Conversion Error: invalid date field format: "not-a-date", expected format is (YYYY-MM-DD)\nLINE 1: SELECT CAST(...)',
      ),
      contains: [
        'The engine rejected this edit:',
        'Conversion Error',
        'The previous view is unchanged.',
      ],
      notContains: ['LINE 1'],
    },
    {
      name: 'handles non-Error rejections without throwing',
      error: 'boom',
      contains: ['boom'],
    },
    {
      name: 'translates the opaque mvp glue error into a readable summary',
      error: new Error('_setThrew is not defined'),
      exact:
        "The engine rejected this edit: the column's type rejected the value. The previous view is unchanged.",
      notContains: ['_setThrew'],
    },
    {
      // The worker maps every overlay-materialization DuckDB error to this
      // class before posting (`OVERLAY_MATERIALIZATION_FAILURE` in
      // engine-executor). A real DuckDB message still reflects the composed SQL
      // on the lines below its summary, so `engineRejectionMessage` must keep
      // only the summary and drop the value/SQL fragment tail (ADR 0025).
      name: 'q-8: renders the engine value-free materialization class, never a value fragment',
      error: new Error(
        'the edited view could not be materialized\n' +
          "LINE 1: SELECT CAST('not-a-date''; DROP TABLE x --' AS DATE)",
      ),
      exact:
        'The engine rejected this edit: the edited view could not be materialized. ' +
        'The previous view is unchanged.',
      notContains: ["'; DROP TABLE x --", 'SELECT'],
    },
  ]

  it.each(rows)('$name', (row) => {
    const message = engineRejectionMessage(row.error)
    if (row.exact !== undefined) expect(message, row.name).toBe(row.exact)
    for (const part of row.contains ?? []) expect(message, row.name).toContain(part)
    for (const part of row.notContains ?? []) expect(message, row.name).not.toContain(part)
  })
})

describe('engineErrorLine / engineErrorMessage — one single-line summary per surface (UG-30)', () => {
  /** A realistic multi-line engine diagnostic: summary + composed SQL tail. */
  const MULTILINE = new Error(
    'Binder Error: Referenced column "nope" not found in FROM clause!\n' +
      'LINE 1: SELECT nope FROM "assay_t1"\n               ^',
  )

  const lineRows: readonly {
    readonly name: string
    readonly error: unknown
    readonly expected: string
    readonly detailContains?: string
  }[] = [
    {
      name: 'reduces the detail to its first line and keeps the full text for the disclosure',
      error: MULTILINE,
      expected: 'Binder Error: Referenced column "nope" not found in FROM clause!',
      detailContains: 'LINE 1: SELECT nope',
    },
    {
      name: 'falls back for an empty message',
      error: new Error(''),
      expected: 'the fallback',
    },
    {
      name: 'falls back for the opaque mvp glue error',
      error: new Error('_setThrew is not defined'),
      expected: 'the fallback',
    },
    {
      name: 'falls back for a whitespace-only message',
      error: new Error('   \n  '),
      expected: 'the fallback',
    },
  ]

  it.each(lineRows)('$name', (row) => {
    expect(engineErrorLine(row.error, 'the fallback'), row.name).toBe(row.expected)
    if (row.detailContains !== undefined) {
      // The raw multi-line text is still available — but only for a `<details>`
      // disclosure, never for a rendered alert message.
      expect(engineErrorDetail(row.error), row.name).toContain(row.detailContains)
    }
  })

  it('strips every line-break shape, so no newline survives into a message (UG-30)', () => {
    // Every member of the LINE_BREAK class, one per case. `\r\n` is covered as
    // a shape in its own right, but note that its *removal* alone is masked by
    // the `\r`/`\n` members of the same class (splitting on either still
    // yields the first line); each of the other seven is individually
    // load-bearing — dropping one from the regex fails its case.
    const breaks = ['\n', '\r\n', '\r', '\v', '\f', '\u0085', '\u2028', '\u2029']
    for (const breakage of breaks) {
      const raw = `first line${breakage}second line`
      const line = engineErrorLine(raw, 'fallback')
      expect(line, `break ${JSON.stringify(breakage)}`).toBe('first line')
      expect(line, `break ${JSON.stringify(breakage)}`).not.toMatch(
        /\r|\n|\v|\f|\u0085|\u2028|\u2029/,
      )
    }
  })

  const framingRows: readonly {
    readonly name: string
    readonly operation: EngineErrorOperation
    readonly summary: string
    readonly expected: string
    readonly checkReadOnlyLeak?: boolean
  }[] = [
    {
      name: 'frames open',
      operation: 'open',
      summary: 'the engine rejected the request',
      expected: 'The file could not be opened. the engine rejected the request',
    },
    {
      name: 'frames sql',
      operation: 'sql',
      summary: 'the engine rejected the request',
      expected:
        'The query could not run: the engine rejected the request. The dataset and its staged changes are unchanged.',
    },
    {
      name: 'frames profile',
      operation: 'profile',
      summary: 'the engine rejected the request',
      expected:
        'The profile could not be computed: the engine rejected the request. The dataset and its staged changes are unchanged.',
    },
    {
      name: 'frames filter',
      operation: 'filter',
      summary: 'the engine rejected the request',
      expected:
        'The filter could not be applied: the engine rejected the request. The previous filters are still in effect.',
    },
    {
      name: 'frames validation and keeps edit copy out of it (UG-25)',
      operation: 'validation',
      summary: 'the engine rejected the request',
      expected: 'the engine rejected the request. The previous validation view is unchanged.',
      checkReadOnlyLeak: true,
    },
    {
      name: 'frames diff and keeps edit copy out of it (UG-25)',
      operation: 'diff',
      summary: 'the engine rejected the request',
      expected: 'the engine rejected the request. The previous comparison view is unchanged.',
      checkReadOnlyLeak: true,
    },
    {
      // EW-03I-b: the non-adopting CSV review (ADR 0049 decisions 6–7).
      name: 'frames csv-preview',
      operation: 'csv-preview',
      summary: 'the engine rejected the request',
      expected:
        'The preview could not be read: the engine rejected the request. Nothing was opened.',
    },
    {
      // EW-04I: the repair preview (a draft's read; nothing was applied).
      name: 'frames repair-preview',
      operation: 'repair-preview',
      summary: 'the engine rejected the request',
      expected:
        'The repair preview could not be read: the engine rejected the request. Nothing was applied.',
    },
    {
      name: 'does not double a full stop the summary already carries',
      operation: 'sql',
      summary: 'Enter a SQL query to run.',
      expected:
        'The query could not run: Enter a SQL query to run. The dataset and its staged changes are unchanged.',
    },
  ]

  it.each(framingRows)('$name', (row) => {
    const message = engineErrorMessage(row.operation, row.summary)
    expect(message, row.name).toBe(row.expected)
    if (row.checkReadOnlyLeak === true) {
      const multilineMessage = engineErrorMessage(row.operation, MULTILINE)
      expect(multilineMessage, row.operation).not.toContain('edit')
      expect(multilineMessage, row.operation).not.toContain('Edit')
      expect(multilineMessage, row.operation).not.toMatch(/\r|\n/)
      expect(multilineMessage, row.operation).not.toContain('LINE 1')
      // The edit-domain copy intentionally still says "edit" — the Ug-25 leak
      // was reusing it for read-only sessions, not the wording itself.
      expect(engineRejectionMessage(MULTILINE)).toContain('edit')
    }
  })
})

describe('open-failure classification — a human cause, never the raw diagnostic (UG-5)', () => {
  const DOM_MISSING_MESSAGE =
    'A requested file or directory could not be found at the time this operation was executed.'
  const CAUSE_NEUTRAL = 'The file could not be opened. You can try another file.'
  const UNREADABLE =
    'The file could not be opened. The file could not be read. It may be corrupt, truncated, or not the format its name suggests.'

  const rows: readonly {
    readonly name: string
    readonly error: unknown
    readonly passStoredName?: boolean
    readonly storedName?: string | undefined
    readonly classify?: { readonly cause: OpenFailureCause; readonly name?: string }
    readonly detailEquals?: string
    readonly exactMessage?: string
    readonly messageContains?: string
    readonly forbidden?: readonly (string | RegExp)[]
  }[] = [
    {
      name: "classifies the engine's unsupported-format refusal",
      error: new Error(
        'unsupported dataset format: this engine reads .parquet, .csv, .jsonl and .json files',
      ),
      classify: { cause: 'unsupported-format' },
      exactMessage:
        'The file could not be opened. This file type is not supported — open a .parquet, .csv, .jsonl or .json file.',
    },
    {
      name: 'classifies a corrupt/truncated Parquet diagnostic',
      error: new Error(
        "Invalid Input Error: No magic bytes found at end of file 't1'\n" +
          'LINE 1: SELECT * FROM read_parquet(t1)',
      ),
      classify: { cause: 'unreadable' },
      messageContains: 'could not be read',
      // The raw DuckDB diagnostic is not the human cause.
      forbidden: ['magic bytes', 'read_parquet', /\r|\n/],
    },
    {
      // `FileSystemFileHandle.getFile()` rejects with a `DOMException` whose
      // name carries the cause; its message is a generic sentence with no
      // file-shaped `not found` spelling, so the text signals cannot see it.
      name: 'classifies a DOM file-read failure by exception name, not its generic message',
      error: DOM_MISSING_MESSAGE,
      classify: { cause: 'unknown' },
    },
    {
      name: 'classifies a DOM NotFoundError from its name and surfaces the human cause',
      error: new DOMException(DOM_MISSING_MESSAGE, 'NotFoundError'),
      classify: { cause: 'unreadable', name: 'NotFoundError' },
      detailEquals: DOM_MISSING_MESSAGE,
      exactMessage: UNREADABLE,
    },
    // Every DOM file-read name is unreadable, whatever its message.
    ...(['NotFoundError', 'NotReadableError', 'EncodingError', 'SecurityError'] as const).map(
      (name) => ({
        name: `treats the DOM file-read exception name ${name} as unreadable`,
        error: new DOMException('the operation failed', name),
        classify: { cause: 'unreadable' as const, name },
        exactMessage: UNREADABLE,
        forbidden: ['the operation failed'],
      }),
    ),
    {
      // Only the file-read names are evidence: another `DOMException` name is
      // not a file signal and must stay cause-neutral.
      name: 'treats a non-file DOMException name (AbortError) as cause-neutral',
      error: new DOMException('the operation was aborted', 'AbortError'),
      classify: { cause: 'unknown', name: 'AbortError' },
      exactMessage: CAUSE_NEUTRAL,
    },
    {
      // A bare `not found` (and `does not exist`) is DuckDB's missing-column/
      // table vocabulary, not file evidence — the name check must not resurrect
      // text matching for either.
      name: 'keeps a missing-column engine error cause-neutral',
      error: new Error('Binder Error: Referenced column "amount" not found in FROM clause!'),
      classify: { cause: 'unknown' },
      exactMessage: CAUSE_NEUTRAL,
      forbidden: ['could not be read'],
    },
    {
      name: 'keeps a missing-table engine error cause-neutral',
      error: new Error('Binder Error: Referenced table "orders" not found!'),
      classify: { cause: 'unknown' },
      exactMessage: CAUSE_NEUTRAL,
      forbidden: ['could not be read'],
    },
    {
      name: 'keeps a does-not-exist engine error cause-neutral',
      error: new Error('Catalog Error: Table with name orders does not exist!'),
      classify: { cause: 'unknown' },
      exactMessage: CAUSE_NEUTRAL,
      forbidden: ['could not be read'],
    },
    {
      // `_setThrew` is the mvp bundle's opaque emscripten glue failure. The
      // `op-channel` notes it can also mean operation collisions, and the open
      // chain catches post-read stages too, so it is NOT file evidence: it must
      // fall through to the cause-neutral fallback, never "could not be read".
      name: 'leaves the opaque mvp glue error unclassified instead of calling the file unreadable',
      error: new Error('_setThrew is not defined'),
      classify: { cause: 'unknown' },
      exactMessage: CAUSE_NEUTRAL,
      forbidden: ['_setThrew', 'could not be read', /corrupt|truncated|format/i],
    },
    {
      // `openDataFile` catches the schema, row-count, view-load and panel-chunk
      // stages in the same handler that catches file reads. Those failures reach
      // the `unknown` class, whose copy must not claim the file was unreadable.
      name: 'uses cause-neutral copy for a post-open-stage schema failure',
      error: new Error('Binder Error: Referenced column "id" not found in FROM clause!'),
      classify: { cause: 'unknown' },
      exactMessage: CAUSE_NEUTRAL,
      forbidden: ['could not be read', /corrupt|truncated|not the format/i],
    },
    {
      name: 'uses cause-neutral copy for a post-open-stage view materialization failure',
      error: 'the edited view could not be materialized',
      classify: { cause: 'unknown' },
      exactMessage: CAUSE_NEUTRAL,
      forbidden: ['could not be read', /corrupt|truncated|not the format/i],
    },
    {
      name: 'uses cause-neutral copy for a post-open-stage panel import failure',
      error: new Error('Failed to fetch dynamically imported module: /assets/SqlPanel.js'),
      classify: { cause: 'unknown' },
      exactMessage: CAUSE_NEUTRAL,
      forbidden: ['could not be read', /corrupt|truncated|not the format/i],
    },
    {
      name: 'falls back to the cause-neutral copy for an unrecognised failure (classification)',
      error: 'something unexpected',
      classify: { cause: 'unknown' },
    },
    {
      name: 'falls back to the cause-neutral copy for an unrecognised failure (message)',
      error: new Error('something unexpected'),
      classify: { cause: 'unknown' },
      exactMessage: CAUSE_NEUTRAL,
    },
    {
      // App keeps only the message and the exception name in `Phase['error']`;
      // the exception object is gone by render time. The stored name must be
      // authoritative — the generic DOM message is not file evidence.
      name: 'classifies from the STORED exception name the caller passes (live open path)',
      error: DOM_MISSING_MESSAGE,
      passStoredName: true,
      storedName: 'NotFoundError',
      exactMessage: UNREADABLE,
    },
    {
      // No stored name + a generic message stays cause-neutral: nothing claims
      // the file could not be read.
      name: 'keeps a generic message cause-neutral with no stored name',
      error: 'generic message',
      exactMessage: CAUSE_NEUTRAL,
    },
    {
      name: 'keeps a generic message cause-neutral with an undefined stored name',
      error: 'generic message',
      passStoredName: true,
      storedName: undefined,
      exactMessage: CAUSE_NEUTRAL,
    },
    {
      // A supplied name that is not a file-read exception is not evidence either.
      name: 'does not treat a non-file stored exception name as evidence',
      error: 'generic message',
      passStoredName: true,
      storedName: 'AbortError',
      exactMessage: CAUSE_NEUTRAL,
    },
  ]

  it.each(rows)('$name', (row) => {
    const detail = engineErrorDetail(row.error)
    if (row.detailEquals !== undefined) expect(detail, row.name).toBe(row.detailEquals)
    if (row.classify !== undefined) {
      expect(classifyOpenFailure(detail, row.classify.name), row.name).toBe(row.classify.cause)
    }
    if (
      row.exactMessage !== undefined ||
      row.messageContains !== undefined ||
      row.forbidden !== undefined
    ) {
      const message =
        row.passStoredName === true
          ? openFailureMessage(row.error, row.storedName)
          : openFailureMessage(row.error)
      if (row.exactMessage !== undefined) expect(message, row.name).toBe(row.exactMessage)
      if (row.messageContains !== undefined) {
        expect(message, row.name).toContain(row.messageContains)
      }
      for (const bad of row.forbidden ?? []) {
        if (typeof bad === 'string') expect(message, row.name).not.toContain(bad)
        else expect(message, row.name).not.toMatch(bad)
      }
    }
  })
})

describe('castRefusalMessage — readable, text-only refusal for a doomed cast', () => {
  it('names the column and target type and states that nothing was applied', () => {
    const message = castRefusalMessage('country', 'INTEGER')
    expect(message).toContain('"country"')
    expect(message).toContain('INTEGER')
    expect(message).toContain('cannot convert')
    expect(message).toContain('No cast was applied')
  })
})

/**
 * C03b: one recording `setActive`. Every case that reaches a publish reports
 * `true`; cases that model "not published" say `false` explicitly.
 */
function recordingSetActive(published: TransformationHistory[]) {
  return (history: TransformationHistory): boolean => {
    published.push(history)
    return true
  }
}

/**
 * The value every fault injection throws. It stands in for an opaque
 * engine/glue error: no test may ever find this text in a message, a rendered
 * fault object or a DOM node (ADR 0025 / C03b assertion 10).
 */
const VIOLENT = 'VIOLENT-C03B-PAYLOAD: SELECT secret FROM leak'

describe('commitWithRollback — a rejected overlay restores the previous effective view', () => {
  const previous = emptyHistory()
  const next = appendOp(BASE, previous, {
    kind: 'cell-set',
    rowId: baseRowId(BASE.baseAnchor, 0),
    column: 'label',
    value: { kind: 'text', text: '2025-01-04' },
  }).history

  it('publishes the new history and returns no message when the engine accepts', async () => {
    const published: TransformationHistory[] = []
    let refreshes = 0
    const result = await commitWithRollback(previous, next, {
      setActive: recordingSetActive(published),
      refresh: async () => {
        refreshes += 1
      },
    })
    expect(result).toEqual({ message: null, restoreFailed: false, activation: 'applied' })
    expect(published).toEqual([next])
    expect(refreshes).toBe(1)
  })

  const rollbackRows: readonly {
    readonly name: string
    readonly validate?: () => Promise<void>
    readonly refreshError: string
    readonly exactMessage?: string
    readonly messageContains?: readonly string[]
    readonly notContains?: readonly string[]
  }[] = [
    {
      name: 'rolls back to the previous history and re-materializes it after a rejection',
      refreshError:
        'Conversion Error: invalid date field format: "not-a-date"\nLINE 1: SELECT CAST(...)',
      messageContains: ['Conversion Error'],
      notContains: ['LINE 1'],
    },
    {
      name: 'rolls back when the refresh window read rejects (value-level cast class)',
      refreshError: 'Conversion Error: Could not convert string "US" to INT32',
      messageContains: ['Conversion Error'],
    },
    {
      name: 'q-8: rolls back on a value-free engine class and renders no value fragment',
      refreshError: 'the edited view could not be materialized',
      exactMessage:
        'The engine rejected this edit: the edited view could not be materialized. ' +
        'The previous view is unchanged.',
    },
    {
      // The pre-activation check passing changes nothing about the existing
      // rejection path: the failed overlay is rolled back and re-materialized.
      name: 'keeps the refresh-failure rollback when a validate resolves',
      validate: async () => {},
      refreshError: 'Conversion Error: invalid date field format',
      messageContains: ['Conversion Error'],
    },
  ]

  it.each(rollbackRows)('$name', async (row) => {
    const published: TransformationHistory[] = []
    let refreshes = 0
    const result = await commitWithRollback(previous, next, {
      ...(row.validate === undefined ? {} : { validate: row.validate }),
      setActive: recordingSetActive(published),
      refresh: async () => {
        refreshes += 1
        if (refreshes === 1) throw new Error(row.refreshError)
      },
    })
    // The failed overlay was published, then the previous one restored and
    // re-materialized: setActive(next) → setActive(previous) → refresh twice.
    expect(published, row.name).toEqual([next, previous])
    expect(refreshes, row.name).toBe(2)
    if (row.exactMessage !== undefined) expect(result.message, row.name).toBe(row.exactMessage)
    for (const part of row.messageContains ?? []) {
      expect(result.message, row.name).toContain(part)
    }
    for (const part of row.notContains ?? []) {
      expect(result.message, row.name).not.toContain(part)
    }
    expect(result.restoreFailed, row.name).toBe(false)
    expect(result.activation, row.name).toBe('rolled-back')
  })

  const doubleFailureRows: readonly {
    readonly name: string
    readonly setActive: (
      published: TransformationHistory[],
    ) => (history: TransformationHistory) => boolean
    readonly refreshError: string
    readonly expectedPublished?: readonly TransformationHistory[]
    readonly refreshes?: number
    readonly messageContains: readonly string[]
    readonly messageNotContains?: readonly string[]
  }[] = [
    {
      name: 'attributes a double failure honestly and flags the view as unrestored',
      setActive: (published) => recordingSetActive(published),
      refreshError: '_setThrew is not defined',
      expectedPublished: [next, previous],
      // The message must name BOTH failures and must NOT make the value-only
      // claim for the opaque glue error (m4-3 carry-over b).
      messageContains: [
        'the engine or view rejected it',
        'Restoring the previous view also failed',
        'Retry',
      ],
      messageNotContains: ["the column's type rejected the value"],
    },
    {
      name: 'does not report a restored view when the restore refresh fails',
      setActive: () => () => true,
      refreshError: 'engine unavailable',
      refreshes: 2,
      messageContains: ['Restoring the previous view also failed', 'engine unavailable'],
    },
  ]

  it.each(doubleFailureRows)('$name', async (row) => {
    const published: TransformationHistory[] = []
    let refreshes = 0
    const result = await commitWithRollback(previous, next, {
      setActive: row.setActive(published),
      refresh: async () => {
        refreshes += 1
        throw new Error(row.refreshError)
      },
    })
    if (row.expectedPublished !== undefined) {
      expect(published, row.name).toEqual(row.expectedPublished)
    }
    if (row.refreshes !== undefined) expect(refreshes, row.name).toBe(row.refreshes)
    expect(result.restoreFailed, row.name).toBe(true)
    expect(result.activation, row.name).toBe('unknown')
    for (const part of row.messageContains) expect(result.message, row.name).toContain(part)
    for (const part of row.messageNotContains ?? []) {
      expect(result.message, row.name).not.toContain(part)
    }
  })

  it('runs an optional validate BEFORE publishing anything (R1-C)', async () => {
    const published: TransformationHistory[] = []
    let refreshes = 0
    let validateStarted = false
    let releaseValidate: () => void = () => {}
    const validatePending = new Promise<void>((resolve) => {
      releaseValidate = resolve
    })
    const resultPromise = commitWithRollback(previous, next, {
      validate: async () => {
        validateStarted = true
        await validatePending
      },
      setActive: recordingSetActive(published),
      refresh: async () => {
        refreshes += 1
      },
    })
    // Effect contract, not a call-order log: while validate is pending nothing
    // has been published or refreshed, so `setActive` has never been called.
    await Promise.resolve()
    expect(validateStarted).toBe(true)
    expect(published).toEqual([])
    expect(refreshes).toBe(0)

    releaseValidate()
    const result = await resultPromise
    expect(published).toEqual([next])
    expect(refreshes).toBe(1)
    expect(result).toEqual({ message: null, restoreFailed: false, activation: 'applied' })
  })

  it('refuses a rejected validate: nothing activated, no refresh, framed message (R1-C)', async () => {
    const published: TransformationHistory[] = []
    let refreshes = 0
    const result = await commitWithRollback(previous, next, {
      validate: async () => {
        throw new Error(COLUMN_TYPE_REJECTED_SUMMARY)
      },
      setActive: recordingSetActive(published),
      refresh: async () => {
        refreshes += 1
      },
    })
    // "Refused, nothing applied": the candidate history was never published and
    // the previous view never had to be re-materialized.
    expect(published).toEqual([])
    expect(refreshes).toBe(0)
    expect(result).toEqual({
      message:
        "The engine rejected this edit: the column's type rejected the value. " +
        'The previous view is unchanged.',
      restoreFailed: false,
      activation: 'refused-before-activation',
    })
  })
})

/**
 * C03b — the activation faults (S8–S11). The pre-fix code called
 * `effects.setActive(next)` outside any protection, so a throw escaped
 * `commitWithRollback` ("Never throws" was false) and the caller's generic
 * rejection net reported it as "the previous view is unchanged" with no retry.
 * These are the same injections as probes 1–5, now as assertions.
 */
describe('C03b — commit activation faults are contained and reported honestly', () => {
  const previous = emptyHistory()
  const next = appendOp(BASE, previous, {
    kind: 'cell-set',
    rowId: baseRowId(BASE.baseAnchor, 0),
    column: 'label',
    value: { kind: 'text', text: '2025-01-04' },
  }).history

  it('S8: a throwing next activation restored by the previous one resolves rolled-back (no rejection, no value claim)', async () => {
    const published: TransformationHistory[] = []
    let refreshes = 0
    const result = await commitWithRollback(previous, next, {
      // Publication happens first, then the fault: the worst honest case, the
      // new overlay may already be visible inside the provider.
      setActive: (history) => {
        published.push(history)
        if (history === next) throw new Error(VIOLENT)
        return true
      },
      refresh: async () => {
        refreshes += 1
      },
    })

    expect(published).toEqual([next, previous])
    expect(refreshes).toBe(1)
    expect(result.activation).toBe('rolled-back')
    expect(result.restoreFailed).toBe(false)
    expect(result.message).toBe(ACTIVATION_RECOVERED_MESSAGE)
    // The raw fault never reaches the user, and the value-only claim is gone.
    expect(result.message).not.toContain(VIOLENT)
    expect(result.message).not.toContain('previous view is unchanged')
    expect(result.message).toContain('The previous view has been restored.')
  })

  it('S9: a throwing previous activation resolves unknown with the retry instruction', async () => {
    const published: TransformationHistory[] = []
    let refreshes = 0
    const result = await commitWithRollback(previous, next, {
      setActive: (history) => {
        published.push(history)
        if (history === previous) throw new Error(VIOLENT)
        return true
      },
      refresh: async () => {
        refreshes += 1
        if (refreshes === 1) throw new Error('engine unavailable')
      },
    })

    // The failed view was published, the restore activation faulted: no restore
    // refresh is attempted (it could not describe a view the grid is showing).
    expect(published).toEqual([next, previous])
    expect(refreshes).toBe(1)
    expect(result.activation).toBe('unknown')
    expect(result.restoreFailed).toBe(true)
    expect(result.message).toBe(ACTIVATION_UNKNOWN_MESSAGE)
    expect(result.message).not.toContain(VIOLENT)
    expect(result.message).not.toContain('previous view is unchanged')
    expect(result.message).toContain('Retry')
  })

  it('contains a SYNCHRONOUS refresh throw (probe 3) and still reports the double failure', async () => {
    // A `refresh` implementation that throws before returning its promise is
    // the same class as one that rejects: probe 3 was already contained, and
    // the contained restore path must not regress it.
    const result = await commitWithRollback(previous, next, {
      setActive: () => true,
      refresh: () => {
        throw new Error('engine unavailable')
      },
    })
    expect(result.activation).toBe('unknown')
    expect(result.restoreFailed).toBe(true)
    expect(result.message).toContain('Restoring the previous view also failed')
    expect(result.message).toContain('Retry')
  })

  it('contains a fault in both activation steps without rejecting', async () => {
    let refreshes = 0
    const result = await commitWithRollback(previous, next, {
      setActive: () => {
        throw new Error(VIOLENT)
      },
      refresh: async () => {
        refreshes += 1
      },
    })
    expect(refreshes).toBe(0)
    expect(result.activation).toBe('unknown')
    expect(result.message).toBe(ACTIVATION_UNKNOWN_MESSAGE)
  })

  it('treats a next activation that could not publish as unknown, never applied', async () => {
    const published: TransformationHistory[] = []
    const result = await commitWithRollback(previous, next, {
      // The phase is no longer ready: `activateHistory` writes nothing and
      // reports it (S11). An unproven activation is never marketed as applied.
      setActive: () => false,
      refresh: async () => {
        published.push(next)
      },
    })
    expect(published).toEqual([])
    expect(result.activation).toBe('unknown')
    expect(result.restoreFailed).toBe(true)
    expect(result.message).toBe(ACTIVATION_UNKNOWN_MESSAGE)
  })

  it('S10: keeps the double-refresh failure distinguishable from a single one', async () => {
    let singleRefreshes = 0
    const single = await commitWithRollback(previous, next, {
      setActive: () => true,
      refresh: async () => {
        singleRefreshes += 1
        if (singleRefreshes === 1) throw new Error('engine unavailable')
      },
    })
    let doubleRefreshes = 0
    const double = await commitWithRollback(previous, next, {
      setActive: () => true,
      refresh: async () => {
        doubleRefreshes += 1
        throw new Error('engine unavailable')
      },
    })
    // Probe 5 (must stay passing): both refreshes failing is the unchanged
    // double-failure class; one refresh failure is the unchanged rolled-back
    // class. The two are distinguishable in both `activation` and copy.
    expect(singleRefreshes).toBe(2)
    expect(doubleRefreshes).toBe(2)
    expect(single.activation).toBe('rolled-back')
    expect(double.activation).toBe('unknown')
    expect(single.message).not.toContain('Restoring the previous view also failed')
    expect(double.message).toContain('Restoring the previous view also failed')
    expect(double.message).toContain('Retry')
  })

  it('pins restoreFailed === (activation === unknown) for every outcome class', async () => {
    const cases: Array<{
      readonly name: string
      readonly effects: (published: TransformationHistory[]) => CommitEffects
    }> = [
      {
        name: 'applied',
        effects: (published) => ({
          setActive: recordingSetActive(published),
          refresh: async () => {},
        }),
      },
      {
        name: 'refused',
        effects: (published) => ({
          validate: async () => {
            throw new Error(VIOLENT)
          },
          setActive: recordingSetActive(published),
          refresh: async () => {},
        }),
      },
      {
        name: 'rolled-back',
        effects: (published) => ({
          setActive: (history) => {
            published.push(history)
            if (history === next) throw new Error(VIOLENT)
            return true
          },
          refresh: async () => {},
        }),
      },
      { name: 'unknown', effects: () => ({ setActive: () => false, refresh: async () => {} }) },
    ]
    for (const entry of cases) {
      const published: TransformationHistory[] = []
      const result = await commitWithRollback(previous, next, entry.effects(published))
      expect(result.restoreFailed, entry.name).toBe(result.activation === 'unknown')
      if (result.activation === 'unknown') {
        expect(result.message, entry.name).toContain('Retry')
        expect(result.message, entry.name).not.toContain(VIOLENT)
      }
    }
  })
})

describe('COLUMN_TYPE_REJECTED_SUMMARY — one value-free summary for one failure class (R1-C)', () => {
  it('is the engineErrorSummary fallback (no drift between the two call sites)', () => {
    expect(COLUMN_TYPE_REJECTED_SUMMARY).toBe("the column's type rejected the value")
    // An empty message and the opaque mvp glue error both degrade to it.
    expect(engineErrorSummary(new Error(''))).toBe(COLUMN_TYPE_REJECTED_SUMMARY)
    expect(engineErrorSummary(new Error('_setThrew is not defined'))).toBe(
      COLUMN_TYPE_REJECTED_SUMMARY,
    )
  })
})

/**
 * ug-16 design §4.1 — base-derived profile column resolution against the
 * *current* effective schema. These pins are the resolver half; the copy and
 * the compile half live in `profile/filter-action.test.ts`.
 */
describe('resolveProfileColumn — base-derived names on the edited view (ug-16)', () => {
  const rename = (from: string, to: string) => ({ kind: 'column-rename' as const, from, to })
  const schema = (...names: string[]): { name: string; type: string }[] =>
    names.map((name) => ({ name, type: 'VARCHAR' }))

  const mixedOps: EditOp[] = [
    {
      kind: 'cell-set',
      rowId: baseRowId(BASE.baseAnchor, 0),
      column: 'label',
      value: { kind: 'string', value: 'a' },
    },
    { kind: 'column-cast', column: 'id', targetType: 'VARCHAR' },
    rename('label', 'caption'),
  ]

  const firstRename = appendOp(BASE, emptyHistory(), rename('label', 'caption'))
  const secondRename = appendOp(BASE, firstRename.history, rename('caption', 'title'))
  const undoneOne = undo(secondRename.history).history
  const undoneAll = undo(undoneOne).history
  const redone = redo(undoneAll).history

  const rows: readonly {
    readonly name: string
    readonly base: string
    readonly ops: readonly EditOp[]
    readonly effectiveSchema: readonly { readonly name: string; readonly type: string }[]
    readonly expected: ReturnType<typeof resolveProfileColumn>
    readonly activeOpsFrom?: TransformationHistory
    readonly activeOpsLength?: number
  }[] = [
    {
      name: 'resolves a name present in the effective schema as itself',
      base: 'country',
      ops: [],
      effectiveSchema: schema('id', 'country'),
      expected: { kind: 'resolved', column: 'country' },
    },
    {
      name: 'follows a single active rename and reports both names',
      base: 'country',
      ops: [rename('country', 'nation')],
      effectiveSchema: schema('id', 'nation'),
      expected: { kind: 'renamed', base: 'country', current: 'nation' },
    },
    {
      name: 'follows a chained rename in op order (a→b→c lands on c)',
      base: 'country',
      ops: [rename('country', 'nation'), rename('nation', 'homeland')],
      effectiveSchema: schema('id', 'homeland'),
      expected: { kind: 'renamed', base: 'country', current: 'homeland' },
    },
    {
      name: 'resolves a rename chain that returns to the original name as itself',
      base: 'country',
      ops: [rename('country', 'nation'), rename('nation', 'country')],
      effectiveSchema: schema('id', 'country'),
      expected: { kind: 'resolved', column: 'country' },
    },
    {
      // A future column-drop (or a chain whose end is gone) falls here: the
      // generic refusal, never a guess.
      name: 'is unresolved when neither the base name nor the chain end is in the schema',
      base: 'country',
      ops: [],
      effectiveSchema: schema('id', 'income'),
      expected: { kind: 'unresolved', base: 'country' },
    },
    {
      name: 'is unresolved when the chain end is absent from the schema (no guessing)',
      base: 'country',
      ops: [rename('country', 'nation')],
      effectiveSchema: schema('id', 'income'),
      expected: { kind: 'unresolved', base: 'country' },
    },
    {
      name: 'ignores non-rename ops and other columns’ renames (mixed columns): untouched country',
      base: 'country',
      ops: mixedOps,
      effectiveSchema: schema('id', 'country', 'caption'),
      expected: { kind: 'resolved', column: 'country' },
    },
    {
      name: 'ignores non-rename ops and other columns’ renames (mixed columns): renamed label',
      base: 'label',
      ops: mixedOps,
      effectiveSchema: schema('id', 'country', 'caption'),
      expected: { kind: 'renamed', base: 'label', current: 'caption' },
    },
    {
      name: 're-resolves per click from the active ops: cursor 2 lands on title',
      base: 'label',
      ops: activeOps(secondRename.history),
      effectiveSchema: schema('id', 'title'),
      expected: { kind: 'renamed', base: 'label', current: 'title' },
    },
    {
      // Undo one: only the first rename is active → `caption` is the current name.
      name: 're-resolves per click from the active ops: undo one lands on caption',
      base: 'label',
      ops: activeOps(undoneOne),
      effectiveSchema: schema('id', 'caption'),
      expected: { kind: 'renamed', base: 'label', current: 'caption' },
      activeOpsFrom: undoneOne,
      activeOpsLength: 1,
    },
    {
      // Undo to 0: no active op, the base name resolves as itself again.
      name: 're-resolves per click from the active ops: undo to zero resolves the base name',
      base: 'label',
      ops: activeOps(undoneAll),
      effectiveSchema: schema('id', 'label'),
      expected: { kind: 'resolved', column: 'label' },
      activeOpsFrom: undoneAll,
      activeOpsLength: 0,
    },
    {
      // Redo re-applies the chain (cursor 1 → renamed again).
      name: 're-resolves per click from the active ops: redo re-applies the chain',
      base: 'label',
      ops: activeOps(redone),
      effectiveSchema: schema('id', 'caption'),
      expected: { kind: 'renamed', base: 'label', current: 'caption' },
    },
    {
      // `label` → `caption`, but the effective schema only has the intermediate
      // spelling: nothing in the chain lands, so the answer is a generic refusal.
      name: 'treats a rename chain end that is absent from the schema as unresolved (no guessing)',
      base: 'label',
      ops: [rename('label', 'caption')],
      effectiveSchema: schema('id', 'label-x'),
      expected: { kind: 'unresolved', base: 'label' },
    },
  ]

  it.each(rows)('$name', (row) => {
    if (row.activeOpsFrom !== undefined && row.activeOpsLength !== undefined) {
      expect(activeOps(row.activeOpsFrom), row.name).toHaveLength(row.activeOpsLength)
    }
    expect(resolveProfileColumn(row.base, row.ops, row.effectiveSchema), row.name).toEqual(
      row.expected,
    )
  })
})

/**
 * WF-06 §2 — the adopted "dirty" predicate. Evaluated only on a SETTLED
 * history (`historyRef.current`), which is the gate's G6.
 *
 * The wrong alternatives are pinned as behaviour here: `entries.length` would
 * call an undone-to-zero history dirty, `cursor > 0` would call a no-op-only
 * prefix dirty, and `activeOps().length` would over-report logged no-ops.
 */
describe('hasAppliedChanges — the adopted dirty predicate (WF-06 §2)', () => {
  const applied = appendOp(BASE, emptyHistory(), {
    kind: 'column-rename',
    from: 'label',
    to: 'tag',
  })
  const undone = undo(applied.history)
  const noOp = appendOp(BASE, emptyHistory(), {
    kind: 'column-rename',
    from: 'label',
    to: 'label',
  })
  const first = appendOp(BASE, emptyHistory(), {
    kind: 'column-rename',
    from: 'label',
    to: 'tag',
  })
  const redone = redo(undo(first.history).history)
  // Undo again: the applied op is the redo tail only — clean by policy.
  const tailOnly = undo(redone.history).history
  const second = appendOp(BASE, first.history, {
    kind: 'column-rename',
    from: 'tag',
    to: 'label',
  })
  const secondChain = appendOp(BASE, first.history, {
    kind: 'column-rename',
    from: 'tag',
    to: 'caption',
  })
  // Move the cursor back one: the first op is applied, the second is tail.
  const cursor: TransformationHistory = { ...secondChain.history, cursor: 1 }
  const zero: TransformationHistory = { ...secondChain.history, cursor: 0 }
  const appliedThenNoOp = appendOp(BASE, applied.history, {
    kind: 'column-rename',
    from: 'tag',
    to: 'tag',
  })

  const rows: readonly {
    readonly name: string
    readonly history: TransformationHistory
    readonly expected: boolean
    readonly check?: () => void
  }[] = [
    {
      name: 'is clean for an empty history',
      history: emptyHistory(),
      expected: false,
    },
    {
      name: 'is dirty after one applied op',
      history: applied.history,
      expected: true,
      check: () => {
        expect(applied.entry?.outcome.status).toBe('applied')
      },
    },
    {
      // Undo back to the start: the entry survives in the buffer, but the active
      // prefix has no applied outcome — clean, not "entries.length > 0".
      name: 'is clean again after undo-to-zero',
      history: undone.history,
      expected: false,
      check: () => {
        expect(undone.history.entries.length).toBe(1)
        expect(undone.history.cursor).toBe(0)
      },
    },
    {
      name: 'is clean for a logged no-op-only history',
      history: noOp.history,
      expected: false,
      check: () => {
        expect(noOp.entry).not.toBeNull()
        expect(noOp.entry?.outcome.status).not.toBe('applied')
        expect(noOp.history.entries.length).toBe(1)
        expect(activeOps(noOp.history)).toHaveLength(1)
      },
    },
    {
      name: 'is clean for a redo tail that is not active',
      history: tailOnly,
      expected: false,
      check: () => {
        expect(tailOnly.entries.length).toBe(1)
        expect(tailOnly.cursor).toBe(0)
      },
    },
    {
      // The net effect is the base again, but two applied outcomes ran: dirty.
      name: 'stays dirty for A→B→A (the accepted over-report)',
      history: second.history,
      expected: true,
      check: () => {
        expect(second.entry?.outcome.status).toBe('applied')
      },
    },
    {
      name: 'reads only the active prefix: cursor 1 is dirty',
      history: cursor,
      expected: true,
    },
    {
      name: 'reads only the active prefix: cursor 0 is clean',
      history: zero,
      expected: false,
    },
    {
      name: 'stays dirty for a mixed [applied, no-op] prefix at cursor 2',
      history: appliedThenNoOp.history,
      expected: true,
      check: () => {
        expect(appliedThenNoOp.history.cursor).toBe(2)
        expect(appliedThenNoOp.entry?.outcome.status).not.toBe('applied')
      },
    },
  ]

  it.each(rows)('$name', (row) => {
    expect(hasAppliedChanges(row.history), row.name).toBe(row.expected)
    row.check?.()
  })
})
