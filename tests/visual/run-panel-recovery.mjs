#!/usr/bin/env node
/**
 * WA-02a — clean-checkout entrypoint for the isolated panel-recovery proof.
 *
 * Usage (from any working directory with a fresh checkout and Chromium installed):
 *
 *   node tests/visual/run-panel-recovery.mjs
 *
 * Optional overrides (defaults shown):
 *   ASSAY_E2E_PORT_WEB=4473 ASSAY_E2E_PORT_ENGINE=4479 ASSAY_E2E_PORT_DS=4480
 *   ASSAY_PANEL_RECOVERY_OUT_DIR=/tmp/my-owned-dir/dist   # caller owns it; never deleted
 *   ASSAY_PANEL_RECOVERY_RESULTS_DIR=/tmp/my-owned-dir/results
 *   ASSAY_PANEL_RECOVERY_KEEP=1                          # retain the auto-owned scratch dir
 *   DUCKDB=/tmp/duckdb                                   # pass through to the harness
 *
 * The launcher first runs the standard workspace build (the engine and
 * data-sources preview servers consume their normal dist output), then builds
 * the isolated Vite web artifact into a unique temp directory or the caller's
 * explicit directory, verifies that artifact, and runs ONLY the isolated
 * Playwright config with no retries. It never writes the isolated artifact to
 * apps/web/dist. An auto-owned scratch directory is removed on success and
 * retained with its path printed on failure; caller-owned paths are never
 * removed by this launcher.
 */
import { spawnSync } from 'node:child_process'
import console from 'node:console'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url))
const configuredOutDir = process.env['ASSAY_PANEL_RECOVERY_OUT_DIR']?.trim()
const callerOwnsOutput = configuredOutDir !== undefined && configuredOutDir !== ''
const ownedScratch = callerOwnsOutput
  ? null
  : mkdtempSync(path.join(tmpdir(), 'assay-panel-recovery-'))
const outDir = callerOwnsOutput
  ? path.resolve(repositoryRoot, configuredOutDir)
  : path.join(ownedScratch, 'dist')
const configuredResultsDir = process.env['ASSAY_PANEL_RECOVERY_RESULTS_DIR']?.trim()
const resultsDir = configuredResultsDir
  ? path.resolve(repositoryRoot, configuredResultsDir)
  : path.join(path.dirname(outDir), 'panel-recovery-results')
const webDist = path.resolve(repositoryRoot, 'apps/web/dist')

if (outDir === webDist) {
  throw new Error(
    `ASSAY_PANEL_RECOVERY_OUT_DIR must be isolated, not the regular web dist (${webDist})`,
  )
}

const env = {
  ...process.env,
  ASSAY_PANEL_RECOVERY_OUT_DIR: outDir,
  ASSAY_E2E_PORT_WEB: process.env['ASSAY_E2E_PORT_WEB'] ?? '4473',
  ASSAY_E2E_PORT_ENGINE: process.env['ASSAY_E2E_PORT_ENGINE'] ?? '4479',
  ASSAY_E2E_PORT_DS: process.env['ASSAY_E2E_PORT_DS'] ?? '4480',
}

function run(label, command, args) {
  console.log(`\n[panel-recovery] ${label}: ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    env,
    stdio: 'inherit',
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) {
    throw new Error(
      `${label} failed (status=${String(result.status)}, signal=${String(result.signal)})`,
    )
  }
}

let failed = false
try {
  console.log(`[panel-recovery] isolated build: ${outDir}`)
  console.log(`[panel-recovery] playwright output: ${resultsDir}`)
  run('standard build prerequisites', 'pnpm', ['build'])
  run('isolated web build', 'pnpm', [
    '--filter',
    '@assay/web',
    'exec',
    'vite',
    'build',
    '--config',
    '../../tests/visual/vite.panel-recovery.config.ts',
  ])
  if (!existsSync(path.join(outDir, 'index.html'))) {
    throw new Error(`configured isolated build has no index.html: ${outDir}`)
  }
  run('isolated browser proof', 'pnpm', [
    'exec',
    'playwright',
    'test',
    '-c',
    'tests/visual/playwright.panel-recovery.config.ts',
    '--retries=0',
    `--output=${resultsDir}`,
  ])
  console.log('\n[panel-recovery] PASS — 2 scenarios, no retries')
} catch (error) {
  failed = true
  console.error(
    `\n[panel-recovery] FAIL: ${error instanceof Error ? error.message : String(error)}`,
  )
  process.exitCode = 1
} finally {
  if (ownedScratch !== null) {
    if (failed || process.env['ASSAY_PANEL_RECOVERY_KEEP'] === '1') {
      console.log(`[panel-recovery] retained owned scratch: ${ownedScratch}`)
    } else {
      rmSync(ownedScratch, { recursive: true, force: true })
    }
  }
}
