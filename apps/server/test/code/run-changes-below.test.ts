import { expect, test } from 'vitest'
import { retryReply } from '../../src/domain/message-runs.ts'
import { sayAndGoOn } from '../helpers/go-on-below.ts'
import { changesPlace } from './changes-helpers.ts'

// NEW RB-3: a reply that goes on below a message is one turn, so whichever part is asked, it is one list of files and one Undo.

type P = ReturnType<typeof changesPlace>
let n = 0
async function cut(p: P, runId: string, words = 'So far.\n\n') {
  let id = ''
  await p.at.ingest.submit({
    ...{ source: 'test', identity: `cut:${(n += 1)}` },
    apply({ sqlite, now }) {
      const made = sayAndGoOn(sqlite, runId, words, now)
      id = made.id
      return made.drafts
    },
  })
  return id
}
const names = async (p: P, id: string) => (await p.of(id)).files.map(({ path }) => path)

test.each([
  ['only above', ['above.ts'], []],
  ['only below', [], ['below.ts']],
  ['on both sides', ['above.ts', 'same.ts'], ['below.ts', 'same.ts']],
])('files changed %s: every part gives the whole turn, and Undo takes all of it back', async (_, above, below) => {
  const p = changesPlace()
  const { runId, agentId, messageId } = await p.turn()
  for (const name of above) await p.step(runId, name, 'above\n')
  const middle = await cut(p, runId)
  const newest = await cut(p, runId)
  for (const name of below) await p.step(runId, name, 'below\n')
  await p.h.finish({ runId, agentId }, 'Done.')
  const all = [...new Set([...above, ...below])].sort()
  expect(new Set([messageId, middle, newest]).size).toBe(3)
  for (const id of [messageId, middle, newest]) expect((await names(p, id)).sort()).toEqual(all)
  expect((await p.h.send('GET', `${p.url(messageId)}/file?path=${all[0]}`)).statusCode).toBe(200)
  // Asked with the oldest, as a page would that hasn't heard yet; it is so for the newest too.
  expect((await p.go(messageId, 'undone')).json()).toMatchObject({ state: 'undone' })
  expect(all.map((name) => p.read(name))).toEqual(all.map(() => null))
  expect((await p.of(newest)).state).toBe('undone')
  expect((await p.go(newest, 'stands')).json()).toMatchObject({ state: 'stands' })
  expect(p.at.errors).toEqual([])
}) // prettier-ignore

test('tried again: each turn has its own files, also when its first part was empty', async () => {
  const p = changesPlace()
  const first = await p.turn()
  await p.step(first.runId, 'first.ts', 'one\n')
  const newest = await cut(p, first.runId)
  await p.h.finish(first, 'Done.')
  const { room_id: roomId } = p.h.turns()[0]!
  p.at.db.tx((sqlite) => retryReply(sqlite, roomId, newest, 'again', new Date(p.at.clock.now).toISOString())) // prettier-ignore
  const second = await p.h.start()
  await p.step(second.runId, 'second.ts', 'two\n')
  const below = await cut(p, second.runId, '')
  await p.h.finish(second, 'Done.')
  expect(await names(p, newest)).toEqual(['first.ts'])
  expect(await names(p, first.messageId)).toEqual(['first.ts'])
  expect(await names(p, below)).toEqual(['second.ts'])
})
