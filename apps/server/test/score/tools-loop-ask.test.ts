import { expect, test } from 'vitest'
import { listQuestions } from '../../src/domain/questions.ts'
import { sentenceOf } from '../../src/runtimes/score/sentences.ts'
import { take } from '../../src/runtimes/score/tools/allowed.ts'
import { LostPlace } from '../../src/runtimes/score/tools/lost-place.ts'
import type { ToolRunner } from '../../src/runtimes/score/tools/types.ts'
import { answerQuestionAs, settled } from './ask-person-helpers.ts'
import { engineSuite, rows, runRow } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { nothingOpen, shell, step, toolsWorld, type ToolsWorld } from './tools-loop-helpers.ts'

// A question to the person inside a real turn, with the engine's own places and its 30 minutes.

engineSuite()

const question = { callId: 'q', name: 'ask_person', args: { question: 'Which one?' } }
const asked = (world: ToolsWorld) =>
  listQuestions(world.db.sqlite, { status: 'pending' }).length === 1

test('R3-9b: a turn that asks gives its place back, and works on only with one', async () => {
  const world = toolsWorld({
    askPerson: true,
    script: (n) =>
      n === 1 ? step('', question) : n === 10 ? step('Done.') : [{ hang: true as const }],
  })
  const runId = await world.start()
  await world.until(() => asked(world))
  await settled()
  const others: string[] = []
  for (let i = 0; i < 8; i += 1) others.push(await world.start('lead'))
  expect(world.engine.hasPlace()).toBe(false)
  await world.until(() => world.provider.requests.length === 9)
  expect(await answerQuestionAs(world, world.asking, 'this one')).toBe('applied')
  await tick(30)
  // Answered, but all places are taken: its model is not called.
  expect(world.provider.requests).toHaveLength(9)
  expect(world.isOver(runId)).toBe(false)
  await world.stop(others[0]!, 'lead')
  await world.over(runId)
  expect(world.status(runId)).toBe('completed')
  expect(JSON.stringify(world.provider.requests[9]!.messages)).toContain('this one')
  expect(world.engine.hasPlace()).toBe(true)
  expect(world.wrong).toEqual([])
  await world.engine.close()
})

test('R3-9b: waiting for an answer uses up none of the 30 minutes, and working after it does', async () => {
  const world = toolsWorld({
    askPerson: true,
    script: () => step('', question, shell('hang')),
  })
  const runId = await world.start()
  await world.until(() => asked(world))
  await settled()
  world.clock.time += 50 * 60_000
  await answerQuestionAs(world, world.asking, 'this one')
  await world.until(() => world.starts().length === 1)
  const before = world.clock.time
  while (!world.isOver(runId) && world.clock.step()) await tick(4)
  await world.over(runId)
  expect(world.clock.time - before).toBe(30 * 60_000)
  expect(runRow(world.db, runId)).toMatchObject({
    status: 'failed',
    error: sentenceOf('turn_timeout'),
  })
  nothingOpen(world.db)
})

test('NEW-6: a turn that lost its place calls no further tool and no model', async () => {
  const lost: ToolRunner = {
    run(allowed) {
      take(allowed)
      return Promise.reject(new LostPlace(new Error('no place')))
    },
  }
  const world = toolsWorld({
    askPerson: true,
    script: (n) => (n === 1 ? step('', question, shell('ls')) : step('Done.')),
    parts: { ownRunners: new Map([['ask_person', lost]]) },
  })
  const runId = await world.start()
  await world.over(runId)
  expect(world.status(runId)).toBe('failed')
  expect(world.provider.requests).toHaveLength(1)
  expect(world.starts()).toEqual([])
  expect(rows(world.db, 'SELECT state FROM score_tool_runs')).toEqual([{ state: 'error' }])
  expect(world.engine.hasPlace()).toBe(true)
  nothingOpen(world.db)
})

test('NEW-5: a tool of a run that something else ended is not started', async () => {
  let ended = false
  const world: { it?: ToolsWorld } = {}
  world.it = toolsWorld({
    script: () => step('', shell('ls')),
    point() {
      const db = world.it?.db
      if (ended || !db || rows(db, 'SELECT 1 FROM score_tool_runs').length === 0) return
      ended = true
      // As the removal of a chat's history does it, without Stop.
      db.sqlite.exec("UPDATE runs SET status = 'interrupted'")
    },
  })
  await world.it.start()
  await tick(60)
  expect(ended).toBe(true)
  expect(world.it.starts()).toEqual([])
  await world.it.engine.close()
})
