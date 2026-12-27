import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { ONLY_PICTURES, PICTURES_NOT_READ } from '../../src/runtimes/score/picture-rules.ts'
import { chatTexts, copyOf, ended, engineSuite, rows } from './engine-helpers.ts'
import {
  done,
  imagesOf,
  keep,
  message,
  say,
  sees,
  turnOf,
  wordsOf,
} from './chat-pictures-helpers.ts'

// Pictures of the person on their way to the model (NEW A7-1).

engineSuite()

const play = async (world: ReturnType<typeof sees>, turn: ReturnType<typeof turnOf>) => {
  const { runId } = await world.engine.startRun(turn)
  const { status } = await ended(world.db, runId)
  return { status, texts: chatTexts(world.db, runId), request: world.provider.requests.at(-1)! }
}
const forget = (db: ScoreDb, id: string) =>
  db.sqlite.prepare('UPDATE messages SET deleted_at = created_at WHERE id = ?').run(id)

test('a picture goes to the model with the words of its message', async () => {
  const world = sees()
  const { db } = world
  const turn = turnOf(db, [message(db, 'What is this?', [keep(db, 'm1')])])
  const { request, texts } = await play(world, turn)
  expect(request.messages).toEqual([
    {
      role: 'user',
      parts: [
        { kind: 'text', text: expect.stringMatching(/^What is this\?\n\n\[Score: .*one picture/) },
        { kind: 'image', mediaId: 'm1' },
      ],
    },
  ])
  // Nothing is said to the person when all went.
  expect(texts).toEqual(['A cat.'])
})

test('a message that is only a picture starts a turn, and is refused for a model without pictures', async () => {
  const world = sees()
  const turn = turnOf(world.db, [message(world.db, '', [keep(world.db, 'm1')])], { input: '' })
  const { request } = await play(world, turn)
  expect(imagesOf(request)).toEqual(['m1'])
  expect(wordsOf(request).trim()).not.toBe('')

  const blind = sees(copyOf(), () => false)
  const other = turnOf(blind.db, [message(blind.db, ' ', [keep(blind.db, 'm1')])])
  await expect(blind.engine.startRun(other)).rejects.toMatchObject({
    ...{ status: 422, code: 'only_pictures', details: { notice: ONLY_PICTURES } },
  })
  expect(blind.provider.requests).toEqual([])
})

test('a later question still has the picture, in the place of its message, also after a restart', async () => {
  const world = sees()
  const { db } = world
  await play(world, turnOf(db, [message(db, 'What is this?', [keep(db, 'm1')])]))
  const again = sees(copyOf(db))
  await again.engine.recover()
  const later = turnOf(again.db, [message(again.db, 'Which colour?', [])], {
    input: 'Which colour?',
  })
  const { request } = await play(again, later)
  expect(imagesOf(request)).toEqual(['m1'])
  expect(request.messages.map(({ parts }) => parts.map(({ kind }) => kind))).toEqual([
    ['text', 'image'],
    ['text'],
    ['text'],
  ])
})

test('several messages answered by one turn bring all their pictures; a retry brings each once', async () => {
  const world = sees()
  const { db } = world
  const said = [
    message(db, 'One', [keep(db, 'm1')]),
    message(db, 'Two', []),
    message(db, 'Three', [keep(db, 'm2'), keep(db, 'm3')]),
  ]
  expect(imagesOf((await play(world, turnOf(db, said))).request)).toEqual(['m1', 'm2', 'm3'])
  const { request } = await play(world, turnOf(db, said, { retry: 'once more' }))
  expect(imagesOf(request)).toEqual(['m1', 'm2', 'm3'])
  expect(imagesOf({ messages: request.messages.slice(-1) })).toEqual(['m1', 'm2', 'm3'])
  expect(wordsOf(request)).toContain('further down')
})

test('a deleted message and a picture that is gone go to nobody, and break nothing', async () => {
  const world = sees()
  const { db } = world
  const first = message(db, 'One', [keep(db, 'm1')])
  await play(world, turnOf(db, [first]))
  forget(db, first)
  const gone = message(db, 'Two', ['never-kept', keep(db, 'm2')])
  const { request, texts, status } = await play(world, turnOf(db, [gone]))
  expect(status).toBe('completed')
  expect(imagesOf(request)).toEqual(['m2'])
  expect(wordsOf(request)).toContain('no longer there')
  expect(wordsOf(request)).not.toContain('never-kept')
  expect(texts.at(-1)).toMatch(/didn't see one of your pictures: Score no longer has it/)
})

test('a message deleted while a turn is being tried again takes its picture out of the next request', async () => {
  const made = copyOf()
  const first = message(made.db, 'One', [keep(made.db, 'm1')])
  let n = 0
  const world = sees(made, () => true, {
    scripts: () => {
      n += 1
      if (n !== 2) return [say('Yes.'), done]
      forget(made.db, first)
      return [{ fail: 'overloaded' }]
    },
  })
  await play(world, turnOf(made.db, [first]))
  await play(world, turnOf(made.db, [message(made.db, 'And?', [])]))
  expect(world.provider.requests.map(imagesOf)).toEqual([['m1'], ['m1'], []])
})

test('the same picture twice in one message goes once, and what is said of it is true', async () => {
  const world = sees()
  const { db } = world
  keep(db, 'm1')
  const turn = turnOf(db, [message(db, 'Compare', ['m1', 'm1'])])
  const { request, texts } = await play(world, turn)
  expect(imagesOf(request)).toEqual(['m1'])
  expect(wordsOf(request)).toContain('the same as another one of this message')
  expect(wordsOf(request)).not.toMatch(/newer|further down|guess/)
  expect(texts).toEqual(['A cat.'])
})

test('of earlier messages only the newest three pictures go with a later one', async () => {
  const world = sees()
  const { db } = world
  const ids = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => keep(db, id))
  expect(imagesOf((await play(world, turnOf(db, [message(db, 'One', ids)]))).request)).toEqual(ids)
  const later = turnOf(db, [message(db, 'Two', [keep(db, 'm6')])])
  const { request, texts } = await play(world, later)
  expect(imagesOf(request)).toEqual(['m3', 'm4', 'm5', 'm6'])
  expect(wordsOf(request)).toContain('only the newest pictures are sent')
  expect(texts).toEqual(['A cat.'])
})

test('a model that takes none is told of the picture, and the person what to do', async () => {
  const world = sees(copyOf(), () => false)
  const { db } = world
  const { request, texts } = await play(world, turnOf(db, [message(db, 'What?', [keep(db, 'm1')])]))
  expect(imagesOf(request)).toEqual([])
  expect(wordsOf(request)).toMatch(
    /one picture of the person's message not shown here.*Don't guess/s,
  )
  expect(texts).toEqual(['A cat.', PICTURES_NOT_READ])
})

test('a fallback that takes none: the person is told of the model that answered', async () => {
  const made = copyOf()
  made.db.sqlite
    .prepare("UPDATE agent_profiles SET fallbacks = ? WHERE id = 'builder'")
    .run(JSON.stringify([{ providerId: 'example', model: 'blind' }]))
  const world = sees(made, (model) => model !== 'blind', {
    scripts: (request) =>
      request.model === 'blind' ? [say('Words only.'), done] : [{ fail: 'model_unavailable' }],
  })
  const turn = turnOf(made.db, [message(made.db, 'What?', [keep(made.db, 'm1')])])
  const { texts } = await play(world, turn)
  expect(world.provider.requests.map(imagesOf)).toEqual([['m1'], []])
  expect(texts).toEqual(['Words only.', PICTURES_NOT_READ])
})

test('what a vendor doesn’t take is named to the model and told to the person', async () => {
  const world = sees()
  const { db } = world
  db.sqlite.prepare("UPDATE model_providers SET kind = 'google' WHERE id = 'example'").run()
  const said = message(db, 'What?', [keep(db, 'm1', 'image/gif'), keep(db, 'm2', 'image/webp')])
  const { request, texts } = await play(world, turnOf(db, [said]))
  expect(imagesOf(request)).toEqual(['m2'])
  expect(wordsOf(request)).toContain("its size or type can't be sent to your model")
  expect(texts.at(-1)).toMatch(/didn't see one of your pictures: its size or type/)
})

test('a server that refuses the request gets it once more without pictures, and the chat goes on', async () => {
  const world = sees(copyOf(), () => true, {
    scripts: (request) =>
      imagesOf(request).length > 0 ? [{ fail: 'bad_request' }] : [say('Words only.'), done],
  })
  const { db } = world
  const first = await play(world, turnOf(db, [message(db, 'What?', [keep(db, 'm1')])]))
  expect([first.status, first.texts]).toEqual([
    'completed',
    ['Words only.', expect.stringMatching(/didn't see one of your pictures: its model's provider/)],
  ])
  expect((await play(world, turnOf(db, [message(db, 'And?', [])]))).status).toBe('completed')

  // Refused without a picture as well: it ends as ever, after one more request and not many.
  const never = sees(copyOf(), () => true, { scripts: () => [{ fail: 'bad_request' }] })
  const turn = turnOf(never.db, [message(never.db, 'What?', [keep(never.db, 'm1')])])
  expect((await play(never, turn)).status).toBe('failed')
  expect(never.provider.requests).toHaveLength(2)
  const calls = rows(never.db, 'SELECT outcome FROM model_calls')
  expect(calls.map(({ outcome }) => outcome)).toEqual(['rejected', 'rejected'])
})
