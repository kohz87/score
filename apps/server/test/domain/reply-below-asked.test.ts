import { afterEach, describe, expect, test } from 'vitest'
import { settleGoalTurn } from '../../src/domain/goals/work/gate.ts'
import { stepOfTurn } from '../../src/domain/goals/work/store.ts'
import { appendRunMessage } from '../../src/domain/message-runs.ts'
import { world } from '../goals/work-helpers.ts'
import { sayAndGoOn } from '../helpers/go-on-below.ts'
import { taskWorld } from '../score/tasks-at-work-helpers.ts'
import {
  act,
  ask,
  db,
  finish,
  installExchangesHarness,
  pending,
  start,
  tick,
} from './exchanges-helpers.ts'

// NEW RB-10: whoever gave the work gets all that the turn wrote, also what stands above a message that the agent read meanwhile.

const ABOVE = 'The table is the best one.\n\n'
const BELOW = 'And the docs are done.'

describe('a question between agents', () => {
  installExchangesHarness()
  test('its answer is the whole reply', () => {
    ask('lead', 'Choose one.')
    const lead = start('lead')
    act(lead, { action: 'ask', to: 'builder', question: 'Which one?' })
    finish(lead, '')
    const builder = start('builder', 'claude-code')
    sayAndGoOn(db.sqlite, builder.runId, ABOVE, tick())
    appendRunMessage(db.sqlite, builder.runId, BELOW, tick(), { whole: true })
    finish(builder, BELOW)
    const [back] = pending()
    expect(back).toMatchObject({ agent_id: 'lead' })
    expect(back!.input).toContain('The table is the best one.')
    expect(back!.input.split(BELOW)).toHaveLength(2)
  })
})

describe('a task', () => {
  const w = taskWorld()
  afterEach(() => w.close())
  test('says what the whole reply said', async () => {
    const { id } = w.create()
    await w.wake()
    const turn = w.dispatch()[0]!
    w.db.tx((sqlite) => sayAndGoOn(sqlite, turn.runId, ABOVE, w.tick()))
    w.db.tx((sqlite) => appendRunMessage(sqlite, turn.runId, BELOW, w.tick(), { whole: true }))
    w.end(turn, 'completed', BELOW)
    await w.wake()
    expect(w.task(id).note).toBe(`${ABOVE}${BELOW}`)
    expect(w.errors).toEqual([])
  })
})

test('a step of a goal keeps the whole reply, and what it does next is read from its end alone', async () => {
  const w = await world()
  const row = w.sqlite.prepare("SELECT turn_id FROM goal_steps WHERE state = 'going'").get()!
  const step = stepOfTurn(w.sqlite, String(row['turn_id']))!
  const said = { status: 'completed', reply: BELOW, whole: `${ABOVE}${BELOW}`, coding: true }
  settleGoalTurn(w.sqlite, step, { ...said, staged: () => [] }, '2026-12-29T06:00:00.000Z')
  expect(stepOfTurn(w.sqlite, step.turn_id!)!.reply).toBe(`${ABOVE}${BELOW}`)
  await w.close()
})
