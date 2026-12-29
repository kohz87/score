import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { CodeAsk, PushCard } from '@score/contract'
import { createAsks, type CodeAsks } from '../../../src/code/asks.ts'
import { createGitTransfer } from '../../../src/code/git/transfer.ts'
import type { GitFolder } from '../../../src/code/git/git-run.ts'
import { checkAddress, type AddressCheck } from '../../../src/code/remote/address.ts'
import {
  createCodeRemote,
  type CodeRemote,
  type CodeRemoteDeps,
} from '../../../src/code/remote/push-pull.ts'
import { createRemoteGit, type RemoteGit } from '../../../src/code/remote/remote-git.ts'
import { folderKey } from '../../../src/workspace/agent-workspace.ts'
import { MadeUpClock } from '../../score/docker-made-up.ts'
import { createBox, gitIn, NO_ROWS, type Box } from '../git/helpers.ts'
import { AGENT, place, type Place } from '../helpers.ts'

// Push and pull with real Git on folders of the test: the agents' folder, the box in which its program runs, a person's home of
// its own that is empty, and a bare repository on this disk as the remote. No network, and nothing of this computer's Git.

export interface World {
  at: Place
  box: Box
  clock: MadeUpClock
  folder: GitFolder
  /** The person's home folder. */
  person: string
  /** Score's own folder. */
  home: string
  /** The remote, a folder. */
  bare: string
  /** Git in the agents' folder, and in the remote. */
  run(...args: string[]): string
  there(...args: string[]): string
  put(name: string, text: string | Buffer): void
  /** A commit in the agents' folder. */
  commit(name: string, text: string | Buffer, subject?: string): string
  head(): string
  /** What the branch is at the remote; null: there is none. */
  arrived(branch?: string): string | null
}

/** One commit on `main`, and `origin` that is an empty repository. */
export function world(at = place()): World {
  const box = createBox(at.policy)
  const person = path.join(at.home, 'home')
  const bare = path.join(at.home, 'remote.git')
  fs.mkdirSync(person, { recursive: true })
  const run = (...args: string[]) => gitIn(at.own, args)
  const there = (...args: string[]) => gitIn(bare, args)
  gitIn(at.home, ['init', '-q', '--bare', '-b', 'main', bare])
  run('init', '-q', '-b', 'main')
  run('remote', 'add', 'origin', bare)
  const put = (name: string, text: string | Buffer) => {
    fs.mkdirSync(path.dirname(path.join(at.own, name)), { recursive: true })
    fs.writeFileSync(path.join(at.own, name), text)
  }
  const head = () => run('rev-parse', 'HEAD').trim()
  const commit = (name: string, text: string | Buffer, subject = `Change ${name}`) => {
    put(name, text)
    run('add', '-f', name)
    run('commit', '-qm', subject)
    return head()
  }
  commit('a.txt', 'a\n', 'First')
  const clock = new MadeUpClock()
  clock.time = Date.parse('2026-12-23T08:00:00.000Z')
  return {
    ...{ at, box, clock, person, home: path.join(at.home, '.score'), bare, run, there, put },
    ...{ commit, head, folder: { ref: AGENT, root: at.own, key: folderKey(at.own) } },
    arrived(branch = 'main') {
      try {
        return there('rev-parse', '--verify', '-q', `refs/heads/${branch}`).trim()
      } catch {
        return null
      }
    },
  }
}

/** Also a folder of the test, beside the two real forms. */
export const testAddress = (address: string): AddressCheck =>
  /^(?:\/|http:\/\/127\.0\.0\.1:)/.test(address) ? { ok: true } : checkAddress(address)

export interface Server {
  asks: CodeAsks
  remote: CodeRemote
  errors: unknown[]
  told: string[]
}
export function serve(
  { at, box, clock, person, home }: World,
  deps: Partial<CodeRemoteDeps> = {},
  options: { wrap?: (git: RemoteGit) => RemoteGit; ingest?: Pick<Place['ingest'], 'submit'> } = {},
): Server {
  const errors: unknown[] = []
  const told: string[] = []
  const onError = (error: unknown) => void errors.push(error)
  const common = { db: at.db, folders: at.folders, clock, onError }
  const asks = createAsks({ ...common, ingest: options.ingest ?? at.ingest })
  const git = createRemoteGit({
    ...{ home, clock, protocolsOfTests: 'file:http' },
    person: { HOME: person, PATH: '/usr/bin:/bin' },
  })
  const sleep = async () => undefined
  const remote = createCodeRemote({
    ...{ ...common, home, asks, git: options.wrap?.(git) ?? git },
    transfer: createGitTransfer({ sandbox: box, rows: NO_ROWS, sleep }),
    changed: { tell: (key) => void told.push(key) },
    addressesOfTests: testAddress,
    ...deps,
  })
  return { asks, remote, errors, told }
}

export const askNow = ({ asks }: Pick<Server, 'asks'>, id: string): CodeAsk =>
  asks.list().find((ask) => ask.id === id)!
/** Until the push or pull is over, in real time: real Git works on it. */
export async function ended(server: Server, id: string): Promise<NonNullable<CodeAsk['result']>> {
  for (let n = 0; n < 4000; n += 1) {
    const { result } = askNow(server, id)
    if (result) return result
    await wait(5)
  }
  throw new Error('It takes too long')
}
export const allow = async (server: Server, { id, digest }: CodeAsk) => {
  await server.asks.answer(id, 'allow', digest)
  return ended(server, id)
}
export const press = (server: Server, way: 'push' | 'pull', at: World, branch = 'main') =>
  server.remote[way](at.folder, { head: at.head(), branch })
export const cardOf = (ask: CodeAsk): PushCard => {
  if (ask.kind !== 'push') throw new Error('not a push')
  return ask.card
}
/** Another person pushes to the remote. */
export function elsewhere(at: World, name: string, text: string, branch = 'main'): string {
  const other = path.join(at.at.home, `other-${Math.random().toString(36).slice(2)}`)
  gitIn(at.at.home, ['clone', '-q', at.bare, other])
  fs.writeFileSync(path.join(other, name), text)
  gitIn(other, ['add', '.'])
  gitIn(other, ['commit', '-qm', `Elsewhere ${name}`])
  gitIn(other, ['push', '-q', 'origin', `HEAD:refs/heads/${branch}`])
  return gitIn(other, ['rev-parse', 'HEAD']).trim()
}
