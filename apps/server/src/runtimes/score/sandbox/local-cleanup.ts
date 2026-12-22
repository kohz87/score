import type { Clock } from '../types.ts'
import { FIRST_ANSWER_MS, type CleanUp } from './cleanup.ts'
import { waited } from './docker-client.ts'
import { createEnder, type Processes } from './local-ending.ts'
import type { LocalStore } from './local-store.ts'
import type { LocalUnits } from './local-unit.ts'
import { retryMs } from './until-gone.ts'

// What local commands an earlier server left. They end with it (`--die-with-parent`); this makes sure, before any turn is
// admitted, beside `cleanUp` for Docker.

export interface LocalCleanUpDeps {
  store: Pick<LocalStore, 'open' | 'gone'>
  processes: Processes
  /** Null: no unit can be there. */
  units: Pick<LocalUnits, 'list' | 'kill'> | null
  clock: Clock
  /** Ends the tries to come. */
  signal: AbortSignal
}

export async function cleanUpLocal(deps: LocalCleanUpDeps): Promise<CleanUp> {
  const { store, processes, units, clock, signal } = deps
  const rows = store.open()
  const ender = createEnder(deps, (id) => store.gone(id))
  signal.addEventListener('abort', () => ender.close(), { once: true })
  let listed = false

  /** Asks until there is an answer. Null: the server is closing. */
  async function answered<T>(ask: () => Promise<T | null> | T | null): Promise<T | null> {
    for (let n = 0; ; n += 1) {
      const answer = await ask()
      if (answer !== null) return answer
      if (!(await waited(clock, retryMs(n), signal))) return null
    }
  }

  async function work(): Promise<void> {
    const left = units === null ? [] : await answered(() => units.list())
    if (left === null) return
    listed = true
    // From here on they are known by their names, so none that is made later is touched.
    for (let old = left; units !== null && old.length > 0;) {
      await Promise.all(old.map((unit) => units.kill(unit)))
      if (!(await waited(clock, 50, signal))) return
      const now = await answered(() => units.list())
      if (now === null) return
      old = old.filter((unit) => now.includes(unit))
      if (old.length > 0 && !(await waited(clock, retryMs(0), signal))) return
    }
    const boot = rows.length === 0 ? '' : await answered(() => processes.bootId())
    if (boot === null) return
    await Promise.all(
      rows.map(({ id, runId, process, bootId }) =>
        // It goes on trying by itself. Nothing of an earlier start of the computer is left.
        ender.end({ id, runId, processes: bootId === boot ? [process] : [] }),
      ),
    )
  }

  const timer = new AbortController()
  await Promise.race([work(), waited(clock, FIRST_ANSWER_MS, timer.signal)])
  timer.abort()
  return { blocked: new Set(store.open().map((row) => row.agentId)), listed: () => listed }
}
