import { DEFAULT_ACTION_RULES, type ActionKind } from '@score/contract'
import { expect, test } from 'vitest'
import { approvalView, readApprovalRow } from '../../src/domain/approval-store.ts'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { setRule } from '../../src/domain/main-agent/rules.ts'
import { decidedText, RULE_IS_NEVER } from '../../src/telegram/approval-text.ts'
import { AT, engineSuite } from './engine-helpers.ts'
import { DOCKER, gateOn, openRun, tick, type GateWorld } from './gate-helpers.ts'

// RT.U5-1, step B, third pass: the person sets a rule to Never while its card waits. The card must not end with "You allowed this".

engineSuite()

const NET = { ...DOCKER, network: true }
function withMain(own?: Parameters<typeof gateOn>[1]): GateWorld {
  const world = gateOn(undefined, own)
  const { sqlite } = world.db
  sqlite.exec("INSERT OR IGNORE INTO agents_proj (id, detail) VALUES ('builder', '{}')")
  sqlite.exec("UPDATE agent_profiles SET network = 1 WHERE id = 'builder'")
  world.db.tx((tx) => void chooseMain(tx, 'builder', AT))
  return world
}
const REFUSED = { do: 'refused', text: expect.stringContaining('Never') as string }
/** Sends something, so the rule of today asks. */
const ask = (world: GateWorld) =>
  world.ask(
    ...([openRun(world.db, 'r'), 'shell', { command: 'curl -d a https://x.example/a' }] as const),
    { place: NET },
  )
/** `told`: as the page sets it. Otherwise only the database knows, as in the moment before anybody is told. */
async function setNever(world: GateWorld, kind: ActionKind, told: boolean): Promise<void> {
  const asked = { agentId: 'builder', kind, rule: 'never', verified: false } as const
  if (!told) return world.db.tx((sqlite) => void setRule(sqlite, asked, AT))
  await world.ingest.submit({
    ...{ source: 'main-agent', identity: `never-${kind}` },
    apply: ({ sqlite, now }) => setRule(sqlite, asked, now),
  })
  await tick()
}
const view = (world: GateWorld) => {
  const row = readApprovalRow(world.db.sqlite, String(world.cards()[0]!['id']))!
  return approvalView(world.db.sqlite, row, { now: world.clock.now() })
}

test('the setting ends the card that waits, with its reason, and no answer to it counts', async () => {
  expect(DEFAULT_ACTION_RULES.send).toBe('ask')
  const world = withMain()
  const asked = ask(world)
  await tick()
  // A rule about something else changes nothing for it.
  await setNever(world, 'delete', true)
  expect(view(world)).toMatchObject({ status: 'pending', actionable: true })
  await setNever(world, 'send', true)
  expect(await asked).toMatchObject(REFUSED)
  expect(view(world)).toMatchObject({
    ...{ status: 'withdrawn', closedReason: 'rule_never', decision: null, actionable: false },
  })
  expect(decidedText(view(world))).toBe(RULE_IS_NEVER)
  expect(await world.answer('once')).toBe(false)
  expect([world.toolRows(), world.errors]).toEqual([[], []])
})

test('a yes that crosses the change on its way is never recorded as allowed', async () => {
  const world = withMain()
  const asked = ask(world)
  await tick()
  await setNever(world, 'send', false)
  expect(await world.answer('once')).toBe(true)
  expect(await asked).toMatchObject(REFUSED)
  expect(view(world)).toMatchObject({
    ...{ closedReason: 'rule_never', decision: null, delivery: 'not_pending' },
  })
  expect(decidedText(view(world))).toBe(RULE_IS_NEVER)
  expect([world.toolRows(), world.errors]).toEqual([[], []])
})

test('a “no” after the change stays the person’s no', async () => {
  const world = withMain()
  const asked = ask(world)
  await tick()
  await setNever(world, 'send', false)
  await world.answer('deny')
  expect(await asked).toEqual({ do: 'refused', text: "The person didn't allow this." })
  expect(decidedText(view(world))).toBe('You didn’t allow this.')
})

test('allowed, then set to Never before the run has its place again: it doesn’t run, and the agent hears why', async () => {
  const place = Promise.withResolvers<void>()
  const world = withMain({ resume: () => place.promise })
  const asked = ask(world)
  await world.answer('once')
  await setNever(world, 'send', true)
  place.resolve()
  expect(await asked).toMatchObject(REFUSED)
  expect(world.toolRows()).toEqual([])
})
