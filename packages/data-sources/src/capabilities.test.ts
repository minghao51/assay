// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, test, vi } from 'vitest'
import { detectFileSystemCapabilities } from './capabilities'

/** Scope shaped like a Chromium global (both APIs present as functions). */
const chromiumLikeScope = {
  showOpenFilePicker: () => {},
  DataTransferItem: { prototype: { getAsFileSystemHandle: () => {} } },
}

/** Scope shaped like a bare Node global (neither API exists). */
const nodeLikeScope = {}

describe('detectFileSystemCapabilities', () => {
  test.each([
    {
      name: 'Chromium-like scope has both APIs',
      scope: chromiumLikeScope,
      expected: { filePicker: true, dataTransferHandle: true },
    },
    {
      name: 'Node-like scope has no capabilities',
      scope: nodeLikeScope,
      expected: { filePicker: false, dataTransferHandle: false },
    },
    {
      name: 'picker without DataTransferItem.getAsFileSystemHandle',
      scope: { showOpenFilePicker: () => {} },
      expected: { filePicker: true, dataTransferHandle: false },
    },
    {
      // DataTransferItem present but without the handle method (older Firefox).
      name: 'DataTransferItem prototype without getAsFileSystemHandle',
      scope: { DataTransferItem: { prototype: {} } },
      expected: { filePicker: false, dataTransferHandle: false },
    },
    {
      name: 'members must be functions, not just present',
      scope: {
        showOpenFilePicker: 42,
        DataTransferItem: { prototype: { getAsFileSystemHandle: 'yes' } },
      },
      expected: { filePicker: false, dataTransferHandle: false },
    },
  ])('detects capabilities: $name', ({ scope, expected }) => {
    expect(detectFileSystemCapabilities(scope)).toEqual(expected)
  })

  test('defaults to globalThis (stubbed capability globals)', () => {
    vi.stubGlobal('showOpenFilePicker', () => {})
    vi.stubGlobal('DataTransferItem', { prototype: { getAsFileSystemHandle: () => {} } })
    try {
      expect(detectFileSystemCapabilities()).toEqual({
        filePicker: true,
        dataTransferHandle: true,
      })
      vi.stubGlobal('showOpenFilePicker', 42)
      vi.stubGlobal('DataTransferItem', { prototype: {} })
      expect(detectFileSystemCapabilities()).toEqual({
        filePicker: false,
        dataTransferHandle: false,
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
