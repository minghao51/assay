// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Tests for `scripts/publish-pages.mjs` (ADR 0055).
 *
 * Staging runs against a throwaway git repository in `mkdtemp()`, so the tests
 * never touch this checkout, its refs, or any remote. The cases pin the three
 * load-bearing properties: the Pages build env is endpoint-free with base
 * `/assay/`, the published tree is replaced wholesale (no stale hashed chunks),
 * and `.nojekyll` is always present.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PAGES_BASE,
  buildEnv,
  createPagesCommit,
  dirtyStatus,
  parseArgs,
} from './publish-pages.mjs'

const tempDirs = []

function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function makeRepo() {
  const dir = makeTempDir('assay-pages-repo-')
  git(dir, ['init', '-q'])
  git(dir, ['config', 'user.email', 'test@example.invalid'])
  git(dir, ['config', 'user.name', 'Test'])
  writeFileSync(join(dir, 'README.md'), 'base\n')
  git(dir, ['add', 'README.md'])
  git(dir, ['commit', '-q', '-m', 'base'])
  return dir
}

function makeDist(label, file) {
  const dir = join(makeTempDir('assay-pages-dist-'), 'dist')
  mkdirSync(join(dir, 'assets'), { recursive: true })
  writeFileSync(join(dir, 'index.html'), `<script src="/assay/assets/${file}"></script>\n`)
  writeFileSync(join(dir, 'favicon.svg'), '<svg></svg>\n')
  writeFileSync(join(dir, 'assets', file), `// ${label}\n`)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop(), { recursive: true, force: true })
})

describe('publish-pages — arguments and build env', () => {
  it('parses the supported flags and rejects unknown arguments', () => {
    expect(parseArgs(['--dry-run', '--build-only', '--allow-dirty'])).toEqual({
      options: { dryRun: true, buildOnly: true, allowDirty: true, help: false },
    })
    expect(parseArgs(['--help']).options.help).toBe(true)
    expect(parseArgs(['--nope']).error).toBe('unknown argument: --nope')
  })

  it('builds the stock endpoint-free app with the Pages base and never sets the hard-off', () => {
    const env = buildEnv({
      PATH: '/bin',
      ASSAY_TELEMETRY_ENDPOINT: 'https://collector.example/.netlify/functions/collect',
      ASSAY_TELEMETRY_TOKEN: 'secret',
      ASSAY_NO_TELEMETRY: '1',
    })
    expect(env['ASSAY_WEB_BASE']).toBe(PAGES_BASE)
    expect(env['ASSAY_TELEMETRY_ENDPOINT']).toBeUndefined()
    expect(env['ASSAY_TELEMETRY_TOKEN']).toBeUndefined()
    expect(env['ASSAY_NO_TELEMETRY']).toBeUndefined()
    expect(env['PATH']).toBe('/bin')
  })
})

describe('publish-pages — generated gh-pages tree', () => {
  it('creates a root commit with exactly the build files plus .nojekyll', () => {
    const repo = makeRepo()
    const dist = makeDist('first', 'index-AAAA1111.js')
    const result = createPagesCommit({
      repoRoot: repo,
      distDir: dist,
      parent: null,
      message: 'chore(pages): publish web demo 1111111',
    })
    expect(result.parent).toBeNull()
    expect(result.files).toEqual([
      '.nojekyll',
      'assets/index-AAAA1111.js',
      'favicon.svg',
      'index.html',
    ])
    expect(git(repo, ['rev-list', '--count', result.commit])).toBe('1')
    expect(git(repo, ['log', '-1', '--format=%s', result.commit])).toBe(
      'chore(pages): publish web demo 1111111',
    )
    // The source repository's own files are not part of the generated tree.
    expect(git(repo, ['ls-tree', '-r', '--name-only', result.commit]).split('\n')).not.toContain(
      'README.md',
    )
  })

  it('replaces the whole tree on a later publish so stale hashed chunks cannot linger', () => {
    const repo = makeRepo()
    const first = createPagesCommit({
      repoRoot: repo,
      distDir: makeDist('first', 'index-AAAA1111.js'),
      parent: null,
      message: 'chore(pages): publish web demo 1111111',
    })
    const second = createPagesCommit({
      repoRoot: repo,
      distDir: makeDist('second', 'index-BBBB2222.js'),
      parent: first.commit,
      message: 'chore(pages): publish web demo 2222222',
    })
    expect(second.parent).toBe(first.commit)
    expect(git(repo, ['rev-parse', `${second.commit}^`])).toBe(first.commit)
    const files = second.files
    expect(files).toEqual(['.nojekyll', 'assets/index-BBBB2222.js', 'favicon.svg', 'index.html'])
    expect(files).not.toContain('assets/index-AAAA1111.js')
  })

  it('detects tracked and untracked worktree changes for the clean-tree guard', () => {
    const repo = makeRepo()
    expect(dirtyStatus(repo)).toBe('')
    writeFileSync(join(repo, 'untracked.txt'), 'draft\n')
    expect(dirtyStatus(repo)).not.toBe('')
    rmSync(join(repo, 'untracked.txt'))
    writeFileSync(join(repo, 'README.md'), 'changed\n')
    expect(dirtyStatus(repo)).toContain('README.md')
  })
})
