import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { CodingPermission } from '@score/contract'
import { antigravityDriver } from '../../src/runtimes/coding/antigravity.ts'
import {
  forgetAgentFolder,
  lockTurn,
  type LockDeps,
  type LockRequest,
} from '../../src/runtimes/coding/turn-lock.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'
import { base } from './coding-drivers-helpers.ts'
import { standIn, type StandIn } from './turn-lock-standin.ts'

// RT.CC-4: what is started for a turn of Antigravity, and when nothing is. No process is made here.

const SIX = ['brain', 'conversations', 'log', 'presence', 'implicit', 'crashes']
let dir: string
let home: string
let workspace: string
let made: StandIn
let agy: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'score-lock-')))
  home = join(dir, 'home')
  workspace = join(dir, 'ws')
  mkdirSync(home)
  mkdirSync(workspace)
  made = standIn(dir, home)
  agy = join(made.person, '.local/bin/agy')
  mkdirSync(join(made.person, '.local/bin'), { recursive: true })
  writeFileSync(agy, 'made up')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const fine: LockDeps = {
  find: () => ({ ok: true, path: '/usr/bin/bwrap' }),
  holds: () => Promise.resolve(null),
}
const request = (change: Partial<LockRequest> = {}): LockRequest => ({
  agentId: 'agy1',
  permission: 'read-only',
  workspace,
  program: { file: agy, args: [] },
  scoreHome: home,
  person: made.person,
  policy: defaultRootPolicy([home]),
  ...change,
})
/** What the person would read, or the command. */
async function lock(change: Partial<LockRequest> = {}, deps = fine) {
  const { permission } = request(change)
  const locked = await lockTurn(request(change), deps)
  if (!locked.ok) return locked
  return locked.wrap(
    antigravityDriver.buildArgs({
      ...base,
      workspace,
      prompt: 'hello',
      permission: permission as Exclude<CodingPermission, 'full'>,
    }),
  )
}
const refusal = async (change: Partial<LockRequest> = {}, deps = fine) => {
  const result = await lock(change, deps)
  if (result.ok) throw new Error('It would have started.')
  expect(result.message).toMatch(
    /^Antigravity didn’t start, because Score can’t lock it into its folder: /,
  )
  return result.message
}

test.each([
  ['read-only', '--ro-bind-fd', 'plan'],
  ['workspace-write', '--bind-fd', 'accept-edits'],
] as const)('the whole command line of a turn at %s', async (permission, bind, mode) => {
  const result = await lock({ permission })
  if (!result.ok) throw new Error(result.message)
  const { command } = result
  const own = join(made.person, '.gemini')
  const names = realpathSync('/etc/resolv.conf')
  expect(command).toEqual({
    file: '/usr/bin/bwrap',
    env: {},
    cwd: '/',
    open: [names, workspace, agy, own, ...SIX.map((six) => join(made.kept('agy1'), six))],
    args: [
      '--unshare-all',
      '--share-net',
      '--die-with-parent',
      '--new-session',
      '--clearenv',
      ...['--setenv', 'PATH', '/usr/bin:/bin'],
      ...['--setenv', 'HOME', made.person],
      ...['--setenv', 'LANG', 'C.UTF-8'],
      ...['--ro-bind', '/usr', '/usr'],
      ...['--symlink', 'usr/bin', '/bin'],
      ...['--symlink', 'usr/lib', '/lib'],
      ...['--symlink', 'usr/lib64', '/lib64'],
      ...['--ro-bind', '/etc', '/etc'],
      ...['--proc', '/proc'],
      ...['--dev', '/dev'],
      ...['--tmpfs', '/tmp'],
      ...['--tmpfs', '/home'],
      ...['--ro-bind-fd', '4', names],
      ...[bind, '5', workspace],
      ...['--ro-bind-fd', '6', agy],
      ...['--ro-bind-fd', '7', own],
      ...SIX.flatMap((six, at) => ['--bind-fd', String(8 + at), join(own, 'antigravity-cli', six)]),
      ...['--chdir', workspace, '--', agy],
      ...['-p', 'hello', '--output-format', 'stream-json', '--mode', mode, '--sandbox'],
    ],
  })
  // The agent's folders are this user's alone.
  for (const folder of [join(home, 'coding/agy1'), ...command.open!.slice(-6)])
    expect(statSync(folder).mode & 0o777, folder).toBe(0o700)
})

test('in a Git project its .git stays read-only at the writing level, as a folder and as the file of a worktree', async () => {
  const git = join(workspace, '.git')
  const lines = async (permission: 'read-only' | 'workspace-write') => {
    const result = await lock({ permission })
    if (!result.ok) throw new Error(result.message)
    const { args, open } = result.command
    return { at: args.indexOf(git), args, open }
  }
  expect((await lines('workspace-write')).at).toBe(-1)
  for (const make of [() => mkdirSync(git), () => writeFileSync(git, 'gitdir: /elsewhere')]) {
    rmSync(git, { recursive: true, force: true })
    make()
    const { at, args, open } = await lines('workspace-write')
    expect(args.slice(at - 5, at + 1)).toEqual([
      '--bind-fd',
      '5',
      workspace,
      '--ro-bind-fd',
      '6',
      git,
    ])
    expect(open![2]).toBe(git)
    expect((await lines('read-only')).at).toBe(-1)
  }
  rmSync(git)
  symlinkSync(home, git)
  expect(await refusal({ permission: 'workspace-write' })).toMatch(/reached through a link/)
})

test('without bwrap, or when the lock was seen not to hold, there is no turn and the person reads what to do', async () => {
  const none: LockDeps = { ...fine, find: () => ({ ok: false, reason: 'bwrap is missing.' }) }
  expect(await refusal({}, none)).toBe(
    'Antigravity didn’t start, because Score can’t lock it into its folder: bwrap is missing. Install the system’s package bubblewrap, then send the message again.',
  )
  const leaks: LockDeps = { ...fine, holds: () => Promise.resolve('A program could read a key.') }
  expect(await refusal({}, leaks)).toMatch(/A program could read a key\.$/)
  expect(existsSync(join(home, 'coding'))).toBe(false)
})

test('full access has no lock, so it has no turn', async () => {
  const locked = await lockTurn(request({ permission: 'full' }), fine)
  expect(locked).toMatchObject({ ok: false, message: expect.stringMatching(/full access\.$/) })
})

test('a folder that Antigravity hasn’t made yet: start it once in a terminal, and Score makes nothing there', async () => {
  for (const six of SIX) {
    const place = join(made.person, '.gemini/antigravity-cli', six)
    renameSync(place, `${place}-away`)
    expect(await refusal()).toMatch(
      new RegExp(`${six} is missing\\)\\. Start agy once in a terminal, then send`),
    )
    expect(existsSync(place)).toBe(false)
    renameSync(`${place}-away`, place)
  }
  expect((await lock()).ok).toBe(true)
})

test('a link in place of any folder is refused, on both sides', async () => {
  const other = join(dir, 'other')
  mkdirSync(other)
  expect((await lock()).ok).toBe(true)
  const top = join(made.person, '.gemini')
  const places = [
    top,
    join(top, 'antigravity-cli'),
    join(top, 'antigravity-cli/brain'),
    join(home, 'coding'),
    join(home, 'coding/agy1'),
    made.kept('agy1'),
    join(made.kept('agy1'), 'log'),
  ]
  for (const place of places) {
    renameSync(place, `${place}-away`)
    symlinkSync(`${place}-away`, place)
    expect(await refusal(), place).toMatch(/link/)
    rmSync(place)
    renameSync(`${place}-away`, place)
  }
  symlinkSync(workspace, join(dir, 'ws-link'))
  expect(await refusal({ workspace: join(dir, 'ws-link') })).toMatch(/link/)
  expect((await lock()).ok).toBe(true)
})

test('nothing is made behind a link that lies where an agent’s folders go', async () => {
  const other = join(dir, 'other')
  mkdirSync(other)
  symlinkSync(other, join(home, 'coding'))
  expect(await refusal()).toMatch(/is a link or a file/)
  expect(readdirSync(other)).toEqual([])
})

test('a workspace that holds or lies in the sign-in’s folder is refused, and an ID that is no name', async () => {
  for (const path of [made.person, join(made.person, '.gemini/antigravity-cli')])
    await refusal({ workspace: path })
  expect(await refusal({ agentId: '../other' })).toMatch(/ID/)
  expect(existsSync(join(home, 'other'))).toBe(false)
})

test('what is kept for an agent goes with it, and a link in it is not followed', async () => {
  for (const agentId of ['agy1', 'agy2']) expect((await lock({ agentId })).ok).toBe(true)
  symlinkSync(workspace, join(made.kept('agy1'), 'log/link'))
  writeFileSync(join(workspace, 'mine.txt'), 'mine')
  forgetAgentFolder(home, 'agy1')
  expect(existsSync(join(home, 'coding/agy1'))).toBe(false)
  expect(existsSync(made.kept('agy2'))).toBe(true)
  expect(existsSync(join(workspace, 'mine.txt'))).toBe(true)
  expect(() => forgetAgentFolder(home, '..')).toThrow()
})
