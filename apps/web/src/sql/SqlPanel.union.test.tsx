// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TelemetryProvider } from '../telemetry/TelemetryContext'
import type { WebTelemetryRuntime } from '../telemetry/runtime'
import { SqlPanel } from './SqlPanel'

/**
 * R-5 / WF-O2 §7.5 — SYNTHETIC Arrow union shapes at the pane boundary.
 *
 * Component-level proof of the wiring, not of the engine: the batch below is a
 * fake whose field type is the `Union<…>` shape the engine delivers (probe
 * record §5, case 12 — arrowTypeId 14, children carrying the member types and
 * the member's bare payload as the cell value). No fixture and no engine run is
 * involved, because Parquet cannot carry a union at all. What is pinned is that
 * the pane hands the result cell the union's DECIDED live member type (and the
 * field's own type when the union does not decide one), so the value renders by
 * the scalar rules rather than a union-specific fork.
 *
 * The engine-produced union payload remains the open residual: nothing here
 * claims an engine union round trip.
 */

const h = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('../lib/engine', () => ({
  engineClient: { query: h.query },
}))

function fakeRuntime(): WebTelemetryRuntime {
  return {
    surface: 'web',
    hardOff: false,
    endpointConfigured: true,
    emit: vi.fn(),
    flush: vi.fn(async () => undefined),
    getPreference: () => 'on',
    setPreference: vi.fn(),
    isEnabledNow: () => true,
    shouldShowDisclosure: () => false,
    markDisclosureShown: vi.fn(),
    dispose: vi.fn(),
  }
}

/** The Arrow `Type` wire values the pane's crosswalk reads (§5.3). */
const ARROW_UNION = 14
const ARROW_DATE = 8
const ARROW_TIMESTAMP = 10

/** One declared union member: the name the tag would carry, and its Arrow type id. */
interface SyntheticMember {
  readonly name: string
  readonly typeId: number
}

/** A one-column result batch whose field carries the synthetic union type. */
function unionResult(members: readonly SyntheticMember[], cell: unknown) {
  const column = { get: () => cell }
  return {
    batch: {
      numRows: 1,
      numCols: 1,
      getChildAt: () => column,
      schema: {
        fields: [
          {
            name: 'u',
            type: {
              typeId: ARROW_UNION,
              children: members.map((member) => ({
                name: member.name,
                type: { typeId: member.typeId },
              })),
            },
          },
        ],
      },
    },
    hasMore: false,
  }
}

function renderPanel() {
  return render(
    <TelemetryProvider runtime={fakeRuntime()}>
      <SqlPanel tableId="t1" runRequest={null} claimRequest={() => true} />
    </TelemetryProvider>,
  )
}

async function runAndReadCell(): Promise<string> {
  renderPanel()
  fireEvent.change(screen.getByTestId('sql-input'), {
    target: { value: 'SELECT union_value(a := DATE \'2024-02-29\') AS u FROM "assay_t1"' },
  })
  fireEvent.click(screen.getByTestId('sql-run'))
  const cell = await screen.findByTestId('sql-result-cell')
  return cell.textContent ?? ''
}

afterEach(cleanup)
beforeEach(() => {
  h.query.mockReset()
})

describe('SQL result pane — SYNTHETIC union member rendering (R-5 §7.5)', () => {
  it('renders a single-member union value by its member type (the scalar DATE text)', async () => {
    // The measured engine narrowing: `UNION(a DATE, b TIMESTAMP)` carrying a
    // member-`a` value arrives declared `UNION(a DATE)` with a ms payload.
    h.query.mockResolvedValue(unionResult([{ name: 'a', typeId: ARROW_DATE }], 1709164800000))
    expect(await runAndReadCell()).toBe('2024-02-29')
  })

  it('keeps an undecided (two-member) union raw — no member is guessed from the payload', async () => {
    // Both members are temporal, so guessing one would render a plausible but
    // wrong instant. The delivered union carries no tag to choose with, so the
    // pane shows the raw payload.
    h.query.mockResolvedValue(
      unionResult(
        [
          { name: 'a', typeId: ARROW_TIMESTAMP },
          { name: 'b', typeId: ARROW_TIMESTAMP },
        ],
        1709214312123.4568,
      ),
    )
    const cell = await runAndReadCell()
    expect(cell).toBe('1709214312123.4568')
    expect(cell).not.toContain('2024-02-29')
  })
})
