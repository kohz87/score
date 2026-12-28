import { LongWorkSettingsSchema, type Approval, type LongWorkSettings } from '@score/contract'
import fc from 'fast-check'
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { SecurityPassword } from '../../src/auth/security-password.ts'
import { ORDINARY, TRY_AGAIN } from '../../src/runtimes/coding/long-work/rules-gate.ts'
import {
  addAgent,
  app,
  beforeEachHarness,
  coding,
  db,
  headers,
  home,
  makeRoom,
  request,
  roomId,
  say,
  workspace,
} from './coding-units-runtime-helpers.ts'
import {
  allEnded,
  answer,
  calls,
  cards,
  count,
  nothingLeft,
  press,
  questions,
  reboot,
  text,
  until,
  untilAsked,
} from './coding-long-helpers.ts'

// Decision 245: the settings of long work, from the routes to what a turn may do.

const PASSWORD = 'a made-up pass phrase'
const PHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
const AT = '/api/coding-agents/coder/long-work'
const COMMAND = 'du -sh build'

beforeEach(beforeEachHarness)
afterEach(nothingLeft)

async function ready(options: Parameters<typeof reboot>[0] = {}): Promise<void> {
  await new SecurityPassword(home).set(PASSWORD, undefined)
  await reboot(options)
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
}
const settings = async (): Promise<LongWorkSettings> =>
  LongWorkSettingsSchema.parse((await request('GET', AT)).json())
const longWork = () =>
  db.sqlite.prepare("SELECT long_work AS n FROM coding_agents WHERE id = 'coder'").get()!['n']
/** On, with the rules as the window shows them now. */
const turnOn = async (password: unknown = PASSWORD) => {
  const { state, triedAt } = (await settings()).rules
  return request('PUT', AT, { on: true, password, rules: { state, triedAt } })
}
async function on(): Promise<void> {
  expect((await request('POST', `${AT}/try-rules`, {})).statusCode).toBe(200)
  const said = await turnOn()
  expect(said.statusCode, said.body).toBe(200)
}
const add = (command = COMMAND, folder = realpathSync(workspace), password = PASSWORD) =>
  request('POST', `${AT}/commands`, { command, folder, password })
const guard = (code: string) => {
  mkdirSync(join(workspace, '.claude'), { recursive: true })
  mkdirSync(join(workspace, 'tools'), { recursive: true })
  const command = `"${process.execPath}" "$CLAUDE_PROJECT_DIR/tools/guard.mjs"`
  const hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command }] }] }
  writeFileSync(join(workspace, '.claude/settings.json'), JSON.stringify({ hooks }))
  const read = "let t = ''; for await (const one of process.stdin) t += one\n"
  writeFileSync(join(workspace, 'tools/guard.mjs'), `${read}${code}`)
}
const GOOD = 'if (/push/.test(t)) process.exit(2)'

test('switching on needs a tried folder, a checked version, units and the password, and off needs nothing', async () => {
  await ready({ version: '2.1.295' })
  await request('POST', `${AT}/try-rules`, {})
  const early = await turnOn()
  expect([early.statusCode, early.body.includes('Not ready yet')]).toEqual([422, true])
  expect((await settings()).missing[0]).toContain('wasn’t checked with Claude Code 2.1.295')
  await reboot()
  expect(await settings()).toMatchObject({ offered: true, on: false, missing: [] })
  db.sqlite.exec('DELETE FROM folder_rule_tries')
  const untried = await turnOn()
  expect(untried.body).toContain('Try the folder’s rules first')
  expect(longWork()).toBe(0)
  await on()
  expect(await settings()).toMatchObject({ on: true, paused: false, rules: { state: 'none' } })
  expect((await request('PUT', AT, { on: false })).json()).toMatchObject({ on: false })
  await reboot({ noUnit: true })
  expect((await settings()).missing.join()).toContain('units of systemd')
  expect((await turnOn()).statusCode).toBe(422)
})

test('LS-c: nobody switches it on, or adds to the list, without the password', async () => {
  await ready()
  await request('POST', `${AT}/try-rules`, {})
  const folder = realpathSync(workspace)
  const { state, triedAt } = (await settings()).rules
  const rules = { state, triedAt }
  const wrong = fc.oneof(
    fc.constantFrom('', ' ', PASSWORD.toUpperCase(), `${PASSWORD} `, PASSWORD.slice(1), 'null'),
    fc.string({ maxLength: 40 }),
    fc.constantFrom(null, true, 1, [PASSWORD], { password: PASSWORD }),
    fc.constant(undefined),
  )
  const extra = fc.dictionary(
    fc.constantFrom('longWork', 'long_work', 'force', 'confirmed'),
    fc.boolean(),
  )
  await fc.assert(
    fc.asyncProperty(
      wrong.filter((value) => value !== PASSWORD),
      extra,
      fc.constantFrom('long', 'background', 'command', 'patch', 'phone', 'stranger'),
      async (password, more, way) => {
        const body = { on: true, ...(password === undefined ? {} : { password }), ...more }
        const said =
          way === 'long'
            ? await request('PUT', AT, { ...body, rules })
            : way === 'background'
              ? await request('PUT', `${AT}/background`, body)
              : way === 'command'
                ? await request('POST', `${AT}/commands`, {
                    command: COMMAND,
                    folder,
                    password,
                    ...more,
                  })
                : way === 'patch'
                  ? await request('PATCH', '/api/coding-agents/coder', { ...more, longWork: true })
                  : await app.inject({
                      ...{
                        method: 'PUT',
                        url: AT,
                        payload: { on: true, password: PASSWORD, rules },
                      },
                      headers:
                        way === 'phone'
                          ? { ...headers, 'user-agent': PHONE }
                          : { 'x-score-client': 'web' },
                    })
        // Another setting may be saved; long work never is.
        if (way !== 'patch') expect(said.statusCode, said.body).toBeGreaterThanOrEqual(400)
        expect(longWork()).toBe(0)
        expect(count('long_commands')).toBe(0)
      },
    ),
    { numRuns: 60 },
  )
  // It wasn't the way that was closed.
  await reboot()
  await on()
  expect(longWork()).toBe(1)
})

test('a phone may switch off and take a command away, and nothing else', async () => {
  await ready()
  await on()
  expect((await add()).statusCode).toBe(200)
  const phone = (method: 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) =>
    app.inject({
      method,
      url,
      headers: { ...headers, 'user-agent': PHONE },
      ...(payload ? { payload } : {}),
    })
  const folder = realpathSync(workspace)
  const added = await phone('POST', `${AT}/commands`, {
    command: 'npm test',
    folder,
    password: PASSWORD,
  })
  expect(added.statusCode).toBe(403)
  expect((await phone('PUT', `${AT}/background`, { on: false })).json()).toMatchObject({
    background: false,
  })
  const again = await phone('PUT', `${AT}/background`, { on: true, password: PASSWORD })
  expect(again.statusCode).toBe(403)
  const [{ id }] = (await settings()).commands as unknown as [{ id: string }]
  expect((await phone('DELETE', `${AT}/commands/${id}`)).json()).toMatchObject({ commands: [] })
  expect((await phone('PUT', AT, { on: false })).statusCode).toBe(200)
  expect(longWork()).toBe(0)
})

test('an approved command runs without a card, is noted, and asks again once it is removed', async () => {
  await ready()
  await on()
  expect((await add('git push')).statusCode).toBe(422)
  expect((await add(COMMAND, '/tmp')).body).toContain('doesn’t work in that folder')
  expect((await add()).statusCode).toBe(200)
  await say('@coder [long:ask]')
  await allEnded()
  expect(text()).toContain('toolu_ask1 allow')
  expect(cards()).toHaveLength(0)
  expect(count('coding_list_allows')).toBe(1)
  // It never becomes a rule of the program's own: that one is wider.
  expect(`${calls()[0]!.settings}${calls()[0]!.args.join(' ')}`).not.toContain(COMMAND)
  const [command] = (await settings()).commands
  expect(command?.usedAt).not.toBeNull()
  await request('DELETE', `${AT}/commands/${command!.id}`)
  await say('@coder [long:ask]')
  const [card] = await untilAsked()
  await answer(card!.id, 'deny')
  await allEnded(2)
  expect(() => db.sqlite.exec('UPDATE long_commands SET removed_at = NULL')).toThrow(
    'stays removed',
  )
})

test('the “ask” of a check is never answered by the list', async () => {
  await ready()
  await on()
  await add()
  await say('@coder [long:ask-hook]')
  const [card] = await untilAsked()
  expect(card).not.toHaveProperty('forAgent')
  await answer(card!.id, 'deny')
  await allEnded()
  expect(count('coding_list_allows')).toBe(0)
})

test('“always for this agent” on a card adds exactly that, with the password, at a computer', async () => {
  await ready()
  await on()
  await say('@coder [long:ask]')
  const [card] = (await untilAsked()) as [Approval]
  expect(card.forAgent).toEqual({
    ...{ command: COMMAND, folder: realpathSync(workspace), known: true },
  })
  const decide = (body: object, agent = 'test') =>
    app.inject({
      ...{ method: 'POST', url: `/api/approvals/${card.id}/decision`, payload: body },
      headers: { ...headers, 'user-agent': agent },
    })
  const yes = { choice: 'once', forAgent: true }
  expect((await decide(yes)).statusCode).toBe(400)
  expect((await decide({ ...yes, choice: 'session', password: PASSWORD })).statusCode).toBe(400)
  expect((await decide({ ...yes, password: 'wrong' })).statusCode).toBe(403)
  expect((await decide({ ...yes, password: PASSWORD }, PHONE)).statusCode).toBe(403)
  expect([count('long_commands'), cards()[0]!.status]).toEqual([0, 'pending'])
  expect((await decide({ ...yes, password: PASSWORD })).statusCode).toBe(202)
  await allEnded()
  expect((await settings()).commands).toMatchObject([{ command: COMMAND }])
  await say('@coder [long:ask]')
  await allEnded(2)
  expect(cards()).toHaveLength(1)
})

test('when a file of the rules changes, long work waits for a new try, and the list allows nothing', async () => {
  guard(GOOD)
  await ready()
  await on()
  await add()
  guard('')
  expect(await settings()).toMatchObject({ on: true, paused: true, rules: { state: 'changed' } })
  await say('@coder [long:ask]')
  await press(0, 0)
  await press(1, 1)
  await allEnded()
  expect(JSON.parse(questions()[0]!.options)).toEqual([TRY_AGAIN, ORDINARY])
  expect(questions()[1]!.question).toContain('don’t hold')
  expect(count('coding_list_allows')).toBe(0)
  // The very files that were seen to work.
  guard(GOOD)
  await say('@coder [long:ask]')
  await allEnded(2)
  expect(questions()).toHaveLength(2)
  expect(count('coding_list_allows')).toBe(1)
})

test('checks that are gone pause long work until it is switched on again with the password', async () => {
  guard(GOOD)
  await ready()
  await on()
  writeFileSync(join(workspace, '.claude/settings.local.json'), '{"disableAllHooks":true}')
  await request('POST', `${AT}/try-rules`, {})
  expect(await settings()).toMatchObject({ on: true, paused: true, rules: { state: 'gone' } })
  await request('PUT', AT, { on: false })
  expect((await turnOn('wrong')).statusCode).toBe(403)
  expect((await settings()).rules.state).toBe('gone')
  expect((await turnOn()).statusCode).toBe(200)
  expect(await settings()).toMatchObject({ on: true, paused: false, rules: { state: 'none' } })
})

test('a yes to rules that were passed isn’t one to checks that vanished while the window was open', async () => {
  guard(GOOD)
  await ready()
  await request('POST', `${AT}/try-rules`, {})
  const { state, triedAt } = (await settings()).rules
  expect(state).toBe('passed')
  const shown = { on: true, password: PASSWORD, rules: { state, triedAt } }
  rmSync(join(workspace, '.claude'), { recursive: true })
  const said = await request('PUT', AT, shown)
  expect([said.statusCode, said.body.includes('gone or switched off now')]).toEqual([409, true])
  expect(longWork()).toBe(0)
  expect((await settings()).rules.state).toBe('gone')
  // Tried once more meanwhile, by somebody else: not what this window showed either.
  guard(GOOD)
  await request('POST', `${AT}/try-rules`, {})
  expect((await request('PUT', AT, shown)).statusCode).toBe(409)
  await on()
})

test('a restart while it waits for the folder’s rules loses no message: it asks again', async () => {
  await ready()
  await on()
  guard('')
  await say('@coder [long:basic] KIWI')
  await until(() => expect(questions()).toHaveLength(1))
  await reboot()
  await coding.recover()
  await coding.goOn()
  await until(() => expect(questions().map((one) => one.status)).toEqual(['withdrawn', 'pending']))
  expect(calls()).toEqual([])
  guard(GOOD)
  // Changed once more since the card said what had: that needs a yes of its own.
  await press(1, 0)
  await until(() => expect(questions()).toHaveLength(3))
  await press(2, 0)
  await allEnded()
  expect(calls()).toHaveLength(1)
  expect(calls()[0]!.prompt).toContain('KIWI')
})

test('without commands in the background none gets a place, and the agent is told', async () => {
  await ready()
  await on()
  await add()
  await request('PUT', `${AT}/background`, { on: false })
  await say('@coder [long:basic]')
  await allEnded()
  const { settings: file, appended } = calls()[0]!
  expect(file).toMatch(/places-[^ ]+' '0'/)
  expect(appended.content).toContain('none may run in the background')
})

test('own sub-agents switched off are refused by Score, twice', async () => {
  await ready()
  await on()
  const put = await request('PUT', '/api/agents/coder/subagents', { enabled: false })
  expect(put.statusCode, put.body).toBe(200)
  await say('@coder [long:sub]')
  await allEnded()
  expect(text()).toContain('kept back: true; deny: The person has switched off agents of your own')
  expect(cards()).toHaveLength(0)
})

test('Codex has the card and none of its switches, and an agent that is gone has no list', async () => {
  await ready()
  await on()
  await add()
  await addAgent({ id: 'dex', name: 'Dex', runtime: 'codex', permission: 'workspace-write' })
  const at = '/api/coding-agents/dex/long-work'
  const dex = LongWorkSettingsSchema.parse((await request('GET', at)).json())
  expect([dex.offered, dex.on]).toEqual([false, false])
  expect(dex.missing[0]).toContain('isn’t there for')
  for (const [method, url, body] of [
    ['PUT', at, { on: true, password: PASSWORD, rules: { state: 'new', triedAt: null } }],
    ['PUT', `${at}/background`, { on: true, password: PASSWORD }],
    ['POST', `${at}/try-rules`, {}],
    [
      'POST',
      `${at}/commands`,
      { command: COMMAND, folder: realpathSync(workspace), password: PASSWORD },
    ],
  ] as const)
    expect((await request(method, url, body)).statusCode, url).toBe(422)
  expect((await request('DELETE', '/api/coding-agents/coder')).statusCode).toBe(204)
  expect(count('long_commands WHERE removed_at IS NULL')).toBe(0)
  expect(longWork()).toBe(0)
  expect((await request('GET', AT)).statusCode).toBe(404)
  expect(roomId).toBeTruthy()
})
