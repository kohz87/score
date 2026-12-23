import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import { CodingSignIn, type SIGN_IN_LIMITS } from '../../src/runtimes/coding/sign-in.ts'
import { FAKE_CLI } from './coding-fixtures.ts'
import { alive } from './coding-process-helpers.ts'

// RT.CX-1 with real processes: the fake `codex login`, through the launcher a coding run uses. No network, no Codex.
vi.setConfig({ testTimeout: 60_000 })
let dir: string
let log: string
let signIn: CodingSignIn
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-sign-in-'))
  log = join(dir, 'pids')
})
afterEach(async () => {
  await signIn.close()
  rmSync(dir, { recursive: true, force: true })
})

function make(env: Record<string, string> = {}, limits: Partial<typeof SIGN_IN_LIMITS> = {}) {
  const locator = new CliLocator({
    fakeCli: FAKE_CLI,
    env: {
      PATH: process.env.PATH ?? '',
      CODEX_HOME: join(dir, 'codex'),
      SCORE_CODING_FAKE_LOGIN_LOG: log,
      SCORE_CODING_FAKE_LOGIN_MS: '100',
      ...Object.fromEntries(
        Object.entries(env).map(([name, value]) => [`SCORE_CODING_FAKE_${name}`, value]),
      ),
    },
  })
  signIn = new CodingSignIn({ locator, limits, graceMs: 200 })
  return signIn
}
const pids = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(Number) : [])
const until = (state: string) =>
  vi.waitFor(
    async () => {
      const { run } = await signIn.view()
      expect(run?.state).toBe(state)
      return run
    },
    { timeout: 40_000, interval: 25 },
  )
const nothingLeft = () => {
  expect(pids().length).toBeGreaterThan(0)
  expect(pids().filter(alive)).toEqual([])
}

test('the whole way: code, address and time, then signed in, and a second start finds the first', async () => {
  make({ LOGIN_MS: '1500' })
  expect(await signIn.view()).toEqual({ status: 'signed_out', run: null })
  await signIn.start()
  const first = (await signIn.view()).run!
  await signIn.start()
  const shown = await until('waiting')
  expect(shown).toMatchObject({
    id: first.id,
    address: 'https://auth.openai.com/codex/device',
    code: 'TEST-00000',
  })
  const { secondsLeft } = shown as { secondsLeft: number }
  expect(secondsLeft).toBeGreaterThan(850)
  expect(secondsLeft).toBeLessThanOrEqual(900)
  expect(await until('ended')).toMatchObject({ outcome: 'signed_in' })
  expect((await signIn.view()).status).toBe('signed_in')
  expect(pids()).toHaveLength(1)
  nothingLeft()
  // It would sign out first.
  await expect(signIn.start()).rejects.toMatchObject({ status: 409 })
})

test.each([
  ['refused', 'refused'],
  ['other-host', 'unrecognised'],
  ['broken', 'failed'],
] as const)('%s ends as %s, and none of the program’s words come out', async (login, outcome) => {
  make({ LOGIN: login })
  await signIn.start()
  expect(await until('ended')).toMatchObject({ outcome })
  expect(JSON.stringify(await signIn.view())).not.toMatch(/secret|example/)
  nothingLeft()
})

test('no code in time, and no end in time', async () => {
  make({ LOGIN: 'silent' }, { promptMs: 1500 })
  await signIn.start()
  expect(await until('ended')).toMatchObject({ outcome: 'unrecognised' })
  await signIn.close()
  make({ LOGIN_MS: '60000' }, { totalMs: 2500 })
  await signIn.start()
  expect(await until('ended')).toMatchObject({ outcome: 'expired' })
  nothingLeft()
})

test.each(['ok', 'stubborn', 'orphan'])('Cancel leaves no process (%s)', async (login) => {
  make({ LOGIN: login, LOGIN_MS: '60000' })
  await signIn.start()
  const run = await until('waiting')
  signIn.cancel(run!.id)
  expect((await signIn.view()).run).toEqual({ id: run!.id, state: 'ending' })
  expect(await until('ended')).toMatchObject({ outcome: 'cancelled' })
  nothingLeft()
})

test('a server that stops takes the program with it, and starts none after', async () => {
  make({ LOGIN: 'stubborn', LOGIN_MS: '60000' })
  await signIn.start()
  await until('waiting')
  await signIn.close()
  nothingLeft()
  await expect(signIn.start()).rejects.toMatchObject({ status: 503 })
  expect(pids()).toHaveLength(1)
})

test('an answer to the status question that Score doesn’t know is "couldn’t check"', async () => {
  make({ LOGIN_STATUS: 'odd' })
  expect(await signIn.view()).toEqual({ status: 'unknown', run: null })
})
