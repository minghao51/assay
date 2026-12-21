// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TelemetryProvider } from '../telemetry/TelemetryContext'
import type { WebTelemetryRuntime } from '../telemetry/runtime'
import { ExportDialog } from './ExportDialog'
import type { ExportDialogProps } from './ExportDialog'
import { fakeRuntime } from '../testing/fake-runtime'

function renderDialog(
  runtime: WebTelemetryRuntime,
  overrides: Partial<ExportDialogProps> = {},
): ExportDialogProps {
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
  render(
    <TelemetryProvider runtime={runtime}>
      <ExportDialog {...props} />
    </TelemetryProvider>,
  )
  return props
}

afterEach(cleanup)

const EMIT_ROWS: readonly {
  readonly name: string
  readonly overrides: Partial<ExportDialogProps>
  readonly expected: { readonly outcome: string; readonly row_count_bucket: string }
}[] = [
  {
    name: 'success',
    overrides: {},
    expected: { outcome: 'success', row_count_bucket: '1_1k' },
  },
  {
    name: 'cancelled',
    overrides: { requestDestination: vi.fn(async () => null) },
    expected: { outcome: 'cancelled', row_count_bucket: 'zero' },
  },
  {
    name: 'refused',
    overrides: { requestDestination: vi.fn(async () => ({ via: 'refused-source' }) as const) },
    expected: { outcome: 'refused', row_count_bucket: 'zero' },
  },
  {
    name: 'error',
    overrides: {
      runEngineExport: vi.fn(async () => {
        throw new Error('engine down')
      }) as unknown as ExportDialogProps['runEngineExport'],
    },
    expected: { outcome: 'error', row_count_bucket: 'zero' },
  },
]

describe('ExportDialog telemetry — export_run (design §2/Appendix C)', () => {
  it.each(EMIT_ROWS)(
    'emits $name with the target format and a row bucket',
    async ({ overrides, expected }) => {
      const runtime = fakeRuntime()
      renderDialog(runtime, overrides)
      fireEvent.click(screen.getByTestId('export-confirm'))
      await waitFor(() => {
        expect(runtime.emit).toHaveBeenCalledWith('export_run', {
          target_format: 'parquet',
          row_count_bucket: expected.row_count_bucket,
          outcome: expected.outcome,
        })
      })
    },
  )
})
