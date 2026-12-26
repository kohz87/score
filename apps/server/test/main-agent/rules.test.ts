import { ACTION_KINDS, DEFAULT_ACTION_RULES, type HomeResponse, type HomeRulesResponse } from '@score/contract' // prettier-ignore
import { afterEach, expect, test } from 'vitest'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { homeRules, removeRules, rulesFor, setRule } from '../../src/domain/main-agent/rules.ts'
import { gateOn, openRun, DOCKER } from '../score/gate-helpers.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { addAgent, newHome, PASSWORD, start, stop, type Joined } from '../score/join-helpers.ts'
import { withPassword } from '../score/r6-helpers.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// RT.U5-1, step B: whose the rules are, and what it takes to change one.

engineSuite()
let w: HomeWorld | undefined
afterEach(async () => {
  await w?.close()
  w = undefined
})

test('another main agent begins with the defaults, the first one keeps its rules, and a removed one leaves none', () => {
  w = homeWorld()
  const { sqlite } = w.db
  const at = w.tick()
  const main = (id: string | null) => w!.db.tx((tx) => void chooseMain(tx, id, at))
  w.db.tx((tx) => setRule(tx, { agentId: 'lead', kind: 'send', rule: 'do', verified: true }, at))
  expect(homeRules(sqlite)).toEqual({
    ...{ agentId: 'lead', rules: { ...DEFAULT_ACTION_RULES, send: 'do' } },
  })
  main('builder')
  expect(homeRules(sqlite)).toEqual({ agentId: 'builder', rules: DEFAULT_ACTION_RULES })
  // No rule is about an agent that isn't the main agent, and none can be set for it.
  expect(rulesFor(sqlite, 'lead')).toBeNull()
  expect(
    () =>
    w!.db.tx((tx) => setRule(tx, { agentId: 'lead', kind: 'read', rule: 'never', verified: true }, at)), // prettier-ignore
  ).toThrow('Another agent is your main agent')
  main(null)
  expect(homeRules(sqlite)).toBeNull()
  main('lead')
  expect(homeRules(sqlite)!.rules.send).toBe('do')
  w.db.tx((tx) => removeRules(tx, 'lead'))
  expect(homeRules(sqlite)!.rules).toEqual(DEFAULT_ACTION_RULES)
})

test('only “Do it” for what reaches others or can’t be taken back takes the password: every kind × from × to', () => {
  w = homeWorld()
  const at = w.tick()
  const set = (
    kind: (typeof ACTION_KINDS)[number],
    rule: 'do' | 'ask' | 'never',
    verified: boolean,
  ) =>
    // prettier-ignore
    w!.db.tx((tx) => setRule(tx, { agentId: 'lead', kind, rule, verified }, at))
  const needs = ['meeting', 'send', 'publish', 'delete', 'buy']
  for (const kind of ACTION_KINDS)
    for (const from of ['do', 'ask', 'never'] as const)
      for (const to of ['do', 'ask', 'never'] as const) {
        set(kind, from, true)
        const refused = to === 'do' && from !== 'do' && needs.includes(kind)
        const plain = () => set(kind, to, false)
        if (refused) expect(plain, `${kind} ${from} ${to}`).toThrow('security password')
        else expect(plain).not.toThrow()
        expect(homeRules(w.db.sqlite)!.rules[kind]).toBe(refused ? from : to)
      }
})

test('the workspace’s rules are read whatever the person said about reading', () => {
  const { db, gate } = gateOn()
  const at = '2026-12-25T08:00:00.000Z'
  db.sqlite.exec("INSERT OR IGNORE INTO agents_proj (id, detail) VALUES ('builder', '{}')")
  db.tx((sqlite) => {
    chooseMain(sqlite, 'builder', at)
    setRule(sqlite, { agentId: 'builder', kind: 'read', rule: 'never', verified: false }, at)
  })
  expect(() => gate.allowRulesRead({ ...openRun(db, 'r'), place: DOCKER })).not.toThrow()
})

test('over HTTP: the person alone, with the password where it is needed, and it stays over a restart', async () => {
  const at = newHome()
  let joined: Joined = await start(at)
  await addAgent(joined, 'helper')
  const rules = () => joined.api<HomeRulesResponse>('GET', '/api/home/rules')
  const put = async (body: object) => {
    const answer = await joined.request('PUT', '/api/home/rules', { agentId: 'helper', ...body })
    const { error, main } = answer.json<{ error?: { code: string } } & HomeRulesResponse>()
    return error?.code ?? main?.rules
  }
  expect((await rules()).main).toBeNull()
  expect(await put({ kind: 'read', rule: 'ask' })).toBe('conflict')
  await joined.api<HomeResponse>('PUT', '/api/home/main', { agentId: 'helper' })
  expect((await rules()).main).toEqual({
    agentId: 'helper',
    rules: DEFAULT_ACTION_RULES,
    startAnyway: [],
  })
  expect(await put({ kind: 'send', rule: 'do' })).toBe('password_needed')
  expect(await put({ kind: 'send', rule: 'do', password: PASSWORD })).toBe('password_not_set')
  await withPassword(joined)
  expect(await put({ kind: 'send', rule: 'do', password: 'something else' })).toBe('wrong_password')
  expect((await rules()).main!.rules.send).toBe('ask')
  expect(await put({ kind: 'send', rule: 'do', password: PASSWORD })).toMatchObject({ send: 'do' })
  expect(await put({ kind: 'buy', rule: 'ask' })).toMatchObject({ buy: 'ask', send: 'do' })
  // Money has no rule, and nobody can make one.
  expect(await put({ kind: 'money', rule: 'do', password: PASSWORD })).toBe('bad_request')
  // A page without a session of the person.
  const bare = await joined.server.app.inject({
    ...{ method: 'PUT', url: '/api/home/rules', headers: { 'x-score-client': 'web' } },
    payload: { agentId: 'helper', kind: 'read', rule: 'never' },
  })
  expect(bare.statusCode).toBeGreaterThanOrEqual(401)
  await stop(joined)
  joined = await start(at)
  expect((await rules()).main!.rules).toEqual({ ...DEFAULT_ACTION_RULES, send: 'do', buy: 'ask' })
})
