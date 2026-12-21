// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { runGuarded } from './guarded-run'
import { RunGuard } from './run-guard'

/**
 * A promise plus its resolvers, so each test controls exactly when (and
 * whether) the run settles — the late-delivery cases are the point.
 */
interface DeferredRun<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (cause: unknown) => void
}

function deferred<T>(): DeferredRun<T> {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/**
 * Settle-and-flush: awaiting the deferred promise runs every handler that
 * was attached to it before this await (attachment order = resolution
 * order), so assertions after it observe the delivery deterministically.
 */
async function settle<T>(run: { promise: Promise<T> }): Promise<void> {
  await run.promise.then(
    () => {},
    () => {},
  )
}

/** A handlers object whose callbacks are spies, so delivery is observable. */
interface SpyHandlers {
  onResult: Mock<(value: string) => void>
  onError: Mock<(cause: unknown) => void>
}

function spyHandlers(): SpyHandlers {
  return {
    onResult: vi.fn<(value: string) => void>(),
    onError: vi.fn<(cause: unknown) => void>(),
  }
}

/** The rejection cause used by the rejection rows (identity is asserted). */
const engineRefusal = new Error('engine said no')

/** An *active* run: one delivery, to the handler that matches the settlement. */
const activeCases = [
  {
    outcome: 'value',
    deliver: (run: DeferredRun<string>) => run.resolve('page-1'),
    delivered: 'page-1' as string | Error,
    winner: 'onResult' as const,
  },
  {
    outcome: 'rejection',
    deliver: (run: DeferredRun<string>) => run.reject(engineRefusal),
    delivered: engineRefusal as string | Error,
    winner: 'onError' as const,
  },
]

/** The cancelled path (`guard.invalidate()`, i.e. SqlPanel's Cancel). */
interface CancelledCase {
  /** The full case title (kept close to the original one-test-per-case wording). */
  readonly title: string
  /** Hand the already-invalidated run its late settlement. */
  readonly abandon: (run: DeferredRun<string>) => void
  /** When set, the next run begins after the cancel and must deliver this. */
  readonly followUp?: string
}

const cancelledCases: readonly CancelledCase[] = [
  {
    title:
      'a cancelled run’s late result is discarded — an invalidated token never invokes the handlers',
    abandon: (run) => run.resolve('late page'),
  },
  {
    title: 'a cancelled run’s late rejection is discarded too',
    abandon: (run) => run.reject(new Error('late failure')),
  },
  {
    title: 'the pane stays usable: after invalidate() the next begun run delivers normally',
    abandon: (run) => run.resolve('abandoned page'),
    followUp: 'follow-up page',
  },
]

/** The superseded path: a newer `begin()` invalidates the older run's token. */
interface SupersededCase {
  readonly outcome: string
  readonly abandon: (run: DeferredRun<string>) => void
}

const supersededCases: readonly SupersededCase[] = [
  {
    outcome: 'late result',
    abandon: (run) => run.resolve('stale page'),
  },
  {
    outcome: 'late rejection',
    abandon: (run) => run.reject(new Error('stale failure')),
  },
]

describe('runGuarded — the guarded async tail of a SQL run', () => {
  it('begins a run and returns its token (active immediately)', () => {
    const guard = new RunGuard()
    const token = runGuarded(guard, deferred<string>().promise, spyHandlers())
    expect(guard.isActive(token)).toBe(true)
  })

  it.each(activeCases)(
    'an active run settling with a $outcome reaches exactly one handler — the right one — and never the other',
    async ({ deliver, delivered, winner }) => {
      const guard = new RunGuard()
      const run = deferred<string>()
      const spies = spyHandlers()
      runGuarded(guard, run.promise, spies)

      deliver(run)
      await settle(run)

      const other = winner === 'onResult' ? 'onError' : 'onResult'
      expect(spies[winner]).toHaveBeenCalledTimes(1)
      expect(spies[winner]).toHaveBeenCalledWith(delivered)
      expect(spies[other]).not.toHaveBeenCalled()
    },
  )

  it.each(cancelledCases)('$title', async ({ abandon, followUp }) => {
    const guard = new RunGuard()
    const abandoned = deferred<string>()
    const abandonedSpies = spyHandlers()
    runGuarded(guard, abandoned.promise, abandonedSpies)

    guard.invalidate() // the Cancel path (SqlPanel's cancel())

    const next = deferred<string>()
    const nextSpies = spyHandlers()
    if (followUp !== undefined) runGuarded(guard, next.promise, nextSpies)

    abandon(abandoned) // the abandoned query eventually delivers…
    await settle(abandoned)

    // …but its late delivery never renders: no handler fires at all.
    expect(abandonedSpies.onResult).not.toHaveBeenCalled()
    expect(abandonedSpies.onError).not.toHaveBeenCalled()

    if (followUp !== undefined) {
      // The pane stays usable: after invalidate() the next begun run
      // delivers normally — only the follow-up's handlers may fire.
      next.resolve(followUp)
      await settle(next)
      expect(nextSpies.onResult).toHaveBeenCalledTimes(1)
      expect(nextSpies.onResult).toHaveBeenCalledWith(followUp)
      expect(nextSpies.onError).not.toHaveBeenCalled()
    }
  })

  it.each(supersededCases)(
    'a superseded run’s $outcome never reaches the older run’s handlers',
    async ({ abandon }) => {
      const guard = new RunGuard()
      const first = deferred<string>()
      const firstSpies = spyHandlers()
      runGuarded(guard, first.promise, firstSpies)

      // A newer run begins (e.g. the user pages forward) — the first run's
      // token is superseded before it settles.
      const second = deferred<string>()
      const secondSpies = spyHandlers()
      runGuarded(guard, second.promise, secondSpies)

      abandon(first)
      await settle(first)

      // Asserted *after* the older run settled, so the discard is what is
      // observed: neither handler fires, and a late rejection is discarded
      // exactly like a late result (it must not surface in onError).
      expect(firstSpies.onResult).not.toHaveBeenCalled()
      expect(firstSpies.onError).not.toHaveBeenCalled()

      // The newer run still delivers normally — the older run's stale
      // settlement does not leak into the newer run's handlers either.
      second.resolve('fresh page')
      await settle(second)
      expect(secondSpies.onResult).toHaveBeenCalledTimes(1)
      expect(secondSpies.onResult).toHaveBeenCalledWith('fresh page')
      expect(secondSpies.onError).not.toHaveBeenCalled()
    },
  )

  it('discards a superseded run even when both runs share one handlers object', async () => {
    // A caller may hold a single handlers object and pass it to every run. The
    // discard must therefore key on the run's TOKEN, not on handler identity:
    // an implementation that tracked "the current handlers" instead would let
    // the stale run fire the live run's callbacks. Asserting this on separate
    // per-run spies (as the table above does) cannot see that bug.
    const guard = new RunGuard()
    const shared = spyHandlers()
    const first = deferred<string>()
    runGuarded(guard, first.promise, shared)
    const second = deferred<string>()
    runGuarded(guard, second.promise, shared)

    first.resolve('stale page') // the superseded run settles late…
    await settle(first)
    expect(shared.onResult).not.toHaveBeenCalled() // …and is discarded
    expect(shared.onError).not.toHaveBeenCalled()

    second.resolve('fresh page')
    await settle(second)
    expect(shared.onResult).toHaveBeenCalledTimes(1)
    expect(shared.onResult).toHaveBeenCalledWith('fresh page')
  })

  it('a throw from onResult is routed to onError, not left as an unhandled rejection', async () => {
    // Pins the `.then(…).catch(…)` chain shape rather than `.then(a, b)`: a
    // throw from onResult must reach onError, not escape as an unhandled
    // rejection (which would wedge the pane).
    const guard = new RunGuard()
    const run = deferred<string>()
    const onError = vi.fn()
    const boom = new Error('projection failed')
    runGuarded(guard, run.promise, {
      onResult: () => {
        throw boom
      },
      onError,
    })

    run.resolve('page that breaks the projection')
    await settle(run)

    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(boom)
  })
})
