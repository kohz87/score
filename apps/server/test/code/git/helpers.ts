import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { GitChange, GitState } from '@score/contract'

import { createCodeGit, type CodeGit, type CodeGitDeps } from '../../../src/code/git/code-git.ts'
import type { GitRows } from '../../../src/code/git/git-rows.ts'
import type { GitFolder } from '../../../src/code/git/git-run.ts'
import { createUndoStore } from '../../../src/code/git/undo-store.ts'
import { IMAGE_NODE } from '../../../src/runtimes/score/tools/file-script.ts'
import { checkRoot, type RootPolicy } from '../../../src/workspace/policy.ts'
import { rootPolicyFor } from '../../../src/workspace/root-policy.ts'
import type { SandboxEnd, SandboxRequest } from '../../../src/runtimes/score/tools/sandbox.ts'

// Real Git on a folder of the test. In the box's place its program is started here, with exactly the arguments, environment and
// input the box would get; only the image's Node is this one.

export interface Box {
  run(request: SandboxRequest): Promise<SandboxEnd>
  requests: SandboxRequest[]
  /** Runs just before the next start, once. */
  before: ((request: SandboxRequest) => void) | null
  /** The answer of the next start, which then runs nothing. */
  instead: SandboxEnd[]
  /** A folder with another `git`, for what happens between two commands of one start. */
  bin: string | null
  /** Without what the box's older Git doesn't know (2.39). */
  old: boolean
}

/** What the running server asks before any box starts (`start-server-score-sandboxes.ts`). */
export const boxRoot =
  (policy: RootPolicy) =>
  async (folder: string): Promise<string> => {
    const checked = await checkRoot(folder, policy)
    if (!checked.ok) throw new Error(checked.reason)
    return checked.real
  }

/** `policy`: the real one. A folder that it refuses gets no box here either. */
export function createBox(policy: RootPolicy): Box {
  const rootOf = boxRoot(policy)
  const box: Box = {
    ...{ requests: [], before: null, instead: [], bin: null, old: false },
    async run(request) {
      box.requests.push(request)
      const { folder } = request.place
      if ((await rootOf(folder).catch(() => null)) !== folder) return { kind: 'unavailable' }
      const before = box.before
      box.before = null
      before?.(request)
      const made = box.instead.shift()
      if (made) return made
      if (request.program.kind !== 'program') throw new Error('Git needs a program')
      const [file, ...args] = request.program.args
        .filter((arg) => !(box.old && arg.startsWith('GIT_NO_LAZY_FETCH=')))
        .map((arg) => (arg === IMAGE_NODE ? process.execPath : arg))
        .map((arg) => (box.bin && arg.startsWith('PATH=') ? `PATH=${box.bin}:/usr/bin:/bin` : arg))
      const child = spawn(file!, args, { cwd: request.place.folder, env: {} })
      const out: Buffer[] = []
      const err: Buffer[] = []
      child.stdout.on('data', (part: Buffer) => out.push(part))
      child.stderr.on('data', (part: Buffer) => err.push(part))
      child.stdin.on('error', () => undefined)
      child.stdin.end(request.program.stdin)
      const code = await new Promise<number>((resolve) => child.on('close', (n) => resolve(n ?? 1)))
      return { kind: 'exited', code, out: Buffer.concat(out), err: Buffer.concat(err), cut: false }
    },
  }
  return box
}

/**
 * The test's own Git: none of this computer's settings, and a fixed name and time. After a commit Git would look after the repository on its
 * own, in a process that goes on: its `maintenance.lock` came and went while a test compared the folder.
 */
export function gitIn(root: string, args: string[], input?: string | Buffer): string {
  const env = {
    ...{ PATH: '/usr/bin:/bin', HOME: '/nowhere', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' },
    ...{ GIT_AUTHOR_NAME: 'builder', GIT_AUTHOR_EMAIL: 'b@example.com' },
    ...{ GIT_COMMITTER_NAME: 'builder', GIT_COMMITTER_EMAIL: 'b@example.com' },
    ...{ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false' },
  }
  return execFileSync('git', args, {
    cwd: root,
    env,
    input,
    stdio: ['pipe', 'pipe', 'ignore'],
  }).toString('latin1')
}

export const AUTHOR = { name: 'Example Person', email: 'person@example.com' }
export const NO_ROWS: GitRows = { begin: () => 'c1', end: () => undefined }

export interface Work {
  root: string
  home: string
  folder: GitFolder
  box: Box
  git: CodeGit
  told: string[]
  slept: number[]
  clock: { now: number }
  put(name: string, text: string | Buffer): void
  text(name: string): string | null
  run(...args: string[]): string
  /** The state now, and one change of it. */
  state(): Promise<GitState>
}

/** A repository with `a.txt` and `b.txt` committed on `main`; `empty`: without a commit. */
export function work(
  base: string,
  options: { empty?: boolean; deps?: Partial<CodeGitDeps> } = {},
): Work {
  const root = path.join(base, 'folder')
  const home = path.join(base, 'score')
  fs.mkdirSync(root, { recursive: true })
  gitIn(root, ['init', '-q', '-b', 'main'])
  const put = (name: string, text: string | Buffer) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), text)
  }
  if (!options.empty) {
    put('a.txt', 'a\n')
    put('b.txt', 'b\n')
    gitIn(root, ['add', '.'])
    gitIn(root, ['commit', '-qm', 'First'])
  }
  const box = createBox(rootPolicyFor({ home, hermesHome: path.join(base, 'hermes') }))
  const told: string[] = []
  const slept: number[] = []
  const clock = { now: Date.parse('2026-12-23T08:00:00Z') }
  const folder: GitFolder = { ref: 'agent:builder', root, key: 'f'.repeat(64) }
  const git = createCodeGit({
    ...{ sandbox: box, rows: NO_ROWS, undo: createUndoStore(home, () => clock.now) },
    ...{ changed: { tell: (key) => void told.push(key) } },
    sleep: async (ms) => void slept.push(ms),
    ...options.deps,
  })
  return {
    ...{ root, home, folder, box, git, told, slept, clock, put },
    text(name) {
      try {
        return fs.readFileSync(path.join(root, name), 'utf8')
      } catch {
        return null
      }
    },
    run: (...args) => gitIn(root, args),
    state: () => git.state(folder),
  }
}

/** As the person's page would ask: these paths, as this state shows them. */
export const seen = (state: GitState, ...paths: string[]) => ({
  head: state.head,
  files: paths.map((name) => {
    const change = state.changes.find((one) => one.path === name)
    if (!change) throw new Error(`no change at ${name}`)
    return { path: name, entry: change.entry }
  }),
})
export const staged = (state: GitState) =>
  seen(state, ...state.changes.filter((change) => change.staged).map(({ path: name }) => name))
export const kinds = (state: GitState) =>
  Object.fromEntries(
    state.changes.map(({ path: name, kind, staged: s, unstaged: u }: GitChange) => [
      name,
      `${kind}${s ? ' staged' : ''}${u ? ' unstaged' : ''}`,
    ]),
  )
export const refusal = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'done',
    (error: { status?: number; code?: string; message: string }) =>
      `${error.status} ${error.code}: ${error.message}`,
  )
