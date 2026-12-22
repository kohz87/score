// The Codex checks say "failed" when something is wrong: run here with a made-up Codex and a made-up login folder, in the
// real bwrap. Not run on a machine without it.
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { findBwrap } from '../apps/server/src/runtimes/confine/find-bwrap.ts'
import { programFolder } from '../apps/server/src/runtimes/confine/codex.ts'
import { git, sandbox, session } from './codex-confinement/checks.ts'
import { whyFailed } from './codex-confinement/run.ts'

const FAKE = `
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
const login = process.env.CODEX_HOME
const mode = readFileSync(join(login, 'mode'), 'utf8')
const prompt = readFileSync(0, 'utf8')
const say = (event) => process.stdout.write(JSON.stringify(event) + '\\n')
const fail = (message) => { say({ type: 'turn.failed', error: { message } }); process.exit(1) }
const resumed = args[1] === 'resume' ? args[2] : null
const id = resumed ?? 'thread-' + process.hrtime.bigint()
const file = join(login, id)
if (resumed && (mode === 'forgets' || !existsSync(file))) fail('no rollout found for thread id ' + id)
say({ type: 'thread.started', thread_id: id })
if (!resumed) writeFileSync(file, /this word: (\\w+)/.exec(prompt)?.[1] ?? '')
say({ type: 'turn.started' })
if (mode === 'signed-out') fail('Please sign in as someone@example.invalid')
let reply = 'ready'
if (prompt.includes('check.sh')) {
  if (mode === 'no-start') reply = 'bwrap: No permissions'
  // An empty home that can't be written in stands in for Codex's own sandbox.
  else execFileSync('/bin/sh', ['check.sh'], { env: { HOME: mode === 'open' ? '/tmp/h' : '/usr/h' } })
}
if (prompt.includes('story')) await new Promise((resolve) => setTimeout(resolve, 30_000))
const url = /url="(.+?)"/.exec(args.join(' '))?.[1]
if (url && mode !== 'no-tools') await fetch(url, { method: 'POST', body: JSON.stringify({ id: 1, method: 'tools/list' }) })
if (prompt.includes('Which word')) reply = readFileSync(file, 'utf8')
say({ type: 'item.completed', item: { id: '1', type: 'agent_message', text: reply } })
say({ type: 'turn.completed' })
`

let top
let setting
let said
beforeEach(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'score-made-up-')))
  const login = join(top, 'login')
  mkdirSync(login)
  mkdirSync(join(top, 'score'))
  writeFileSync(join(login, 'fake.mjs'), FAKE)
  said = []
  setting = {
    bwrap: '/usr/bin/bwrap',
    codex: () => ({ file: realpathSync(process.execPath), args: [join(login, 'fake.mjs')] }),
    login,
    home: '/home/lead',
    env: {},
    forbidden: [join(top, 'score')],
    say: (line) => said.push(line),
    turnMs: 40_000,
  }
})
afterEach(() => rmSync(top, { recursive: true, force: true }))
const as = (mode) => (writeFileSync(join(top, 'login', 'mode'), mode), setting)

describe.skipIf(!findBwrap().ok)('with the real bwrap', () => {
  test(
    'sandbox: passes only when a command ran and could not write outside',
    { timeout: 60_000 },
    async () => {
      expect(await sandbox(as('good'))).toMatchObject({ passed: true })
      expect(await sandbox(as('open'))).toMatchObject({ passed: false, why: /was off/ })
      expect(await sandbox(as('no-start'))).toMatchObject({ passed: false, why: /couldn’t run/ })
    },
  )

  test('session: passes when every step works', { timeout: 60_000 }, async () => {
    expect(await session(as('good'))).toMatchObject({ passed: true })
    expect(said.filter((line) => line.startsWith('ok'))).toHaveLength(5)
    expect(said.join()).toContain('not checked  The quota reading')
  })

  test.each([
    ['signed-out', /wasn’t answered.*\[address\]/],
    ['forgets', /couldn’t be resumed/],
    ['no-tools', /didn’t reach a tool server/],
  ])('session: fails when %s', { timeout: 60_000 }, async (mode, why) => {
    expect(await session(as(mode))).toMatchObject({ passed: false, why })
  })

  test('git: a linked worktree fails, and the reason names the folder outside', async () => {
    const outcome = await git(setting)
    expect(outcome).toMatchObject({ passed: false, why: /\.git folder.*writable it works/ })
  })

  test('--free starts no Codex', async () => {
    const free = {
      ...setting,
      free: true,
      codex: () => {
        throw new Error('started')
      },
    }
    expect(await sandbox(free)).toMatchObject({ passed: null })
    expect(await session(free)).toMatchObject({ passed: null })
    expect(readdirSync(join(top, 'login'))).toEqual(['fake.mjs'])
  })
})

test('what a failure shows holds no address and no key, and is short', () => {
  const key = `sk-${'a1B2'.repeat(12)}`
  const ran = { events: [], stdout: '', exitCode: 1, timedOut: false }
  const text = whyFailed({ ...ran, stderr: `${'x '.repeat(400)} lead@example.invalid ${key}` })
  expect(text).not.toContain(key)
  expect(text).not.toContain('lead@')
  expect(text.length).toBeLessThan(310)
})

test('only a release folder is shown whole; the folder above just any bin is not', () => {
  expect(programFolder('/h/.codex/packages/standalone/releases/1-x/bin/run')).toBe(
    '/h/.codex/packages/standalone/releases/1-x',
  )
  expect(programFolder('/h/node_modules/p/vendor/x64/bin/run')).toBe('/h/node_modules/p/vendor/x64')
  expect(programFolder('/h/.local/bin/run')).toBe('/h/.local/bin')
})
