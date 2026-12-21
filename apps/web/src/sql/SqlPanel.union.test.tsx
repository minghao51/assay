// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TelemetryProvider } from '../telemetry/TelemetryContext'
import { SqlPanel } from './SqlPanel'
import { fakeRuntime } from '../testing/fake-runtime'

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

/** The Arrow `Type` wire values the pane's crosswalk reads (§5.3). */
const ARROW_UNION = 14
const ARROW_DATE = 8
const ARROW_TIMESTAMP = 10

/** One declared union member: the name the tag would carry, its Arrow type id, and its declared unit. */
interface SyntheticMember {
  readonly name: string
  readonly typeId: number
  /** `TimeUnit` for a temporal member (`0` second … `3` nanosecond). */
  readonly unit?: number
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
                type: { typeId: member.typeId, unit: member.unit ?? null },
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
    // wrong instant: member `a` (TIMESTAMP, µs) would decode the same payload
    // to a different instant than `b` (TIMESTAMP_NS, always raw). The
    // delivered union carries no tag to choose with, so the pane shows the raw
    // payload.
    //
    // The members carry their units deliberately: with no `unit` the field
    // would parse as no type at all, and the raw render would prove nothing
    // about the two-member rule. Declared like this the field really is
    // `UNION("a" TIMESTAMP, "b" TIMESTAMP_NS)` and the pane is forced through
    // the multi-member branch — which must still render raw.
    const members = [
      { name: 'a', typeId: ARROW_TIMESTAMP, unit: 2 },
      { name: 'b', typeId: ARROW_TIMESTAMP, unit: 3 },
    ]

    // The delivered ns-range payload: raw, character for character.
    h.query.mockResolvedValue(unionResult(members, 1709214312123.4568))
    const nsCell = await runAndReadCell()
    expect(nsCell).toBe('1709214312123.4568')
    expect(nsCell).not.toContain('2024-02-29')

    // `1709214312123.456` is the exact ms float a µs TIMESTAMP cell carries:
    // member `a` WOULD decode it to a plausible instant
    // (`2024-02-29T13:45:12.123456Z`), so this payload is what proves the pane
    // guessed no member — an undecided union stays raw even when its first
    // member could render the value.
    cleanup()
    h.query.mockResolvedValue(unionResult(members, 1709214312123.456))
    const microsCell = await runAndReadCell()
    expect(microsCell).toBe('1709214312123.456')
    expect(microsCell).not.toContain('2024-02-29')
  })
})
