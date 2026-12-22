import { killArgs, killNamedArgs } from './docker-args.ts'
import { askDocker, waited, type DockerClient } from './docker-client.ts'

// Removing containers, and going on until Docker says that they are gone.

/** `id`: its row; null when it has none (the probe's, or one whose row couldn't be written and that never started). */
export interface MadeContainer {
  id: string | null
  runId: string | null
  containerId: string
}

export interface Remover {
  /** One try. False: not known to be gone, and it is tried again until it is. Never throws. */
  remove(container: MadeContainer): Promise<boolean>
  /**
   * One that may have been made though Docker never told its id, so that it was never started. Tried in the background, and
   * for some minutes only: "no such container" can also mean "not yet". After that the next start finds it by its label.
   */
  removeNamed(name: string): void
  /** Those of a run that aren't known to be gone. */
  openOf(runId: string): MadeContainer[]
  /** Ends the tries to come. The rows stay open for the next start. */
  close(): void
}

export const REMOVE_TIMEOUT_MS = 10_000
const RETRY_MS = [1000, 5000, 30_000]
const RETRY_LATER_MS = 60_000
const NAMED_TRIES = 10

/** How long to wait after try number `n`, counted from 0. */
export const retryMs = (n: number): number => RETRY_MS[n] ?? RETRY_LATER_MS

export function createRemover(client: DockerClient, gone: (id: string) => void): Remover {
  const open = new Map<string, MadeContainer>()
  const retried = new Set<string>()
  const closed = new AbortController()

  async function attempt({ id, containerId }: MadeContainer): Promise<boolean> {
    const answer = await askDocker(client, killArgs(containerId), REMOVE_TIMEOUT_MS)
    if (answer === null) return false
    // Docker repeats the id when it is removed. An exit code alone proves nothing: 0 is also said of a missing one.
    const removed = answer.code === 0 && answer.out.trim() === containerId
    if (!removed && !answer.err.toLowerCase().includes(`no such container: ${containerId}`))
      return false
    if (!open.has(containerId)) return true
    try {
      if (id !== null) gone(id)
    } catch {
      return false
    }
    open.delete(containerId)
    return true
  }

  async function retry(container: MadeContainer): Promise<void> {
    if (retried.has(container.containerId)) return
    retried.add(container.containerId)
    for (let n = 0; open.has(container.containerId); n += 1) {
      if (!(await waited(client.clock, retryMs(n), closed.signal))) break
      if (open.has(container.containerId)) await attempt(container)
    }
    retried.delete(container.containerId)
  }

  async function attemptNamed(name: string): Promise<void> {
    for (let n = 0; n < NAMED_TRIES && !closed.signal.aborted; n += 1) {
      const answer = await askDocker(client, killNamedArgs(name), REMOVE_TIMEOUT_MS)
      if (answer?.code === 0 && answer.out.trim() === name) return
      await waited(client.clock, retryMs(n), closed.signal)
    }
  }

  return {
    removeNamed: (name) => void attemptNamed(name),
    async remove(container) {
      open.set(container.containerId, container)
      if (await attempt(container)) return true
      void retry(container)
      return false
    },
    openOf: (runId) => [...open.values()].filter((container) => container.runId === runId),
    close: () => closed.abort(),
  }
}
