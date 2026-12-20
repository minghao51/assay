// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContractV1 } from '@assay/contracts'
import type { ValidationReport, ValidationReportRow } from './report-model'
import { buildStarterContract } from './starter-contract'
import { filterReplacementCopy, ValidationPanel } from './ValidationPanel'
import type { ContractState, ValidationPanelProps, ValidationRunState } from './ValidationPanel'

/**
 * ug-20 component pins:
 * - the validation zero state offers a starter-contract download built from
 *   the open schema, disabled with no schema, absent in every non-none
 *   contract state, and delivered as a new file through the injected seam;
 * - an ENABLED "Show only failing rows" control discloses that it replaces
 *   the active filters (singular/plural), absent at 0 and absent on the
 *   disabled partial/not-expressible variants.
 */

const COLUMNS = [
  { name: 'order_id', type: 'BIGINT' },
  { name: 'region', type: 'VARCHAR' },
]

const CONTRACT: ContractV1 = {
  format: 'v1',
  metadata: { name: 'orders-basic', version: 1 },
  columns: [{ name: 'order_id', type: 'BIGINT' }],
  dataset: { minRows: 1 },
}

function row(
  ruleId: string,
  filter: ValidationReportRow['filter'],
  column = 'order_id',
): ValidationReportRow {
  return {
    ruleId,
    column,
    kind: 'required',
    label: 'Required (no NULLs)',
    failCount: 1,
    failPercent: 14,
    failing: true,
    outcome: 'row-samples',
    samples: [],
    samplesComplete: filter.kind !== 'partial',
    filter,
  }
}

function report(): ValidationReport {
  return {
    valid: false,
    rowCount: 7,
    rows: [
      row('columns[0].required', { kind: 'ready', predicate: 'IS NULL' }),
      row('columns[1].required', { kind: 'ready', predicate: 'IS NULL' }, 'region'),
      row('columns[0].unique', {
        kind: 'partial',
        samplesReturned: 100,
        failCount: 110,
      }),
      row('columns[0].min-distinct-share', { kind: 'not-expressible' }),
    ],
  }
}

interface Overrides {
  readonly contractState?: ContractState
  readonly runState?: ValidationRunState
  readonly datasetColumns?: readonly { readonly name: string; readonly type: string }[]
  readonly activeFilterCount?: number
  readonly deliverStarterContract?: ValidationPanelProps['deliverStarterContract']
  readonly filterError?: string | null
  readonly filterRecovery?: ValidationPanelProps['filterRecovery']
  readonly onFilterRecover?: ValidationPanelProps['onFilterRecover']
  readonly onLoadDemoContract?: ValidationPanelProps['onLoadDemoContract']
}

function renderPanel(overrides: Overrides = {}): void {
  const contractState = overrides.contractState ?? { kind: 'none' }
  const runState = overrides.runState ?? { kind: 'idle' }
  render(
    <ValidationPanel
      contractState={contractState}
      runState={runState}
      stale={false}
      jumpError={null}
      filterError={overrides.filterError ?? null}
      filterRecovery={overrides.filterRecovery ?? null}
      onFilterRecover={overrides.onFilterRecover}
      datasetColumns={overrides.datasetColumns ?? COLUMNS}
      activeFilterCount={overrides.activeFilterCount ?? 0}
      onContractFile={() => {}}
      onLoadDemoContract={overrides.onLoadDemoContract}
      onValidate={() => {}}
      onCancelValidate={() => {}}
      onJumpToSample={() => {}}
      onFilterToFailures={() => {}}
      requestReportDestination={async () => null}
      deliverReportCopy={async () => 'download'}
      deliverStarterContract={overrides.deliverStarterContract}
    />,
  )
}

afterEach(cleanup)

describe('starter contract zero state', () => {
  it('builds and delivers exactly the canonical starter through the injected seam', () => {
    const deliver = vi.fn()
    renderPanel({ deliverStarterContract: deliver })

    const button = screen.getByTestId('validation-starter-contract')
    expect((button as HTMLButtonElement).disabled).toBe(false)
    expect(button.textContent).toBe('Download a starter contract')
    expect(screen.getByTestId('validation-contract-none')).toBeTruthy()
    expect(
      screen.getByText('A starter contract is a starting point — edit it before validating.'),
    ).toBeTruthy()
    expect(screen.queryByTestId('validation-starter-contract-status')).toBeNull()

    fireEvent.click(button)

    const built = buildStarterContract(COLUMNS)
    if (built === null) throw new Error('starter contract was not built')
    expect(deliver).toHaveBeenCalledTimes(1)
    const [bytes, fileName] = deliver.mock.calls[0] as [Uint8Array<ArrayBuffer>, string]
    expect(fileName).toBe('assay-starter-contract.yaml')
    expect(new TextDecoder().decode(bytes)).toBe(built.text)
    expect(screen.getByTestId('validation-starter-contract-status').textContent).toBe(
      'Starter contract downloaded — edit it, then open it here.',
    )
    expect(screen.getByTestId('validation-starter-contract-status').getAttribute('role')).toBe(
      'status',
    )
  })

  it('disables the starter download when the open schema is unavailable', () => {
    const deliver = vi.fn()
    renderPanel({ datasetColumns: [], deliverStarterContract: deliver })
    const button = screen.getByTestId('validation-starter-contract')
    expect((button as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(button)
    expect(deliver).not.toHaveBeenCalled()
    expect(screen.queryByTestId('validation-starter-contract-status')).toBeNull()
  })

  it.each<[string, ContractState]>([
    ['loaded', { kind: 'loaded', contract: CONTRACT }],
    [
      'parse-error',
      {
        kind: 'parse-error',
        errors: [{ code: 'wrong-type', message: 'bad', path: 'document', line: 1, column: 1 }],
      },
    ],
    ['too-large', { kind: 'too-large' }],
    ['read-failed', { kind: 'read-failed', message: 'gone' }],
  ])('is absent in the %s contract state', (_label, contractState) => {
    renderPanel({ contractState })
    expect(screen.queryByTestId('validation-starter-contract')).toBeNull()
    expect(screen.queryByTestId('validation-starter-contract-status')).toBeNull()
  })

  it('retires the downloaded status when a contract is loaded', () => {
    const deliver = vi.fn()
    const view = render(
      <ValidationPanel
        contractState={{ kind: 'none' }}
        runState={{ kind: 'idle' }}
        stale={false}
        jumpError={null}
        filterError={null}
        datasetColumns={COLUMNS}
        activeFilterCount={0}
        onContractFile={() => {}}
        onValidate={() => {}}
        onCancelValidate={() => {}}
        onJumpToSample={() => {}}
        onFilterToFailures={() => {}}
        requestReportDestination={async () => null}
        deliverReportCopy={async () => 'download'}
        deliverStarterContract={deliver}
      />,
    )
    fireEvent.click(screen.getByTestId('validation-starter-contract'))
    expect(screen.getByTestId('validation-starter-contract-status')).toBeTruthy()

    view.rerender(
      <ValidationPanel
        contractState={{ kind: 'loaded', contract: CONTRACT }}
        runState={{ kind: 'idle' }}
        stale={false}
        jumpError={null}
        filterError={null}
        datasetColumns={COLUMNS}
        activeFilterCount={0}
        onContractFile={() => {}}
        onValidate={() => {}}
        onCancelValidate={() => {}}
        onJumpToSample={() => {}}
        onFilterToFailures={() => {}}
        requestReportDestination={async () => null}
        deliverReportCopy={async () => 'download'}
        deliverStarterContract={deliver}
      />,
    )
    expect(screen.queryByTestId('validation-starter-contract')).toBeNull()
    expect(screen.queryByTestId('validation-starter-contract-status')).toBeNull()
  })

  it('clears the downloaded status when a new dataset opens with the same schema', () => {
    const deliver = vi.fn()
    const panel = (contractState: ContractState) => (
      <ValidationPanel
        contractState={contractState}
        runState={{ kind: 'idle' }}
        stale={false}
        jumpError={null}
        filterError={null}
        datasetColumns={COLUMNS}
        activeFilterCount={0}
        onContractFile={() => {}}
        onValidate={() => {}}
        onCancelValidate={() => {}}
        onJumpToSample={() => {}}
        onFilterToFailures={() => {}}
        requestReportDestination={async () => null}
        deliverReportCopy={async () => 'download'}
        deliverStarterContract={deliver}
      />
    )
    const view = render(panel({ kind: 'none' }))
    fireEvent.click(screen.getByTestId('validation-starter-contract'))
    expect(screen.getByTestId('validation-starter-contract-status').textContent).toBe(
      'Starter contract downloaded — edit it, then open it here.',
    )

    // A dataset swap with an identical schema reuses the SAME `datasetColumns`
    // reference (useStableColumns), but the session reset installs a fresh
    // `none` contract state; the old download line must not describe the new
    // file.
    view.rerender(panel({ kind: 'none' }))
    expect(screen.queryByTestId('validation-starter-contract-status')).toBeNull()
  })

  it('reports a value-free failure status when delivery throws, never success', () => {
    const deliver = vi.fn(() => {
      throw new Error('the browser refused the download')
    })
    renderPanel({ deliverStarterContract: deliver })
    fireEvent.click(screen.getByTestId('validation-starter-contract'))

    expect(deliver).toHaveBeenCalledTimes(1)
    const status = screen.getByTestId('validation-starter-contract-status')
    expect(status.getAttribute('role')).toBe('status')
    expect(status.textContent).toBe('The starter contract could not be saved. Nothing was written.')
    expect(status.textContent).not.toContain('downloaded')
    expect(status.textContent).not.toContain('the browser refused')
  })
})

describe('filter-replacement disclosure', () => {
  function renderVerdict(activeFilterCount: number): void {
    renderPanel({
      contractState: { kind: 'loaded', contract: CONTRACT },
      runState: { kind: 'verdict', report: report(), revision: 0 },
      activeFilterCount,
    })
  }

  it('is absent when no filters are active', () => {
    renderVerdict(0)
    expect(screen.queryByTestId('validation-filter-replacement')).toBeNull()
    expect(screen.getAllByTestId('validation-filter-failures')).toHaveLength(4)
  })

  it('states the singular replacement on every enabled control at 1', () => {
    renderVerdict(1)
    const notes = screen.getAllByTestId('validation-filter-replacement')
    expect(notes).toHaveLength(2)
    for (const note of notes) {
      expect(note.textContent).toBe('Replaces the current 1 filter')
      expect(note.getAttribute('role')).toBe('note')
    }
  })

  it('states the plural replacement on every enabled control at 2', () => {
    renderVerdict(2)
    const notes = screen.getAllByTestId('validation-filter-replacement')
    expect(notes).toHaveLength(2)
    for (const note of notes) {
      expect(note.textContent).toBe('Replaces the current 2 filters')
    }
    // The disabled partial/not-expressible variants never carry the note.
    const controls = screen.getAllByTestId('validation-filter-failures')
    expect(controls.filter((control) => (control as HTMLButtonElement).disabled)).toHaveLength(2)
    expect(filterReplacementCopy(1)).toBe('Replaces the current 1 filter')
    expect(filterReplacementCopy(2)).toBe('Replaces the current 2 filters')
  })

  it('keeps every enabled control accessible name unchanged while the note is present', () => {
    renderVerdict(2)
    const controls = screen.getAllByTestId('validation-filter-failures') as HTMLButtonElement[]
    const enabled = controls.filter((control) => !control.disabled)
    const notes = screen.getAllByTestId('validation-filter-replacement')
    expect(enabled).toHaveLength(2)
    expect(notes).toHaveLength(2)

    // The exact-name query must still find EVERY control, including both
    // enabled ones. If the note were nested inside an enabled button, that
    // button's accessible name would become "Show only failing rowsReplaces…"
    // and this query would silently shrink to the two disabled variants.
    const named = screen.getAllByRole('button', { name: 'Show only failing rows' })
    expect(named).toHaveLength(controls.length)
    for (const button of enabled) {
      expect(named).toContain(button)
      expect(button.textContent).toBe('Show only failing rows')
      for (const note of notes) {
        expect(button.contains(note)).toBe(false)
      }
    }
  })
})

describe('EW-02D — the validation intro names the whole-edited-dataset scope', () => {
  it('ends the intro paragraph with the appended scope sentence, as a literal', () => {
    renderPanel()
    const intro = screen.getByTestId('validation-intro')
    // The FULL textContent ends with the accepted EW-02D sentence (literal —
    // no constant is imported from the component).
    expect(
      intro.textContent?.endsWith(
        'Whole edited dataset — filters not applied. Sorting is not applied.',
      ),
    ).toBe(true)
  })
})

/**
 * C02 parity / A3 (spec §3/§4): the panel renders the failed apply's ONE
 * recovery control beside its existing alert, using the filter bar's exact
 * elements and classes — no new CSS, no new live region, sentence unchanged.
 * The panel only reports the kind; the session hook dispatches it.
 */
describe('C02 parity — the recovery control beside the filter alert', () => {
  const RELOAD =
    'The filters were applied, but the grid could not be reloaded. Retry to reload the view.'
  const RESTORE =
    'The filter could not be applied and the previous filters could not be restored. The filters now in effect are unknown: clear the filters or re-apply one to recover.'

  // The filter feedback lives inside the verdict body (a verdict + a loaded
  // contract), which is where a "Show only failing rows" apply can fail.
  const VERDICT = {
    contractState: { kind: 'loaded', contract: CONTRACT } as ContractState,
    runState: { kind: 'verdict', report: report(), revision: 0 } as ValidationRunState,
  }

  it('renders exactly one Retry button for a retry recovery and reports the kind', () => {
    const onFilterRecover = vi.fn()
    renderPanel({
      ...VERDICT,
      filterError: RELOAD,
      filterRecovery: { kind: 'retry' },
      onFilterRecover,
    })

    const retries = screen.getAllByRole('button', { name: 'Retry' })
    expect(retries).toHaveLength(1)
    const retry = retries[0] as HTMLButtonElement
    expect(retry.tagName).toBe('BUTTON')
    expect(retry.getAttribute('type')).toBe('button')
    expect(retry.className).toBe('filter-error-retry')
    expect(screen.getByTestId('validation-filter-error').textContent).toBe(RELOAD)
    expect(screen.getByTestId('validation-filter-error').getAttribute('role')).toBe('alert')
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()

    fireEvent.click(retry)
    expect(onFilterRecover).toHaveBeenCalledTimes(1)
    expect(onFilterRecover).toHaveBeenCalledWith({ kind: 'retry' })
  })

  it('renders Clear filters for a clear recovery and reports the kind', () => {
    const onFilterRecover = vi.fn()
    renderPanel({
      ...VERDICT,
      filterError: RESTORE,
      filterRecovery: { kind: 'clear' },
      onFilterRecover,
    })

    const clear = screen.getByRole('button', { name: 'Clear filters' }) as HTMLButtonElement
    expect(clear.getAttribute('type')).toBe('button')
    expect(clear.className).toBe('filter-error-clear')
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(screen.getByTestId('validation-filter-error').textContent).toBe(RESTORE)
    expect(screen.getByTestId('validation-filter-error').getAttribute('role')).toBe('alert')

    fireEvent.click(clear)
    expect(onFilterRecover).toHaveBeenCalledTimes(1)
    expect(onFilterRecover).toHaveBeenCalledWith({ kind: 'clear' })
  })

  it('renders no recovery control when the phase offers none, alert unchanged', () => {
    const onFilterRecover = vi.fn()
    renderPanel({ ...VERDICT, filterError: RELOAD, filterRecovery: null, onFilterRecover })

    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()
    expect(screen.getByTestId('validation-filter-error').textContent).toBe(RELOAD)
    expect(onFilterRecover).not.toHaveBeenCalled()
  })
})

/**
 * ADR 0056 — the built-in demo scenario follow-up. The panel only renders the
 * button in its contract-none zero state and only when App passed the handler
 * (which it does only while the matching scenario context is active). Loading
 * the demo contract is not validating: nothing here calls onValidate.
 */
describe('demo scenario follow-up — contract zero state', () => {
  it('renders the explicit demo button and helper only when a handler is supplied', () => {
    const onLoad = vi.fn()
    renderPanel({ onLoadDemoContract: onLoad })

    expect(screen.getByTestId('validation-contract-none')).toBeTruthy()
    const button = screen.getByTestId('validation-load-demo-contract')
    expect(button.textContent).toBe('Load demo contract')
    expect(screen.getByTestId('validation-demo-contract-helper').textContent).toContain(
      'bundled synthetic contract',
    )
    fireEvent.click(button)
    expect(onLoad).toHaveBeenCalledTimes(1)
    // The existing starter-contract control is untouched beside it.
    expect(screen.getByTestId('validation-starter-contract').textContent).toBe(
      'Download a starter contract',
    )
  })

  it('omits the demo button when no handler is supplied', () => {
    renderPanel()
    expect(screen.queryByTestId('validation-demo-contract')).toBeNull()
    expect(screen.queryByTestId('validation-load-demo-contract')).toBeNull()
  })

  it('omits the demo button outside the contract-none zero state', () => {
    renderPanel({
      contractState: { kind: 'loaded', contract: CONTRACT },
      onLoadDemoContract: vi.fn(),
    })
    expect(screen.getByTestId('validation-contract-info')).toBeTruthy()
    expect(screen.queryByTestId('validation-load-demo-contract')).toBeNull()
    expect(screen.queryByTestId('validation-demo-contract-helper')).toBeNull()
  })
})
