import { CodingSignInSchema } from '@score/contract'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  app,
  coding,
  db,
  dir,
  rebootWith,
  request,
  setEnv,
  setupCodingRuntime,
  style,
  workspace,
} from '../runtimes/coding-runtime-helpers.ts'
import { addClaude } from '../runtimes/personal-helpers.ts'
import { recorder, serverLocator, type Recorder } from '../runtimes/engines-off-helpers.ts'

// RT.CC-1, RT.CC-6: Claude Code and Antigravity are there like Codex, and what is shown of their sign-in.
setupCodingRuntime()
const PASSWORD = 'made-up-password-0004'
const RUNTIMES = ['claude-code', 'antigravity'] as const
const signIn = (runtime: string) => `/api/coding-agents/runtimes/${runtime}/sign-in`

let record: Recorder
beforeEach(async () => {
  record = recorder(dir)
  await rebootWith({ locator: serverLocator(record) })
})
const status = async (runtime: string, query = '') =>
  CodingSignInSchema.parse((await request('GET', `${signIn(runtime)}${query}`)).json())
const make = (id: string, runtime: string, extra: object = {}) =>
  request('POST', '/api/coding-agents', {
    ...{ id, name: id, runtime, workspace, style, ...extra },
  })

test.each([null, '{"on":true,"atOnce":1}', '{"on":false,"atOnce":2}', '{"on":1}', 'true', ''])(
  'there in every home, whatever an older version stored: %s (RT.CC-6)',
  async (value) => {
    if (value !== null)
      for (const runtime of RUNTIMES)
        db.sqlite
          .prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
          .run(`coding.switch.${runtime}`, value)
    await rebootWith({ locator: serverLocator(record) })
    const listed = (await request('GET', '/api/coding-agents/runtimes')).json().items
    expect(listed.map((item: { runtime: string }) => item.runtime).sort()).toEqual([
      ...['antigravity', 'claude-code', 'codex'],
    ])
    for (const runtime of RUNTIMES) {
      expect((await make(runtime, runtime)).json()).toMatchObject({
        error: { code: 'acknowledgement_required' },
      })
      const made = await make(runtime, runtime, { acknowledgeReads: true })
      expect(made.json()).toMatchObject({ quotaFloorPercent: 20, maySchedule: false })
      expect((await request('GET', `/api/agents/${runtime}`)).json().engine).toBe(runtime)
    }
    expect((await coding.models('claude-code')).models.length).toBeGreaterThan(0)
  },
)

test('nothing turns one off or changes how many turns run at once (RT.CC-6)', async () => {
  for (const [method, url] of [
    ['GET', '/api/coding-agents/switches'],
    ['PATCH', '/api/coding-agents/switches/claude-code'],
  ] as const)
    expect(
      (await request(method, url, method === 'PATCH' ? { on: false } : undefined)).statusCode,
    ).toBe(404)
})

test('a program is asked no more often than Codex, and never at the start (RT.CC-5)', async () => {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  await rebootWith({ locator: serverLocator(record) })
  await coding.recover()
  await coding.details()
  expect(record.started()).toEqual([])
  const look = () =>
    Promise.all(
      [
        ...[...RUNTIMES, ...RUNTIMES, 'codex'].map(signIn),
        '/api/coding-agents/runtimes',
        '/api/coding-agents/runtimes',
      ].map((url) => request('GET', url)),
    )
  const asked = (runtime: string, first: string) =>
    record.started().filter(([of, word]) => of === runtime && word === first).length
  await look()
  const once = [
    ['claude-code', 'auth'],
    ['codex', 'login'],
  ] as const
  for (const [of, word] of once) expect(asked(of, word), of).toBe(1)
  record.clear()
  for (let second = 0; second < 59; second += 10) {
    now += 9_000
    await look()
  }
  expect(record.started()).toEqual([])
  now += 10_000
  await look()
  for (const [of, word] of once) expect(asked(of, word), of).toBe(1)
  expect(asked('antigravity', '--version')).toBeLessThanOrEqual(asked('codex', '--version'))
})

test('an unpaired browser doesn’t see whether one is signed in', async () => {
  for (const runtime of RUNTIMES) {
    const answer = await app.inject({
      ...{ method: 'GET', url: signIn(runtime), headers: { 'x-score-client': 'web' } },
    })
    expect(answer.statusCode).toBe(401)
    expect(answer.headers['cache-control']).toBe('no-store')
  }
})

test('of its sign-in only the state is shown, and Score has no way to start one', async () => {
  const set = await request('PUT', '/api/session/security/password', { password: PASSWORD })
  expect(set.statusCode, set.body).toBeLessThan(300)
  for (const [answer, state] of [
    ['out', 'signed_out'],
    ['odd', 'unknown'],
    ['in', 'signed_in'],
  ] as const) {
    setEnv('SCORE_CODING_FAKE_CLAUDE_LOGIN', answer)
    // The program's answer names the account.
    expect((await request('GET', `${signIn('claude-code')}?fresh=1`)).json()).toEqual({
      ...{ status: state, run: null },
    })
  }
  // A question that is asked often doesn't start the program each time.
  record.clear()
  await status('claude-code')
  expect(record.started()).toEqual([])
  for (const runtime of RUNTIMES)
    expect((await request('POST', signIn(runtime), { password: PASSWORD })).statusCode).toBe(400)
  expect((await request('GET', signIn('opencode'))).statusCode).toBe(400)
  expect(record.started()).toEqual([])
})

test('nobody can tell whether Antigravity is signed in, and only its version is asked for (RT.CC-2)', async () => {
  expect(await status('antigravity', '?fresh=1')).toEqual({ status: 'unknown', run: null })
  expect(record.started()).toEqual([['antigravity', '--version']])
})

test('Check again finds a program that was installed or replaced since the last look', async () => {
  const version = async (runtime: string) =>
    (await request('GET', '/api/coding-agents/runtimes'))
      .json()
      .items.find((item: { runtime: string }) => item.runtime === runtime).version
  for (const runtime of RUNTIMES) {
    const before = await version(runtime)
    setEnv('SCORE_CODING_FAKE_VERSION', '9.9.9')
    expect(await version(runtime)).toBe(before)
    await status(runtime, '?fresh=1')
    expect(await version(runtime)).toBe('9.9.9')
    setEnv('SCORE_CODING_FAKE_VERSION', undefined)
  }
})

test('a version older than the question isn’t asked it: it could take the words for a prompt', async () => {
  await rebootWith({ locator: serverLocator(record), version: '1.0.9' })
  record.clear()
  expect((await status('claude-code', '?fresh=1')).status).toBe('unknown')
  expect(record.started().filter(([, first]) => first === 'auth')).toEqual([])
})

test('“May work on schedules” is a setting of its agents only, off at first', async () => {
  addClaude('coder')
  const change = (id: string) => request('PATCH', `/api/coding-agents/${id}`, { maySchedule: true })
  expect((await change('coder')).json()).toMatchObject({ maySchedule: true })
  const dex = await make('dex', 'codex', { acknowledgeReads: true })
  expect(dex.json().maySchedule).toBe(false)
  expect((await change('dex')).statusCode).toBe(400)
})
