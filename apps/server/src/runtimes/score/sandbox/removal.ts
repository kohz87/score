import { killArgs, killNamedArgs } from './docker-args.ts'
import { askDocker, waited, type DockerClient } from './docker-client.ts'
import { createUntilGone, retryMs, type UntilGone } from './until-gone.ts'

// Removing containers, and going on until Docker says that they are gone.

/** `id`: its row; null when it has none (the probe's, or one whose row couldn't be written and that never started). */
export interface MadeContainer {
  id: string | null
  /** Null: a person's command has it, or nobody. */
  runId: string | null
  codeCommandId?: string | undefined
  containerId: string
}

export interface Remover extends UntilGone<MadeContainer> {
  /**
   * One that may have been made though Docker never told its id, so that it was never started. Tried in the background, and
   * for some minutes only: "no such container" can also mean "not yet". After that the next start finds it by its label.
   */
  removeNamed(name: string): void
}

export const REMOVE_TIMEOUT_MS = 10_000
const NAMED_TRIES = 10

export function createRemover(client: DockerClient, gone: (id: string) => void): Remover {
  const closed = new AbortController()
  const containers = createUntilGone<MadeContainer>(client.clock, closed, {
    key: ({ containerId }) => containerId,
    async attempt({ containerId }) {
      const answer = await askDocker(client, killArgs(containerId), REMOVE_TIMEOUT_MS)
      if (answer === null) return false
      // Docker repeats the id when it is removed. An exit code alone proves nothing: 0 is also said of a missing one.
      const removed = answer.code === 0 && answer.out.trim() === containerId
      return removed || answer.err.toLowerCase().includes(`no such container: ${containerId}`)
    },
    gone: ({ id }) => void (id !== null && gone(id)),
  })

  async function attemptNamed(name: string): Promise<void> {
    for (let n = 0; n < NAMED_TRIES && !closed.signal.aborted; n += 1) {
      const answer = await askDocker(client, killNamedArgs(name), REMOVE_TIMEOUT_MS)
      if (answer?.code === 0 && answer.out.trim() === name) return
      await waited(client.clock, retryMs(n), closed.signal)
    }
  }

  return { ...containers, removeNamed: (name) => void attemptNamed(name) }
}
