// SPDX-License-Identifier: AGPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { EngineExportResult } from '@assay/engine-duckdb'
import { ExportDialog } from './ExportDialog'
import type { ExportDialogProps } from './ExportDialog'

afterEach(cleanup)

function renderDialog(overrides: Partial<ExportDialogProps> = {}) {
  const props: ExportDialogProps = {
    rowCount: 6,
    activeOperationCount: 0,
    viewFiltered: false,
    viewSorted: false,
    runEngineExport: vi.fn(async (format) => ({
      path: `assay-exports/assay-export-1.${format}`,
      format,
      rowCount: 6,
      bytes: 1536,
    })),
    requestDestination: vi.fn(async () => ({ via: 'download' }) as const),
    writeCopy: vi.fn(async () => 'download' as const),
    onClose: vi.fn(),
    ...overrides,
  }
  render(<ExportDialog {...props} />)
  return props
}

const STAGED_ROWS: readonly {
  readonly name: string
  readonly activeOperationCount: number
  readonly want: string | null
}[] = [
  { name: 'no staged operations', activeOperationCount: 0, want: null },
  {
    name: 'one staged operation',
    activeOperationCount: 1,
    want: 'Includes 1 staged change — review in History',
  },
  {
    name: 'multiple staged operations',
    activeOperationCount: 7,
    want: 'Includes 7 staged changes — review in History',
  },
]

describe('ExportDialog — copy-vs-rewrite wording (ADR 0012)', () => {
  it('says it writes a new file and that the opened file is not changed', () => {
    renderDialog()
    const notice = screen.getByTestId('export-copy-notice')
    expect(notice.textContent).toContain('new file')
    expect(notice.textContent).toContain('The opened file is not changed')
    expect(document.body.textContent ?? '').not.toMatch(/overwrit|in place|in-place/i)
  })

  it.each(STAGED_ROWS)('staged-operation line: $name', ({ activeOperationCount, want }) => {
    renderDialog({ activeOperationCount })
    if (want === null) {
      expect(screen.queryByTestId('export-staged-count')).toBeNull()
    } else {
      expect(screen.getByTestId('export-staged-count').textContent).toBe(want)
    }
  })

  it('describes the current edited view using the engine-backed row count', () => {
    renderDialog({ rowCount: 6 })
    expect(screen.getByTestId('export-view-rows').textContent).toBe('6 rows')
  })

  it('states honestly that the engine exposes no user-adjustable options', () => {
    renderDialog()
    expect(screen.getByTestId('export-options-note').textContent).toContain(
      'no user-adjustable options',
    )
  })
})

const SUBSET_ROWS: readonly {
  readonly name: string
  readonly viewFiltered: boolean
  readonly viewSorted: boolean
  readonly testId: 'export-view-note' | 'export-filtered-note'
  readonly includes: readonly string[]
  readonly excludes: readonly RegExp[]
  readonly expectNoSubsetNote: boolean
}[] = [
  {
    name: 'plain view',
    viewFiltered: false,
    viewSorted: false,
    testId: 'export-view-note',
    // The plain-view note pins the whole edited dataset claim once; a second
    // 'filters not applied' assertion would be implied by the first.
    includes: ['Whole edited dataset — filters not applied', 'All 5 rows', 'natural order'],
    excludes: [],
    expectNoSubsetNote: true,
  },
  {
    name: 'filter-only view',
    viewFiltered: true,
    viewSorted: false,
    testId: 'export-filtered-note',
    includes: ['filtered subset', 'contains every row', 'filters'],
    // Filter-only: no claim about sorting.
    excludes: [/sort/i],
    expectNoSubsetNote: false,
  },
  {
    name: 'sort-only view',
    viewFiltered: false,
    viewSorted: true,
    testId: 'export-filtered-note',
    // Round-2 pin: a sort-only view used to claim a "filtered/sorted
    // subset" and refer to active filters that do not exist.
    includes: ['sorted', 'not applied to the copy', 'contains every row'],
    excludes: [/filter/i],
    expectNoSubsetNote: false,
  },
  {
    name: 'filtered and sorted view',
    viewFiltered: true,
    viewSorted: true,
    testId: 'export-filtered-note',
    includes: ['filtered/sorted subset', 'contains every row'],
    excludes: [],
    expectNoSubsetNote: false,
  },
]

describe('ExportDialog — view-state copy describes filters and sorting separately (m4-5 fix round 2)', () => {
  it.each(SUBSET_ROWS)(
    'describes the $name accurately without conflation',
    ({ viewFiltered, viewSorted, testId, includes, excludes, expectNoSubsetNote }) => {
      // The grid may show a filtered subset while the export holds every row;
      // the dialog must never let the two be conflated (m4-5 review finding).
      renderDialog({ rowCount: 5, viewFiltered, viewSorted })
      expect(screen.getByTestId('export-view-rows').textContent).toBe('5 rows')
      const note = screen.getByTestId(testId).textContent ?? ''
      for (const expected of includes) expect(note).toContain(expected)
      for (const pattern of excludes) expect(note).not.toMatch(pattern)
      if (expectNoSubsetNote) expect(screen.queryByTestId('export-filtered-note')).toBeNull()
    },
  )
})

const REOPEN_ROWS: readonly {
  readonly name: string
  readonly format: 'csv' | 'arrow'
  readonly includes: readonly string[]
  readonly excludes: readonly string[]
}[] = [
  {
    name: 'csv (re-openable)',
    format: 'csv',
    includes: ['Open a data file', 'choose the file you wrote'],
    excludes: [],
  },
  {
    name: 'arrow (interchange stream)',
    format: 'arrow',
    includes: ['interchange format for other tools', '.parquet, .csv, .jsonl and .json'],
    excludes: ['Open a data file', 'choose the file you wrote'],
  },
]

const FAILURE_ROWS: readonly {
  readonly name: string
  readonly failing: 'writeCopy' | 'runEngineExport'
  readonly detail: string
}[] = [
  {
    name: 'scratch/save failure',
    failing: 'writeCopy',
    detail: 'scratch entry missing',
  },
  {
    // The helper now aborts and re-throws the ORIGINAL failure; this pins the
    // surface half of the matrix — no result line, no "saved" claim, controls
    // usable again.
    name: 'B03 writable write/close failure',
    failing: 'writeCopy',
    detail: 'the writable could not be closed',
  },
  {
    name: 'engine export rejection',
    failing: 'runEngineExport',
    detail: 'COPY failed',
  },
]

describe('ExportDialog — format selection state machine', () => {
  it('defaults to Parquet and passes the chosen format to the engine', async () => {
    const props = renderDialog()
    expect((screen.getByTestId('export-format-parquet') as HTMLInputElement).checked).toBe(true)

    fireEvent.click(screen.getByTestId('export-format-csv'))
    expect((screen.getByTestId('export-format-csv') as HTMLInputElement).checked).toBe(true)
    expect(screen.getByTestId('export-format-description').textContent).toContain('apostrophe')

    fireEvent.click(screen.getByTestId('export-confirm'))
    await screen.findByTestId('export-result')
    expect(props.runEngineExport).toHaveBeenCalledWith('csv')
    expect(props.requestDestination).toHaveBeenCalledWith('csv')
    expect(props.writeCopy).toHaveBeenCalledTimes(1)
  })

  it('reports the engine numbers — format, rows, and size — for the copy', async () => {
    renderDialog()
    fireEvent.click(screen.getByTestId('export-format-csv'))
    fireEvent.click(screen.getByTestId('export-confirm'))
    const result = await screen.findByTestId('export-result')
    expect(result.textContent).toBe(
      'Exported 6 rows as CSV (1.5 KB) — your browser is downloading it as a new file. The opened file is unchanged.',
    )
    expect(screen.getByTestId('export-reopen-hint')).toBeTruthy()
  })

  it.each(REOPEN_ROWS)(
    'renders the re-open hint for $name honestly',
    async ({ format, includes, excludes }) => {
      renderDialog()
      fireEvent.click(screen.getByTestId(`export-format-${format}`))
      fireEvent.click(screen.getByTestId('export-confirm'))
      const hint = await screen.findByTestId('export-reopen-hint')
      for (const expected of includes) expect(hint.textContent).toContain(expected)
      for (const unexpected of excludes) expect(hint.textContent).not.toContain(unexpected)
    },
  )
})

describe('ExportDialog — cancel and failure paths leave the app usable', () => {
  it('reports cancellation and never runs the engine when the save picker is dismissed', async () => {
    const props = renderDialog({
      requestDestination: vi.fn(async () => null),
    })
    fireEvent.click(screen.getByTestId('export-confirm'))
    const cancelled = await screen.findByTestId('export-cancelled')
    expect(cancelled.textContent).toContain('no new file was written')
    expect(props.runEngineExport).not.toHaveBeenCalled()
    expect((screen.getByTestId('export-confirm') as HTMLButtonElement).disabled).toBe(false)
  })

  it.each(FAILURE_ROWS)(
    'surfaces $name readably and keeps the controls usable',
    async ({ failing, detail }) => {
      const overrides: Partial<ExportDialogProps> =
        failing === 'writeCopy'
          ? {
              writeCopy: vi.fn(async () => {
                throw new Error(detail)
              }),
            }
          : {
              runEngineExport: vi.fn(async () => {
                throw new Error(detail)
              }),
            }
      renderDialog(overrides)
      fireEvent.click(screen.getByTestId('export-confirm'))
      const error = await screen.findByTestId('export-error')
      expect(error.textContent).toContain(`Export failed: ${detail}`)
      expect(error.textContent).toContain('the opened file is unchanged')
      expect(screen.queryByTestId('export-result')).toBeNull()
      expect(screen.queryByTestId('export-reopen-hint')).toBeNull()
      expect((screen.getByTestId('export-confirm') as HTMLButtonElement).disabled).toBe(false)
    },
  )
})

describe('ExportDialog — same-source refusal (m4-5 fix round)', () => {
  it('refuses before any engine work when the destination is the opened source', async () => {
    const props = renderDialog({
      requestDestination: vi.fn(async () => ({ via: 'refused-source' }) as const),
    })
    fireEvent.click(screen.getByTestId('export-confirm'))
    const refused = await screen.findByTestId('export-refused')
    expect(refused.textContent).toContain('That is the opened file')
    expect(refused.textContent).toContain('would change the source')
    expect(refused.textContent).toContain('Choose a different name or location')
    expect(refused.textContent).toContain('Nothing was written')
    // Refusal precedes engine work and byte writes: no export op, no copy.
    expect(props.runEngineExport).not.toHaveBeenCalled()
    expect(props.writeCopy).not.toHaveBeenCalled()
    // The dialog stays usable — the user can pick a different destination.
    expect((screen.getByTestId('export-confirm') as HTMLButtonElement).disabled).toBe(false)
    expect(document.body.textContent ?? '').not.toMatch(/overwrit|in place|in-place/i)
  })

  it('renders no refusal when the destination is a different file', async () => {
    renderDialog()
    fireEvent.click(screen.getByTestId('export-confirm'))
    await screen.findByTestId('export-result')
    expect(screen.queryByTestId('export-refused')).toBeNull()
  })
})

describe('ExportDialog — closing', () => {
  it('invokes onClose', () => {
    const props = renderDialog()
    fireEvent.click(screen.getByTestId('export-close'))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})

describe('ExportDialog — Escape during an in-flight export (au3-9/S6)', () => {
  it('ignores Escape while working, lets the export finish, and shows the result line', async () => {
    // Deferred engine call: the dialog stays in `working` while Escape is
    // pressed, exactly the audit drill (Escape used to unmount the dialog
    // while the in-flight run() kept writing the export).
    let settleExport: (result: EngineExportResult) => void = () => {}
    const runEngineExport = vi.fn(
      () =>
        new Promise<EngineExportResult>((resolve) => {
          settleExport = resolve
        }),
    )
    const props = renderDialog({ runEngineExport })

    fireEvent.click(screen.getByTestId('export-confirm'))
    // Wait until the engine call is actually in flight (past the save picker).
    await waitFor(() => {
      expect(runEngineExport).toHaveBeenCalledTimes(1)
    })
    expect(screen.getByTestId('export-progress')).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })

    // Escape was ignored: the dialog is still mounted and was not closed.
    expect(props.onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('export-dialog')).toBeTruthy()

    // The in-flight export still settles, the byte write still runs, and the
    // result line becomes visible.
    settleExport({
      path: 'assay-exports/assay-export-1.parquet',
      format: 'parquet',
      rowCount: 6,
      bytes: 1536,
    })
    const result = await screen.findByTestId('export-result')
    expect(result.textContent).toContain('Exported 6 rows as Parquet')
    expect(props.writeCopy).toHaveBeenCalledTimes(1)
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('still closes immediately on Escape when no export is running', () => {
    const props = renderDialog()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})
