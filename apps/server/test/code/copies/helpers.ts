import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createCopyGit } from '../../../src/code/copies/copy-git.ts'
import { createCopyStore, type Chat, type CopyStore } from '../../../src/code/copies/copy-store.ts'
import {
  createWorkCopies,
  type WorkCopies,
  type WorkCopiesDeps,
} from '../../../src/code/copies/work-copies.ts'
import { makeCheckSpawner } from '../../../src/runtimes/check/spawn-check.ts'
import { realDisk } from '../../../src/runtimes/score/sandbox/disk-guard.ts'
import type { RootPolicy } from '../../../src/workspace/policy.ts'
import { insertRow } from '../../db-helpers.ts'
import { gitIn, NO_ROWS } from '../git/helpers.ts'
import { NOW } from '../helpers.ts'
import { world, type World } from '../remote/helpers.ts'

// Copies of a project with real Git on folders of the test. `builder` is a coding agent with one chat, and its folder is the
// project. In it are files that Git ignores, one of them by a rule that only this computer has.

export const CHAT: Chat = { jobId: 'job', agentId: 'builder' }
/** No copy may ever have one of these. */
export const IGNORED = ['settings.env', 'uploads/person.txt', 'data.sqlite', 'local-only.txt']
export const SECRET = 'kept-in-the-project'

export interface Copies {
  at: World
  copies: WorkCopies
  store: CopyStore
  errors: unknown[]
  /** The folder of the agents' workspaces, and Score's place in it. */
  base: string
  place: string
  policy: RootPolicy
  /** Another server on the same disk and database. */
  server(deps?: Partial<WorkCopiesDeps>): WorkCopies
  /** The next job from the project as it is now. */
  start(branch?: string): ReturnType<WorkCopies['startJob']>
  busy(on: boolean): void
}

export function copies(deps: Partial<WorkCopiesDeps> = {}, at = world()): Copies {
  const { db } = at.at
  const person = at.at.home
  const base = path.join(person, 'workspaces')
  fs.mkdirSync(base)
  fs.mkdirSync(at.home, { recursive: true })
  at.put('.gitignore', '*.env\nuploads/\n*.sqlite\nnode_modules/\n')
  at.run('add', '.gitignore')
  at.run('commit', '-qm', 'Ignore')
  fs.mkdirSync(path.join(at.at.own, '.git/info'), { recursive: true })
  fs.writeFileSync(path.join(at.at.own, '.git/info/exclude'), 'local-only.txt\n')
  for (const name of IGNORED) at.put(name, SECRET)

  insertRow(db.sqlite, 'coding_agents', {
    ...{ id: 'builder', name: 'Builder', runtime: 'claude-code', workspace: at.at.own },
    ...{ permission: 'workspace-write', color: '#000000', shape: 'ball', created_at: NOW },
  })
  insertRow(db.sqlite, 'rooms', {
    ...{
      id: 'room',
      name: 'Room',
      kind: 'direct',
      members: '["builder"]',
      created_at: NOW,
      updated_at: NOW,
    },
  })
  db.sqlite.prepare("UPDATE jobs SET id = 'job' WHERE room_id = 'room'").run()

  const policy: RootPolicy = {
    ...{ home: person, forbidden: ['.score', '.ssh'].map((name) => path.join(person, name)) },
  }
  const errors: unknown[] = []
  const server = (more: Partial<WorkCopiesDeps> = {}) =>
    createWorkCopies({
      ...{ db, home: at.home, base: () => base, policy, folders: at.at.folders },
      claude: path.join(person, '.claude'),
      git: createCopyGit({ sandbox: at.box, rows: NO_ROWS, sleep: async () => {}, home: at.home }),
      ...{ spawn: makeCheckSpawner(policy), disk: { ...realDisk, free: async () => 2 ** 50 } },
      ...{ clock: () => at.clock.now(), onError: (error) => void errors.push(error) },
      kick: () => undefined,
      ...deps,
      ...more,
    })
  const mine = server()
  return {
    store: createCopyStore(db, () => at.clock.now()),
    ...{ at, copies: mine, errors, base, place: path.join(base, '_copies'), policy, server },
    async start(branch) {
      return mine.startJob(CHAT, { seen: await mine.look(CHAT), ...(branch && { branch }) })
    },
    busy(on) {
      db.sqlite.prepare('DELETE FROM message_runs').run()
      if (!on) return
      db.sqlite.prepare('DELETE FROM messages').run()
      message(at, 'm')
      insertRow(db.sqlite, 'message_runs', {
        ...{ message_id: 'reply:t', turn_id: 't', parent_message_id: 'm', chain_id: 'm' },
        ...{ room_id: 'room', agent_id: 'builder', state: 'active', hop: 0, input: 'x' },
        ...{ job_id: 'job', agents: '[]', created_at: NOW },
      })
    },
  }
}
export function message(at: World, id: string): void {
  insertRow(at.at.db.sqlite, 'messages', {
    ...{ id, room_id: 'room', author_kind: 'you', to: '[]', parts: '[]', refs: '[]' },
    ...{ streaming: 0, created_at: NOW, updated_at: NOW, job_id: 'job' },
  })
}

/** The test's own Git in a copy, as the agent would use it there. */
export const inCopy = (root: string, ...args: string[]) => gitIn(root, args)
export function commitIn(root: string, name: string, text: string): string {
  fs.writeFileSync(path.join(root, name), text)
  gitIn(root, ['add', '-f', name])
  gitIn(root, ['commit', '-qm', `Change ${name}`])
  return gitIn(root, ['rev-parse', 'HEAD']).trim()
}

/** Every name below a folder with its kind, rights and bytes, `.git` too; `but` and what is in it is left out. */
export function everything(root: string, but: readonly string[] = []): Record<string, string> {
  const found: Record<string, string> = {}
  const walk = (folder: string) => {
    for (const name of fs.readdirSync(folder).sort()) {
      const file = path.join(folder, name)
      if (but.includes(file)) continue
      const st = fs.lstatSync(file)
      const rel = path.relative(root, file)
      if (st.isSymbolicLink()) found[rel] = `link ${fs.readlinkSync(file)}`
      else if (st.isDirectory()) {
        found[rel] = `folder ${st.mode}`
        walk(file)
      } else
        found[rel] =
          `${st.mode} ${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`
    }
  }
  walk(root)
  return found
}

/** A `git` that does something else for one command, once. */
export function failing({ at }: Copies, command: string, script: string): string {
  const bin = path.join(at.at.home, `bin-${command}`)
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(
    path.join(bin, 'git'),
    `#!/bin/sh\nfor one in "$@"; do if [ "$one" = ${command} ] && [ ! -e ${bin}/done ]; then touch ${bin}/done; ${script}; fi; done\nexec /usr/bin/git "$@"\n`,
    { mode: 0o755 },
  )
  return bin
}
