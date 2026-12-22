import { isContainerId, listArgs } from './docker-args.ts'
import { askDocker, waited, type DockerClient } from './docker-client.ts'
import { createRemover } from './removal.ts'

// What an earlier server left: every container with this installation's label, and every row that is still open. It runs
// once, before any turn is admitted (RT-runtime.md 3.5).

export interface OpenSandbox {
  id: string
  runId: string
  agentId: string
  containerId: string
}

export interface CleanUpDeps extends DockerClient {
  store: { open(): OpenSandbox[]; gone(id: string): void }
  installationId: string
  /** Ends the tries to come. */
  signal: AbortSignal
}

export interface CleanUp {
  /** The agents of rows that aren't known to be gone. They may take a turn once the store has no open row of theirs. */
  blocked: ReadonlySet<string>
  /** Whether Docker has said what was left. Until then no sandbox may be made: it would be removed with the rest. */
  listed(): boolean
}

/** How long the server's start may wait for Docker. */
export const FIRST_ANSWER_MS = 10_000
const RETRY_MS = [1000, 5000, 30_000]
const RETRY_LATER_MS = 60_000
/** Removed at once. */
const TOGETHER = 8

export async function cleanUp(deps: CleanUpDeps): Promise<CleanUp> {
  const rows = new Map(deps.store.open().map((row) => [row.containerId, row]))
  const remover = createRemover(deps, (id) => deps.store.gone(id))
  deps.signal.addEventListener('abort', () => remover.close(), { once: true })
  let listed = false

  /** False: Docker didn't say. */
  async function list(): Promise<string[] | null> {
    const answer = await askDocker(deps, listArgs(deps.installationId), FIRST_ANSWER_MS)
    if (answer?.code !== 0) return null
    const ids = answer.out.split('\n').filter((line) => line !== '')
    return ids.every(isContainerId) ? ids : null
  }

  async function work(): Promise<void> {
    let found = await list()
    for (let n = 0; found === null; n += 1) {
      if (!(await waited(deps.clock, RETRY_MS[n] ?? RETRY_LATER_MS, deps.signal))) return
      found = await list()
    }
    listed = true
    // From here on the containers are known by their ids, so none that is made later is touched.
    const left = [...new Set([...rows.keys(), ...found])]
    const next = async () => {
      for (let id = left.shift(); id !== undefined; id = left.shift()) {
        if (deps.signal.aborted) return
        const row = rows.get(id)
        // It goes on trying by itself.
        await remover.remove({ id: row?.id ?? null, runId: row?.runId ?? null, containerId: id })
      }
    }
    await Promise.all(Array.from({ length: TOGETHER }, next))
  }

  const timer = new AbortController()
  await Promise.race([work(), waited(deps.clock, FIRST_ANSWER_MS, timer.signal)])
  timer.abort()
  return { blocked: new Set(deps.store.open().map((row) => row.agentId)), listed: () => listed }
}
