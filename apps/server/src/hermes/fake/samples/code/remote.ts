import { HttpError } from '../../../../errors.ts'
import type { StoredAsk } from '../../../../code/asks.ts'
import type { GitFolder } from '../../../../code/git/git-run.ts'
import { refusalOf } from '../../../../code/git/refusals.ts'
import type { CodeRemote } from '../../../../code/remote/push-pull.ts'
import type { SampleParts } from '../../../../start-server-code.ts'
import { REMOTE, type MadeRepo } from './repo.ts'

// Push and pull of fake mode's sample: the real questions, and a remote that is a table. No network and no Git.

/** So that one can see that it runs. */
const TAKES_MS = 1500

export function createMadeRemote(
  deps: Pick<SampleParts, 'asks' | 'changed' | 'clock' | 'onError'> & {
    repoOf(folder: { root: string }): MadeRepo
  },
): CodeRemote {
  const { asks, changed, clock, onError, repoOf } = deps
  const { address } = REMOTE
  const folders = new Map<string, GitFolder>()
  const running = new Set<Promise<void>>()
  const stop = new AbortController()
  const known = { push: false, pull: false }

  function seen(folder: GitFolder, head: string | null, branch: string, act: 'pack' | 'aim') {
    const repo = repoOf(folder)
    if (repo.head.id !== head || repo.branch !== branch) throw refusalOf('changed', '', act)
    return repo
  }
  async function open(kind: 'push' | 'pull', folder: GitFolder, card: object) {
    const { ref, key } = folder
    const whole = { address, addressIsNew: !known[kind], ...card }
    const ask = await asks.openAsk(kind, { ref, key }, whole as never)
    folders.set(ask.id, folder)
    return ask
  }
  const allow = (kind: 'push' | 'pull', work: (repo: MadeRepo, ask: StoredAsk) => string) =>
    asks.onAllow(kind, async (ask) => {
      const folder = folders.get(ask.id)
      if (!folder || stop.signal.aborted)
        throw new HttpError(409, 'conflict', 'Nothing was done. Press it again.')
      return {
        store(sqlite) {
          asks.take(sqlite, ask.id, ask.digest)
          return []
        },
        run() {
          known[kind] = true
          // Who pushes there may read there.
          known.pull = true
          folders.delete(ask.id)
          const over = clock
            .sleep(TAKES_MS, stop.signal)
            .then(() => asks.finish(ask.id, { state: 'ok', text: work(repoOf(folder), ask) }))
            // Ended with the server: the next start says that its end isn't known.
            .catch((error: unknown) => (stop.signal.aborted ? undefined : onError(error)))
            .finally(() => {
              running.delete(over)
              changed.tell(folder.key)
            })
          running.add(over)
        },
      }
    })

  allow('push', (repo, { card }) => {
    const { branch } = card as { branch: string }
    repo.there.set(branch, repo.branches.get(branch) ?? repo.head)
    return `Pushed to “${branch}”.`
  })
  allow('pull', () => 'There was nothing new to pull.')

  return {
    ready: Promise.resolve(),
    async push(folder, { head, branch }) {
      const repo = seen(folder, head, branch, 'pack')
      const commits = repo.toPush()
      if (commits.length === 0)
        throw new HttpError(409, 'conflict', 'The remote has all of these commits already.')
      const [first, last] = [commits[0]!.tree, commits.at(-1)!.parent!.tree]
      const names = [...first.keys()].filter((name) => first.get(name) !== last.get(name))
      return open('push', folder, {
        branch,
        commits: commits.map(({ id, message }) => ({ id, subject: message.split('\n')[0]! })),
        ...{ files: names.length, keys: [], searchedAll: true, largeFiles: false },
        ...{ unseen: false, pullFirst: false, ownPrograms: false },
      })
    },
    async pull(folder, { head, branch }) {
      seen(folder, head, branch, 'aim')
      return open('pull', folder, { branch })
    },
    async close() {
      stop.abort()
      await Promise.all(running)
    },
  }
}
