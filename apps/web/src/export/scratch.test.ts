// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { readOpfsBytes } from './scratch'
import type { ScratchDirectoryHandle, ScratchFileHandle, ScratchScope } from './scratch'

/** A tiny in-memory OPFS-like tree: directories hold directories/files. */
function fakeFile(bytes: number[]): ScratchFileHandle {
  return { getFile: async () => new Blob([new Uint8Array(bytes)]) }
}

function fakeScope(tree: Record<string, ScratchDirectoryHandle>): ScratchScope {
  return { getDirectory: async () => tree['']! }
}

function directory(entries: Record<string, ScratchDirectoryHandle | ScratchFileHandle>) {
  return {
    getDirectoryHandle: async (name: string): Promise<ScratchDirectoryHandle> => {
      const entry = entries[name]
      if (entry === undefined || !('getDirectoryHandle' in entry)) {
        throw new Error(`no directory ${name}`)
      }
      return entry
    },
    getFileHandle: async (name: string): Promise<ScratchFileHandle> => {
      const entry = entries[name]
      if (entry === undefined || 'getDirectoryHandle' in entry) {
        throw new Error(`no file ${name}`)
      }
      return entry
    },
  }
}

/** A fresh scratch tree for each row: one nested directory with two files. */
function scratchScope(): ScratchScope {
  const exports = directory({
    'assay-export-1.csv': fakeFile([1, 2, 3]),
    'x.jsonl': fakeFile([9]),
  })
  return fakeScope({ '': directory({ 'assay-exports': exports }) })
}

const READ_ROWS: readonly {
  readonly name: string
  readonly path: string
  readonly bytes?: readonly number[]
  readonly error?: string
}[] = [
  {
    name: 'reads the bytes at a nested relative path',
    path: 'assay-exports/assay-export-1.csv',
    bytes: [1, 2, 3],
  },
  {
    name: 'tolerates leading/trailing slashes',
    path: '/assay-exports/x.jsonl/',
    bytes: [9],
  },
  {
    name: 'resolves nothing it cannot see',
    path: 'assay-exports/missing.jsonl',
    error: 'no file missing.jsonl',
  },
  {
    name: 'rejects an empty path instead of fabricating bytes',
    path: '///',
    error: 'the export path was empty',
  },
]

describe('readOpfsBytes — navigates the engine scratch path', () => {
  it.each(READ_ROWS)('$name', async (row) => {
    if (row.error !== undefined) {
      await expect(readOpfsBytes(row.path, scratchScope())).rejects.toThrow(row.error)
      return
    }
    const bytes = await readOpfsBytes(row.path, scratchScope())
    expect(Array.from(bytes)).toEqual(row.bytes)
  })
})
