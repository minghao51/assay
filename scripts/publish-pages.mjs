#!/usr/bin/env node
/**
 * publish-pages.mjs — build the Assay web app for GitHub Pages and publish it
 * to the generated `gh-pages` branch (ADR 0055).
 *
 * Pages serves ONLY the static web app at `https://minghao51.github.io/assay/`
 * (project page, so the Vite base path is `/assay/`). The telemetry collector
 * stays on Netlify (ADR 0053/0054); nothing here touches it.
 *
 * Single writer (mirrors ADR 0054): this script is the only writer to the
 * `gh-pages` branch. GitHub Pages is configured to serve that branch's root.
 * There is deliberately no Pages Actions workflow — remote GitHub Actions is
 * billing-blocked and a workflow would be a second writer.
 *
 * The build is the stock endpoint-free build: `ASSAY_WEB_BASE=/assay/` is set
 * for the child Vite build and `ASSAY_TELEMETRY_ENDPOINT` /
 * `ASSAY_TELEMETRY_TOKEN` are REMOVED from its environment rather than setting
 * `ASSAY_NO_TELEMETRY`, so the normal disclosure/opt-out stays the stock
 * default and no collector endpoint is baked in. `ASSAY_NO_TELEMETRY` is also
 * removed so a stray caller environment cannot turn the demo into a hard-off
 * build.
 *
 * Usage
 *   node scripts/publish-pages.mjs                 # build, commit, push gh-pages
 *   node scripts/publish-pages.mjs --dry-run       # build and stage/commit tree, no push
 *   node scripts/publish-pages.mjs --build-only    # build apps/web/dist with the Pages base only
 *   node scripts/publish-pages.mjs --allow-dirty   # skip the clean-worktree guard
 *   node scripts/publish-pages.mjs --help
 *
 * The publish path refuses tracked/untracked changes in the worktree unless
 * `--allow-dirty` is passed, so uncommitted code is never shipped by accident.
 * Each publish replaces the whole `gh-pages` tree (it never merges with the
 * previous tree), so stale hashed chunks from an old build cannot linger. If
 * the remote branch exists, the new commit is parented on its tip; otherwise
 * the first publish is a root (orphan) commit. `.nojekyll` is always present
 * so GitHub Pages serves the Vite assets unchanged.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const scriptDir = dirname(fileURLToPath(import.meta.url))
export const defaultRepoRoot = resolve(scriptDir, '..')

export const PAGES_BASE = '/assay/'
export const PAGES_BRANCH = 'gh-pages'
export const PAGES_REMOTE = 'origin'
export const PAGES_URL = 'https://minghao51.github.io/assay/'
export const WEB_DIST_RELATIVE = 'apps/web/dist'

const USAGE = `Usage: node scripts/publish-pages.mjs [--dry-run] [--build-only] [--allow-dirty] [--help]

Builds the stock endpoint-free web app with ASSAY_WEB_BASE=/assay/ and publishes
apps/web/dist plus .nojekyll to the generated '${PAGES_BRANCH}' branch on '${PAGES_REMOTE}'.
GitHub Pages serves that branch root at ${PAGES_URL}.

  --dry-run      build and stage the commit in a temp index, print what would be
                 pushed, and do NOT push or create a remote branch
  --build-only   only build apps/web/dist with the Pages base; no git staging,
                 commit, dirty check or push
  --allow-dirty  allow publishing from a worktree with tracked/untracked changes
  --help         this message`

export function parseArgs(argv) {
  const options = { dryRun: false, buildOnly: false, allowDirty: false, help: false }
  for (const arg of argv) {
    if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--build-only') options.buildOnly = true
    else if (arg === '--allow-dirty') options.allowDirty = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else return { error: `unknown argument: ${arg}` }
  }
  return { options }
}

/**
 * Child build environment: the Pages base is set and every telemetry build
 * input is removed, so the result is the stock endpoint-free build regardless
 * of the caller's shell (ADR 0055). Returns a fresh object; never mutates the
 * input.
 */
export function buildEnv(parentEnv = process.env) {
  const env = { ...parentEnv, ASSAY_WEB_BASE: PAGES_BASE }
  delete env['ASSAY_TELEMETRY_ENDPOINT']
  delete env['ASSAY_TELEMETRY_TOKEN']
  delete env['ASSAY_NO_TELEMETRY']
  return env
}

function runGit(repoRoot, args, options = {}) {
  return execFileSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8',
    stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'],
    ...options,
  })
}

/** Tracked or untracked (non-ignored) changes in the worktree, if any. */
export function dirtyStatus(repoRoot = defaultRepoRoot) {
  const output = runGit(repoRoot, ['status', '--porcelain', '--untracked-files=normal'])
  return output.trim()
}

/** Run the web build with the Pages base and a clean dist directory. */
export function buildWeb(repoRoot = defaultRepoRoot) {
  const distDir = join(repoRoot, WEB_DIST_RELATIVE)
  // Never let stale hashed chunks from an earlier build survive into `dist`.
  rmSync(distDir, { recursive: true, force: true })
  const result = spawnSync('pnpm', ['--filter', '@assay/web', 'build'], {
    cwd: repoRoot,
    env: buildEnv(),
    stdio: 'inherit',
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) {
    throw new Error(`web build failed with exit code ${String(result.status)}`)
  }
  return distDir
}

function copyDirectoryContents(sourceDir, destinationDir) {
  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    cpSync(join(sourceDir, entry.name), join(destinationDir, entry.name), { recursive: true })
  }
}

/**
 * Create a commit whose tree is EXACTLY `distDir`'s contents plus `.nojekyll`,
 * parented on `parent` when given. Uses a temp index + temp work-tree, so the
 * caller's working tree, index and branches are never touched. Returns
 * `{ commit, parent, files }`.
 */
export function createPagesCommit({ repoRoot = defaultRepoRoot, distDir, parent, message }) {
  const gitDir = runGit(repoRoot, ['rev-parse', '--absolute-git-dir']).trim()
  const tempDir = mkdtempSync(join(tmpdir(), 'assay-pages-'))
  try {
    const contentDir = join(tempDir, 'content')
    const indexFile = join(tempDir, 'index')
    mkdirSync(contentDir, { recursive: true })
    copyDirectoryContents(distDir, contentDir)
    writeFileSync(join(contentDir, '.nojekyll'), '')
    const env = {
      ...process.env,
      GIT_DIR: gitDir,
      GIT_WORK_TREE: contentDir,
      GIT_INDEX_FILE: indexFile,
    }
    execFileSync('git', ['add', '-A', '-f', '--', '.'], {
      cwd: contentDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const tree = execFileSync('git', ['write-tree'], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
    }).trim()
    const commitArgs = ['commit-tree', tree]
    if (parent !== null && parent !== undefined) commitArgs.push('-p', parent)
    commitArgs.push('-m', message)
    const commit = execFileSync('git', commitArgs, {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
    }).trim()
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', commit], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((line) => line !== '')
    return { commit, parent: parent ?? null, files }
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

/**
 * Resolve the current tip of the remote `gh-pages` branch, fetching its
 * objects when it exists. Returns `null` when the branch does not exist yet.
 */
export function remotePagesTip(repoRoot = defaultRepoRoot) {
  const listed = runGit(repoRoot, [
    'ls-remote',
    '--heads',
    PAGES_REMOTE,
    `refs/heads/${PAGES_BRANCH}`,
  ]).trim()
  if (listed === '') return null
  const sha = listed.split(/\s+/)[0]
  if (sha === undefined || sha === '') {
    throw new Error(`could not parse ${PAGES_REMOTE}/${PAGES_BRANCH} from ls-remote output`)
  }
  runGit(repoRoot, ['fetch', '--no-tags', '--quiet', PAGES_REMOTE, `refs/heads/${PAGES_BRANCH}`])
  // Confirm the fetched object is present and is a commit.
  runGit(repoRoot, ['cat-file', '-e', `${sha}^{commit}`])
  return sha
}

function shortHead(repoRoot) {
  return runGit(repoRoot, ['rev-parse', '--short', 'HEAD']).trim()
}

function say(message) {
  process.stdout.write(`${message}\n`)
}

function fail(message) {
  process.stderr.write(`${message}\n`)
  return 1
}

/**
 * Main entry. `deps` is an optional seam for tests; the CLI passes the real
 * repository root.
 */
export function main(argv = process.argv.slice(2), deps = {}) {
  const repoRoot = deps.repoRoot ?? defaultRepoRoot
  const parsed = parseArgs(argv)
  if (parsed.error !== undefined) {
    process.stderr.write(`${parsed.error}\n\n${USAGE}\n`)
    return 2
  }
  const { dryRun, buildOnly, allowDirty, help } = parsed.options
  if (help) {
    say(USAGE)
    return 0
  }

  if (buildOnly) {
    say(`Building web app with ASSAY_WEB_BASE=${PAGES_BASE} (stock endpoint-free build)…`)
    const distDir = buildWeb(repoRoot)
    say(`Built ${distDir}`)
    return 0
  }

  if (!allowDirty) {
    const dirty = dirtyStatus(repoRoot)
    if (dirty !== '') {
      process.stderr.write(
        'publish-pages: refusing to publish from a dirty worktree ' +
          '(tracked or untracked changes present):\n' +
          `${dirty}\n` +
          'Commit or stash the changes, or pass --allow-dirty to override.\n',
      )
      return 1
    }
  }

  let head
  try {
    head = shortHead(repoRoot)
  } catch {
    return fail('publish-pages: cannot read HEAD (not a git repository?)')
  }
  const message = `chore(pages): publish web demo ${head}`

  say(`Building web app with ASSAY_WEB_BASE=${PAGES_BASE} (stock endpoint-free build)…`)
  let distDir
  try {
    distDir = buildWeb(repoRoot)
  } catch (error) {
    return fail(`publish-pages: ${error instanceof Error ? error.message : String(error)}`)
  }

  let parent = null
  try {
    parent = remotePagesTip(repoRoot)
  } catch (error) {
    // A dry run can still stage the local commit when the remote is
    // unreachable; the real publish cannot.
    if (!dryRun) {
      return fail(
        `publish-pages: could not read ${PAGES_REMOTE}/${PAGES_BRANCH}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      )
    }
    say(
      `warning: could not read ${PAGES_REMOTE}/${PAGES_BRANCH} ` +
        `(${error instanceof Error ? error.message : String(error)}); ` +
        'staging as a root commit for the dry run',
    )
  }

  let staged
  try {
    staged = createPagesCommit({ repoRoot, distDir, parent, message })
  } catch (error) {
    return fail(
      `publish-pages: staging failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  say(`Staged ${String(staged.files.length)} files on ${PAGES_BRANCH}: ${staged.commit}`)
  say(`  commit: ${message}`)
  say(`  parent: ${staged.parent ?? '(none — first publish, root commit)'}`)
  say(`  base:   ${PAGES_BASE} -> ${PAGES_URL}`)
  say(`  files:  ${staged.files.join(', ')}`)

  const refspec = `${staged.commit}:refs/heads/${PAGES_BRANCH}`
  if (dryRun) {
    say(`Dry run: would run \`git push ${PAGES_REMOTE} ${refspec}\` (not pushing).`)
    return 0
  }
  try {
    // Single writer: the new commit is parented on the fetched remote tip, so
    // a plain (fast-forward) push succeeds. Never force-push and never push main.
    runGit(repoRoot, ['push', PAGES_REMOTE, refspec], {
      stdio: ['ignore', 'inherit', 'inherit'],
    })
  } catch (error) {
    return fail(
      `publish-pages: push failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  say(`Published ${staged.commit} to ${PAGES_REMOTE}/${PAGES_BRANCH}.`)
  say(`Site: ${PAGES_URL}`)
  return 0
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  process.exitCode = main()
}
