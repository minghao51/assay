// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from 'vitest'
import { detectSaveCapabilities, requestSaveDestination, writeExportCopy } from './save-destination'
import type { SaveFileHandle, SaveWritable, SourceIdentity } from './save-destination'

function fakeHandle(writes: Uint8Array[]): SaveFileHandle {
  return {
    createWritable: async () => ({
      write: async (chunk) => {
        writes.push(chunk)
      },
      close: async () => undefined,
    }),
  }
}

/** Identity whose authoritative verdict is fixed (an FSA-opened source). */
function fsaIdentity(sameEntry: boolean | Error): SourceIdentity {
  return {
    isSameEntry: async () => {
      if (sameEntry instanceof Error) throw sameEntry
      return sameEntry
    },
  }
}

function abortError(): Error {
  const error = new Error('user cancelled')
  error.name = 'AbortError'
  return error
}

const PICKER_ROWS: readonly {
  readonly format: 'jsonl' | 'parquet'
  readonly suggestedName: string
}[] = [
  { format: 'jsonl', suggestedName: 'assay-export.jsonl' },
  { format: 'parquet', suggestedName: 'assay-export.parquet' },
]

describe('detectSaveCapabilities — existence only, no user data', () => {
  it('reports the save picker only when it is a function', () => {
    expect(detectSaveCapabilities({ showSaveFilePicker: () => undefined })).toEqual({
      fileSavePicker: true,
    })
    expect(detectSaveCapabilities({})).toEqual({ fileSavePicker: false })
    expect(detectSaveCapabilities({ showSaveFilePicker: 'nope' })).toEqual({
      fileSavePicker: false,
    })
  })
})

describe('requestSaveDestination — established picker patterns', () => {
  it('takes the download fallback when the save picker is unavailable', async () => {
    await expect(
      requestSaveDestination('csv', { capabilities: { fileSavePicker: false } }),
    ).resolves.toEqual({ via: 'download' })
  })

  it.each(PICKER_ROWS)(
    'asks the save picker with a privacy-safe suggested name for $format and returns the handle',
    async ({ format, suggestedName }) => {
      const handle = fakeHandle([])
      const pick = vi.fn(async () => handle)
      const destination = await requestSaveDestination(format, {
        capabilities: { fileSavePicker: true },
        showSaveFilePicker: pick,
        // FSA-opened source, provably a different entry — the only session
        // shape still offered the picker (m4-5 fix round 2).
        sourceIdentity: fsaIdentity(false),
      })
      expect(destination).toEqual({ via: 'file-system-access', handle })
      // Engine-generated-looking name; never the opened source's name (ADR 0025).
      expect(pick).toHaveBeenCalledWith({ suggestedName })
    },
  )

  it('resolves null when the user dismisses the picker (AbortError)', async () => {
    await expect(
      requestSaveDestination('parquet', {
        capabilities: { fileSavePicker: true },
        showSaveFilePicker: async () => {
          throw abortError()
        },
        sourceIdentity: fsaIdentity(false),
      }),
    ).resolves.toBeNull()
  })

  it('propagates a non-cancel picker failure so it can be surfaced readably', async () => {
    await expect(
      requestSaveDestination('parquet', {
        capabilities: { fileSavePicker: true },
        showSaveFilePicker: async () => {
          throw new Error('security error')
        },
        sourceIdentity: fsaIdentity(false),
      }),
    ).rejects.toThrow('security error')
  })
})

describe('requestSaveDestination — input-fallback sessions are download-only (m4-5 fix round 2)', () => {
  it('never offers the direct-write picker when the opened source has no retained FSA handle', async () => {
    // Regression pin for the reviewer's round-2 finding: round 1 let an
    // input-fallback session use the save picker behind a
    // name+size+lastModified suspicion — which a source externally touched
    // after opening defeats (different mtime ⇒ same-entry write allowed).
    // Without a retained FSA handle, identity cannot be proven, so the
    // picker is not offered AT ALL: the destination is the anchor download
    // (our code never acquires a writable; the browser manages the target).
    // The stub below throws if the picker is ever invoked.
    const pick = vi.fn(async () => {
      throw new Error('the save picker must never be offered to an input-fallback session')
    })
    const destination = await requestSaveDestination('csv', {
      capabilities: { fileSavePicker: true },
      showSaveFilePicker: pick,
      // No `sourceIdentity`: the hidden-input open retained no handle.
    })
    expect(destination).toEqual({ via: 'download' })
    expect(pick).not.toHaveBeenCalled()
  })
})

describe('requestSaveDestination — same-source refusal for FSA-opened sources', () => {
  it('refuses the destination when the picked handle IS the opened source, before any write', async () => {
    // Regression pin for the ADR 0012 data-loss path: a real FSA probe opened
    // a source and saved the export to the SAME OPFS handle, silently
    // replacing the source. Here the picker returns the same entry; the
    // destination request must refuse, and no byte can have been written
    // (the writable was never even acquired — this is request time, before
    // the engine export is attempted at all).
    const writes: Uint8Array[] = []
    const handle = fakeHandle(writes)
    const destination = await requestSaveDestination('csv', {
      capabilities: { fileSavePicker: true },
      showSaveFilePicker: async () => handle,
      sourceIdentity: fsaIdentity(true),
    })
    expect(destination).toEqual({ via: 'refused-source' })
    expect(writes).toHaveLength(0)
  })

  it('fails closed when the authoritative same-entry verdict cannot be obtained', async () => {
    // A refused lookalike costs the user a re-pick; a wrongly allowed
    // same-entry write destroys the opened file. Doubt refuses.
    const destination = await requestSaveDestination('csv', {
      capabilities: { fileSavePicker: true },
      showSaveFilePicker: async () => fakeHandle([]),
      sourceIdentity: fsaIdentity(new Error('handle disconnected')),
    })
    expect(destination).toEqual({ via: 'refused-source' })
  })
})

/** The engine's scratch result shape the helper reads from. */
const result = {
  path: 'assay-exports/assay-export-1.csv',
  format: 'csv',
  rowCount: 6,
  bytes: 3,
} as const

describe('writeExportCopy — reads OPFS scratch and delivers to the destination', () => {
  it('writes the OPFS bytes into a picked handle once and reports the strategy', async () => {
    const writes: Uint8Array[] = []
    const readBytes = vi.fn(async () => new Uint8Array([1, 2, 3]))
    const strategy = await writeExportCopy(
      { via: 'file-system-access', handle: fakeHandle(writes) },
      result,
      { readBytes },
    )
    expect(strategy).toBe('file-system-access')
    expect(readBytes).toHaveBeenCalledWith('assay-exports/assay-export-1.csv')
    // Exactly one write of the bytes the engine materialized.
    expect(writes).toHaveLength(1)
    expect(Array.from(writes[0]!)).toEqual([1, 2, 3])
  })

  it('delivers a typed blob download on the fallback path', async () => {
    const delivered: { name: string; type: string; size: number }[] = []
    const strategy = await writeExportCopy({ via: 'download' }, result, {
      readBytes: async () => new Uint8Array([1, 2, 3]),
      deliverDownload: (blob, name) => {
        delivered.push({ name, type: blob.type, size: blob.size })
      },
    })
    expect(strategy).toBe('download')
    expect(delivered).toEqual([{ name: 'assay-export.csv', type: 'text/csv', size: 3 }])
  })

  it('propagates a download-delivery failure on the fallback path', async () => {
    const deliveryError = new Error('the anchor click was blocked')
    await expect(
      writeExportCopy({ via: 'download' }, result, {
        readBytes: async () => bytes,
        deliverDownload: () => {
          throw deliveryError
        },
      }),
    ).rejects.toBe(deliveryError)
  })
})

/**
 * B03 — a controllable writable: the call ORDER it saw, plus an optional
 * injected failure per method. `abort` may be `'absent'` (a writable that
 * does not support it at all), which is what keeps the helper's ownership of
 * the failure explicit instead of assumed.
 */
type WritableCall = 'write' | 'close' | 'abort'

interface WritablePlan {
  readonly write?: Error
  readonly close?: Error
  /** `'absent'` omits the optional method; an Error makes the abort itself fail. */
  readonly abort?: Error | 'absent'
}

interface WritableProbe {
  readonly handle: SaveFileHandle
  readonly calls: WritableCall[]
  readonly abortReasons: unknown[]
  readonly writes: Uint8Array[]
  readonly createCalls: () => number
}

function probeWritable(plan: WritablePlan = {}): WritableProbe {
  const calls: WritableCall[] = []
  const abortReasons: unknown[] = []
  const writes: Uint8Array[] = []
  let created = 0
  const handle: SaveFileHandle = {
    createWritable: async () => {
      created += 1
      const writable: Record<string, unknown> = {
        write: async (chunk: Uint8Array<ArrayBuffer>) => {
          calls.push('write')
          if (plan.write !== undefined) throw plan.write
          writes.push(chunk)
        },
        close: async () => {
          calls.push('close')
          if (plan.close !== undefined) throw plan.close
        },
      }
      if (plan.abort !== 'absent') {
        writable['abort'] = async (reason?: unknown) => {
          calls.push('abort')
          abortReasons.push(reason)
          if (plan.abort instanceof Error) throw plan.abort
        }
      }
      return writable as unknown as SaveWritable
    },
  }
  return { handle, calls, abortReasons, writes, createCalls: () => created }
}

const bytes = new Uint8Array([1, 2, 3])

const WRITE_ERROR = new Error('write failed')
const ABORT_ERROR = new Error('abort failed')
const CLOSE_ERROR = new Error('close failed')

const WRITABLE_ROWS: readonly {
  readonly name: string
  readonly plan: WritablePlan
  readonly expectedRejection: Error | null
  readonly expectedCalls: readonly WritableCall[]
  readonly expectedAbortReasons: number
}[] = [
  {
    // No close after a failed write (never a success path), one abort.
    name: 'failed write aborts once and keeps the write failure',
    plan: { write: WRITE_ERROR },
    expectedRejection: WRITE_ERROR,
    expectedCalls: ['write', 'abort'],
    expectedAbortReasons: 1,
  },
  {
    // An abort that itself rejects is swallowed: replacing the primary
    // rejection with the cleanup's error would misreport why the export failed.
    name: 'failed abort does not replace the primary rejection',
    plan: { write: WRITE_ERROR, abort: ABORT_ERROR },
    expectedRejection: WRITE_ERROR,
    expectedCalls: ['write', 'abort'],
    expectedAbortReasons: 1,
  },
  {
    name: 'writable without abort still rejects with the write failure',
    plan: { write: WRITE_ERROR, abort: 'absent' },
    expectedRejection: WRITE_ERROR,
    expectedCalls: ['write'],
    expectedAbortReasons: 0,
  },
  {
    // A close failure still gets one best-effort abort; the close failure stays
    // the rejection the caller reports.
    name: 'failed close aborts best effort and keeps the close failure',
    plan: { close: CLOSE_ERROR },
    expectedRejection: CLOSE_ERROR,
    expectedCalls: ['write', 'close', 'abort'],
    expectedAbortReasons: 1,
  },
  {
    // A successful close is the only path that resolves; never aborts.
    name: 'success closes exactly once and never aborts',
    plan: {},
    expectedRejection: null,
    expectedCalls: ['write', 'close'],
    expectedAbortReasons: 0,
  },
]

const READ_FAILURE_ROWS: readonly {
  readonly name: string
  readonly via: 'download' | 'file-system-access'
}[] = [
  { name: 'download delivery', via: 'download' },
  { name: 'FSA write path', via: 'file-system-access' },
]

describe('writeExportCopy — the writable failure lifecycle (B03)', () => {
  it.each(READ_FAILURE_ROWS)(
    '$name: propagates a scratch read failure and reads before any writable exists',
    async ({ via }) => {
      const readError = new Error('scratch entry missing')
      const probe = via === 'file-system-access' ? probeWritable() : null
      const destination =
        probe === null
          ? ({ via: 'download' } as const)
          : ({ via: 'file-system-access', handle: probe.handle } as const)
      const rejection = writeExportCopy(destination, result, {
        readBytes: async () => {
          throw readError
        },
      })
      await expect(rejection).rejects.toBe(readError)
      if (probe !== null) {
        // The writable is never created — a read failure never touches one.
        expect(probe.createCalls()).toBe(0)
        expect(probe.calls).toEqual([])
      }
    },
  )

  it('propagates a createWritable failure without retrying the acquisition', async () => {
    const createError = new Error('the picker handle was disconnected')
    const createWritable = vi.fn(async () => {
      throw createError
    })
    const handle: SaveFileHandle = { createWritable }
    await expect(
      writeExportCopy({ via: 'file-system-access', handle }, result, {
        readBytes: async () => bytes,
      }),
    ).rejects.toBe(createError)
    expect(createWritable).toHaveBeenCalledTimes(1)
  })

  it.each(WRITABLE_ROWS)('writable lifecycle — $name', async (row) => {
    const probe = probeWritable(row.plan)
    const rejection = writeExportCopy({ via: 'file-system-access', handle: probe.handle }, result, {
      readBytes: async () => bytes,
    })
    if (row.expectedRejection === null) {
      await expect(rejection).resolves.toBe('file-system-access')
    } else {
      await expect(rejection).rejects.toBe(row.expectedRejection)
    }
    expect(probe.calls).toEqual(row.expectedCalls)
    expect(probe.abortReasons).toHaveLength(row.expectedAbortReasons)
    expect(probe.createCalls()).toBe(1)
  })

  it('hands abort a value-free reason, never the primary error or a path', async () => {
    const writeError = new Error(`COPY failed for ${result.path}`)
    const probe = probeWritable({ write: writeError })
    await expect(
      writeExportCopy({ via: 'file-system-access', handle: probe.handle }, result, {
        readBytes: async () => bytes,
      }),
    ).rejects.toBe(writeError)
    const reason = probe.abortReasons[0]
    expect(reason).not.toBe(writeError)
    expect(typeof reason).toBe('string')
    expect(String(reason)).not.toContain(result.path)
    expect(String(reason)).not.toContain('COPY')
  })
})
