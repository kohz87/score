import { beforeEach, expect, test, vi } from 'vitest'
import { CodingSwitchesResponseSchema, CodingSwitchSchema } from '@score/contract'
import { readSwitch } from '../../src/engines/switches.ts'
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
import { addClaude, flip, switchedLocator } from '../runtimes/coding-switch-helpers.ts'
import { recorder, type Recorder } from '../runtimes/engines-off-helpers.ts'

// RT.CC-1: when a program is on, who may turn it on again, what turning it on and off changes, and what is shown of its sign-in.
setupCodingRuntime()
const ALL = '/api/coding-agents/switches'
const ONE = `${ALL}/claude-code`
const PASSWORD = 'made-up-password-0004'

let record: Recorder
beforeEach(async () => {
  record = recorder(dir)
  await rebootWith({ locator: switchedLocator(record) })
  const set = await request('PUT', '/api/session/security/password', { password: PASSWORD })
  expect(set.statusCode, set.body).toBeLessThan(300)
})
const shown = async (query = '') =>
  CodingSwitchesResponseSchema.parse((await request('GET', `${ALL}${query}`)).json()).items.find(
    ({ runtime }) => runtime === 'claude-code',
  )!
/** What a person did before: each is on in a home that never heard of it (RT.CC-5). */
const bothOff = () => {
  for (const runtime of ['claude-code', 'antigravity'] as const) flip({ on: false }, runtime)
}
const runtimes = async () =>
  (await request('GET', '/api/coding-agents/runtimes'))
    .json()
    .items.map((item: { runtime: string }) => item.runtime)
    .sort()
const turnOn = async () => {
  const answer = await request('PATCH', ONE, { on: true, password: PASSWORD })
  expect(answer.statusCode, answer.body).toBe(200)
  return CodingSwitchSchema.parse(answer.json())
}

test('on in a home that never heard of it, like Codex: listed, asked and offered (RT.CC-5)', async () => {
  expect(db.sqlite.prepare("SELECT 1 FROM meta WHERE key LIKE 'coding.switch.%'").all()).toEqual([])
  expect(await shown('?fresh=1')).toMatchObject({
    ...{ on: true, atOnce: 1, program: { state: 'ready', signedIn: 'signed_in' } },
  })
  expect(await runtimes()).toEqual(['antigravity', 'claude-code', 'codex'])
  // To look at it writes nothing, and a change of the number alone keeps it on.
  expect(db.sqlite.prepare("SELECT 1 FROM meta WHERE key LIKE 'coding.switch.%'").all()).toEqual([])
  expect((await request('PATCH', ONE, { atOnce: 2 })).json()).toMatchObject({ on: true, atOnce: 2 })
  // The number for the other one is its own.
  expect(readSwitch(db.sqlite, 'antigravity')).toEqual({ on: true, atOnce: 1 })
})

test.each([true, false])(
  'an old home whose row says %s keeps it, also after a restart and with another number (RT.CC-5)',
  async (on) => {
    db.sqlite
      .prepare("INSERT INTO meta (key, value) VALUES ('coding.switch.claude-code', ?)")
      .run(JSON.stringify({ on, atOnce: 2 }))
    await rebootWith({ locator: switchedLocator(record) })
    expect(await shown()).toMatchObject({ on, atOnce: 2 })
    expect((await request('PATCH', ONE, { atOnce: 3 })).json()).toMatchObject({ on, atOnce: 3 })
    // The other has no row, so it is there.
    expect(await runtimes()).toEqual(
      on ? ['antigravity', 'claude-code', 'codex'] : ['antigravity', 'codex'],
    )
  },
)

test('a program is asked no more often than Codex, and never at the start (RT.CC-5)', async () => {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  await rebootWith({ locator: switchedLocator(record) })
  await coding.recover()
  await coding.details()
  expect(record.started()).toEqual([])
  const look = () =>
    Promise.all([
      ...[ALL, ALL, '/api/coding-agents/runtimes'].map((url) => request('GET', url)),
      request('GET', '/api/coding-agents/runtimes/codex/sign-in'),
    ])
  const asked = (runtime: string, first: string) =>
    record.started().filter(([of, word]) => of === runtime && word === first).length
  await look()
  const once = ['claude-code auth', 'codex login'].map((of) => of.split(' ') as [string, string])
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

test('turned off, nothing of the program is asked or offered', async () => {
  bothOff()
  expect(await shown('?fresh=1')).toEqual({
    ...{ runtime: 'claude-code', label: 'Claude Code', on: false, atOnce: 1, program: null },
  })
  expect(await runtimes()).toEqual(['codex'])
  expect(record.runtimes()).not.toContain('claude-code')
})

test('no variable of the environment turns it on again', async () => {
  bothOff()
  for (const name of ['SCORE_CODING_CLAUDE_CODE', 'SCORE_CODING_SWITCH_CLAUDE_CODE'])
    setEnv(name, '1')
  setEnv('SCORE_CODING_VERIFIED_CLAUDE_CODE', 'read-only,workspace-write,full')
  await rebootWith({ locator: switchedLocator(record) })
  expect((await shown()).on).toBe(false)
  expect((await coding.models('claude-code', true)).models).toEqual([])
  expect(record.runtimes()).not.toContain('claude-code')
})

test('an unpaired browser neither sees nor changes it', async () => {
  bothOff()
  for (const [method, url] of [
    ['GET', ALL],
    ['PATCH', ONE],
  ] as const) {
    const answer = await app.inject({
      ...{ method, url, headers: { 'x-score-client': 'web' } },
      ...(method === 'PATCH' ? { payload: { on: true, password: PASSWORD } } : {}),
    })
    expect(answer.statusCode).toBe(401)
    expect(answer.headers['cache-control']).toBe('no-store')
  }
  expect(readSwitch(db.sqlite, 'claude-code').on).toBe(false)
})

test('on again needs the security password; off and the number of turns do not', async () => {
  bothOff()
  for (const [body, status] of [
    [{ on: true }, 403],
    [{ on: true, password: 'not the password' }, 403],
    [{ password: PASSWORD }, 400],
    [{ atOnce: 0 }, 400],
    [{ atOnce: 4 }, 400],
    [{ on: true, password: PASSWORD, runtime: 'antigravity' }, 400],
  ] as const) {
    const answer = await request('PATCH', ONE, body)
    expect(answer.statusCode, JSON.stringify(body)).toBe(status)
  }
  expect(readSwitch(db.sqlite, 'claude-code')).toEqual({ on: false, atOnce: 1 })
  // Neither of the others is one a person can switch.
  for (const runtime of ['codex', 'opencode'])
    expect(
      (await request('PATCH', `${ALL}/${runtime}`, { on: true, password: PASSWORD })).statusCode,
    ).toBe(400)

  expect(await turnOn()).toMatchObject({ on: true, atOnce: 1, program: { signedIn: 'signed_in' } })
  expect((await request('PATCH', ONE, { atOnce: 3 })).json()).toMatchObject({ on: true, atOnce: 3 })
  // It is on already, so this changes nothing and asks nothing.
  expect((await request('PATCH', ONE, { on: true })).statusCode).toBe(200)
  expect((await request('PATCH', ONE, { on: false })).json()).toMatchObject({
    ...{ on: false, atOnce: 3, program: null },
  })
  // The next time it asks again.
  expect((await request('PATCH', ONE, { on: true })).statusCode).toBe(403)
})

test('on: listed, with models and agents; off: at once as before, whatever was read meanwhile', async () => {
  bothOff()
  await turnOn()
  expect(await runtimes()).toEqual(['claude-code', 'codex'])
  expect((await coding.models('claude-code')).models.length).toBeGreaterThan(0)
  const make = (id: string, extra: object = {}) =>
    request('POST', '/api/coding-agents', {
      ...{ id, name: 'Coder', runtime: 'claude-code', workspace, style, ...extra },
    })
  expect((await make('coder')).json()).toMatchObject({
    error: { code: 'acknowledgement_required' },
  })
  const made = await make('coder', { acknowledgeReads: true })
  expect(made.json()).toMatchObject({ quotaFloorPercent: 20, maySchedule: false })
  const engine = async () => (await request('GET', '/api/agents/coder')).json().engine
  expect(await engine()).toBe('claude-code')

  await request('PATCH', ONE, { on: false })
  record.clear()
  expect(await runtimes()).toEqual(['codex'])
  expect((await coding.models('claude-code')).models).toEqual([])
  expect(await engine()).toBeNull()
  expect((await make('second', { acknowledgeReads: true })).statusCode).toBe(422)
  expect((await request('GET', '/api/coding-agents')).json().items[0].cli).toMatchObject({
    state: 'not_supported',
    problem: 'Claude Code is turned off. You can turn it on in Settings › Connections.',
  })
  expect(record.runtimes()).not.toContain('claude-code')
})

test('of its sign-in only the state is shown, and Score has no way to start one', async () => {
  await turnOn()
  for (const [answer, state] of [
    ['out', 'signed_out'],
    ['odd', 'unknown'],
    ['in', 'signed_in'],
  ] as const) {
    setEnv('SCORE_CODING_FAKE_CLAUDE_LOGIN', answer)
    const page = await request('GET', `${ALL}?fresh=1`)
    expect(page.json().items[0].program.signedIn).toBe(state)
    // The program's answer names the account.
    expect(page.body).not.toMatch(/secret-looking|claude\.ai|email/)
  }
  // A question that is asked often doesn't start the program each time.
  record.clear()
  await shown()
  expect(record.started().filter(([, first]) => first === 'auth')).toEqual([])
  const signIn = '/api/coding-agents/runtimes/claude-code/sign-in'
  expect((await request('GET', signIn)).statusCode).toBe(400)
  expect((await request('POST', signIn, { password: PASSWORD })).statusCode).toBe(400)
})

test('a version older than the question isn’t asked it: it could take the words for a prompt', async () => {
  await rebootWith({ locator: switchedLocator(record), version: '1.0.9' })
  record.clear()
  expect((await turnOn()).program).toMatchObject({ version: '1.0.9', signedIn: 'unknown' })
  expect(record.started().filter(([, first]) => first === 'auth')).toEqual([])
})

test('“May work on schedules” is a setting of its agents only, off at first', async () => {
  addClaude('coder')
  const change = (id: string) => request('PATCH', `/api/coding-agents/${id}`, { maySchedule: true })
  expect((await change('coder')).json()).toMatchObject({ maySchedule: true })
  const dex = { id: 'dex', name: 'Dex', runtime: 'codex', workspace, style, acknowledgeReads: true }
  expect((await request('POST', '/api/coding-agents', dex)).json().maySchedule).toBe(false)
  expect((await change('dex')).statusCode).toBe(400)
})

test('Antigravity has a switch of its own: neither changes the other, and nobody can tell if it is signed in (RT.CC-2)', async () => {
  bothOff()
  const items = async () =>
    CodingSwitchesResponseSchema.parse((await request('GET', `${ALL}?fresh=1`)).json()).items
  const off = { runtime: 'antigravity', label: 'Antigravity', on: false, atOnce: 1, program: null }
  expect((await items()).map(({ runtime }) => runtime)).toEqual(['claude-code', 'antigravity'])
  await turnOn()
  expect((await items())[1]).toEqual(off)
  expect(record.runtimes()).not.toContain('antigravity')
  await request('PATCH', ONE, { on: false })

  const its = `${ALL}/antigravity`
  expect((await request('PATCH', its, { on: true })).statusCode).toBe(403)
  record.clear()
  expect((await request('PATCH', its, { on: true, password: PASSWORD })).json()).toMatchObject({
    ...{ on: true, program: { state: 'ready', signedIn: 'unknown' } },
  })
  expect((await items())[0]).toMatchObject({ runtime: 'claude-code', on: false, program: null })
  // Only its version was asked for: no prompt, no sign-in words, nothing of the other program.
  expect(new Set(record.started().map(([runtime, first]) => `${runtime} ${first}`))).toEqual(
    new Set(['antigravity --version']),
  )
  const signIn = '/api/coding-agents/runtimes/antigravity/sign-in'
  expect((await request('POST', signIn, { password: PASSWORD })).statusCode).toBe(400)

  const agent = { id: 'agy', name: 'Agy', runtime: 'antigravity', workspace, style }
  expect((await request('POST', '/api/coding-agents', agent)).json()).toMatchObject({
    error: { code: 'acknowledgement_required' },
  })
  const made = await request('POST', '/api/coding-agents', { ...agent, acknowledgeReads: true })
  expect(made.json()).toMatchObject({ quotaFloorPercent: 20, maySchedule: false })
  expect((await request('GET', '/api/agents/agy')).json().engine).toBe('antigravity')
  expect((await request('PATCH', its, { on: false })).json()).toEqual(off)
  expect((await request('GET', '/api/agents/agy')).json().engine).toBeNull()
})

test.each(['', 'true', '{}', '{"on":1,"atOnce":1}', '{"on":true}', '{"on":true,"atOnce":9}'])(
  'a stored switch nobody can read (%s) is off',
  (value) => {
    db.sqlite
      .prepare("INSERT INTO meta (key, value) VALUES ('coding.switch.claude-code', ?)")
      .run(value)
    expect(readSwitch(db.sqlite, 'claude-code')).toEqual({ on: false, atOnce: 1 })
  },
)
