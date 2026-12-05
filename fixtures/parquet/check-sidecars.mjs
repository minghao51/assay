#!/usr/bin/env node
/**
 * Verify the non-Parquet R-19 sidecar checksums in manifest.json.
 *
 * `packages/testing/src/fixtures.test.ts` deliberately checks `files` against
 * `*.parquet` in both directions; adding CSV/JSONL/YAML entries to that array
 * would break the bidirectional invariant. Those sidecars live in
 * `manifest.json.sidecarFiles` and are checked here. CI also regenerates the
 * whole fixture directory and requires zero `git diff` drift (ci.yml), which
 * catches a byte edit even if this script is not invoked.
 */
import { createHash } from 'node:crypto'
import console from 'node:console'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const manifest = JSON.parse(readFileSync(path.join(here, 'manifest.json'), 'utf8'))
const sidecars = Array.isArray(manifest.sidecarFiles) ? manifest.sidecarFiles : []
if (sidecars.length === 0) {
  console.error('sidecar check: manifest.json has no sidecarFiles entries')
  process.exitCode = 1
} else {
  let failures = 0
  for (const file of sidecars) {
    const expected = typeof file.sha256 === 'string' ? file.sha256 : ''
    const actual = createHash('sha256')
      .update(readFileSync(path.join(here, file.name)))
      .digest('hex')
    if (actual === expected) console.log(`ok  ${file.name}`)
    else {
      console.error(`BAD ${file.name}: manifest ${expected}, actual ${actual}`)
      failures += 1
    }
  }
  if (failures > 0) {
    console.error(`sidecar check: ${String(failures)} mismatch(es)`)
    process.exitCode = 1
  } else {
    console.log(`sidecar check: ${String(sidecars.length)} files OK`)
  }
}
