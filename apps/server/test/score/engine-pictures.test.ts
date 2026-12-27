import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { ONLY_PICTURES, PICTURES_NOT_READ } from '../../src/runtimes/score/picture-rules.ts'
import {
  chatTexts,
  copyOf,
  ended,
  engineOn,
  engineSuite,
  entriesOf,
  rows,
  turnFor,
  USAGE,
} from './engine-helpers.ts'

engineSuite()

const agentId = 'builder'
const image = { kind: 'image', mediaId: 'm1' }
const say = (text: string): FakeStep => ({ event: { kind: 'text', text } })
const done: FakeStep = {
  event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null },
}
function turnWith(db: ScoreDb, parts: object[]) {
  const turn = turnFor(db)
  db.sqlite
    .prepare(
      'UPDATE messages SET parts = ? WHERE id = (SELECT parent_message_id FROM message_runs WHERE turn_id = ?)',
    )
    .run(JSON.stringify(parts), turn.turnId)
  return turn
}

test('a message with text and a picture is answered, with one stored sentence that the picture was not read', async () => {
  const made = copyOf()
  const { engine, provider } = engineOn(made, { scripts: () => [say('Hi.'), done] })
  const turn = turnWith(made.db, [{ kind: 'text', text: 'What is this?' }, image, image])
  const { runId } = await engine.startRun({ ...turn, images: ['m1'] })
  expect(await ended(made.db, runId)).toMatchObject({ status: 'completed' })
  // Read from the database, as a reload does.
  expect(chatTexts(made.db, runId)).toEqual(['Hi.', PICTURES_NOT_READ])
  // Score's words are not the agent's: the transcript and the next request don't have them.
  expect(entriesOf(made.db, runId).at(-1)).toEqual(['assistant', 'Hi.'])
  await ended(made.db, (await engine.startRun(turnFor(made.db))).runId)
  expect(JSON.stringify(provider.requests)).not.toContain('pictures')
})

test('a reply that was stopped, or ended by a restart, says it too; one without any text does not', async () => {
  const made = copyOf()
  const { engine } = engineOn(made, {
    scripts: (_, n) => (n === 2 ? [{ hang: true }] : [say('One two '), { hang: true }]),
  })
  const parts = [{ kind: 'text', text: 'Look' }, image]
  const first = (await engine.startRun(turnWith(made.db, parts))).runId
  await expect.poll(() => chatTexts(made.db, first)).toEqual(['One two '])
  await engine.stopRun({ agentId, runId: first })
  expect(chatTexts(made.db, first)).toEqual([
    'One two ',
    `This run was stopped.\n\n${PICTURES_NOT_READ}`,
  ])

  const second = (await engine.startRun(turnWith(made.db, parts))).runId
  await expect
    .poll(() => rows(made.db, 'SELECT 1 FROM model_calls WHERE run_id = ?', second))
    .toHaveLength(1)
  await engine.stopRun({ agentId, runId: second })
  expect(chatTexts(made.db, second)).toEqual(['This run was stopped.'])

  const third = (await engine.startRun(turnWith(made.db, parts))).runId
  await expect.poll(() => chatTexts(made.db, third)).toEqual(['One two '])
  const after = copyOf(made.db)
  await engineOn(after).engine.recover()
  expect(chatTexts(after.db, third).at(-1)).toContain(PICTURES_NOT_READ)
  await engine.close()
})

test('a message with only pictures is refused with a sentence, before a run or a call', async () => {
  const made = copyOf()
  const { engine, provider } = engineOn(made)
  for (const parts of [[image], [{ kind: 'text', text: ' \n' }, image]])
    await expect(engine.startRun(turnWith(made.db, parts))).rejects.toMatchObject({
      status: 422,
      code: 'only_pictures',
      details: { notice: ONLY_PICTURES },
    })
  expect(rows(made.db, 'SELECT id FROM runs')).toEqual([])
  expect(provider.requests).toEqual([])
  expect(engine.hasPlace()).toBe(true)
  // A file beside the pictures is something to answer: its text is in the input.
  const file = {
    kind: 'document',
    mediaId: 'm2',
    name: 'a.txt',
    contentType: 'text/plain',
    size: 1,
  }
  const { runId } = await engine.startRun(turnWith(made.db, [image, file]))
  await ended(made.db, runId)
})
