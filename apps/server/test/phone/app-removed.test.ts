import { AppChatsSchema, AppWaitingSchema, type AppApproval } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { rowsOf, say, until, type Joined } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// The person removes a phone while something it asked for is on the way (invariant A0-10): its request was let in, and then, before
// anything is written, the phone is gone.

let phone: MadeUpPhone | undefined
afterEach(() => phone?.leave())

/** Removes every phone in the moment after Score has noted that this one was seen, which is the first thing a request does. */
function removeWhenSeen({ server: { db } }: Joined): () => boolean {
  const old = '2020-01-01T00:00:00.000Z'
  db.sqlite.prepare("UPDATE phones SET last_seen_at = ?, last_place = 'home'").run(old)
  const own = db.tx.bind(db)
  let done = false
  db.tx = ((work: Parameters<typeof own>[0]) => {
    const answer = own(work)
    const seen = () => db.sqlite.prepare('SELECT 1 FROM phones WHERE last_seen_at > ?').get(old)
    if (!done && !db.sqlite.isTransaction && seen()) {
      done = true
      db.sqlite.exec('DELETE FROM phones')
    }
    return answer
  }) as typeof db.tx
  return () => done
}

test.each(['approve', 'refuse', 'question', 'message', 'file'] as const)(
  'removed while “%s” is on the way: refused, and nothing is done',
  async (what) => {
    const { score } = await withDoor()
    phone = await linkPhone(score)
    const { chat, id } = await addWorker(score)
    const { items: chats } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
    const count = (sql: string) => Number(rowsOf(score, `SELECT count(*) AS n FROM ${sql}`)[0]!['n']) // prettier-ignore
    const ask: { path: string; body: object | Buffer; written: string } = await (async () => {
      const room = chats.find(({ kind }) => kind === 'room')!
      if (what === 'message')
        return {
          path: `/chats/${room.id}/messages`,
          ...{ body: { key: randomUUID(), text: 'Too late' }, written: 'messages' },
        }
      if (what === 'file')
        return { path: '/files?name=a.txt', body: Buffer.from('a'), written: 'phone_files' }
      if (what === 'question') {
        const designer = chats.find(({ agentId }) => agentId === 'designer')!
        await phone!.good('POST', `/chats/${designer.id}/messages`, { key: randomUUID(), text: 'Please ask me to pick' }) // prettier-ignore
        const pending = "SELECT id FROM agent_questions WHERE status = 'pending' AND profile = 'designer'" // prettier-ignore
        const row = await until(() => rowsOf(score, pending)[0])
        return {
          path: `/waiting/questions/${String(row['id'])}`,
          ...{ body: { answer: 'The first' }, written: "agent_questions WHERE delivery != 'none' AND profile = 'designer'" }, // prettier-ignore
        }
      }
      await say(score, chat, 'Tidy up [fake:dangerous]')
      await until(() => rowsOf(score, "SELECT 1 FROM approvals WHERE status = 'pending'").length > 0) // prettier-ignore
      const { items } = AppWaitingSchema.parse(await phone!.good('GET', '/waiting'))
      const card = items.find((one): one is AppApproval => one.kind === 'approval' && one.agentId === id)! // prettier-ignore
      return {
        path: `/waiting/approvals/${card.id}`,
        ...{ body: what === 'refuse' ? { choice: 'refuse' } : phone!.approve(card), written: 'approval_deliveries' }, // prettier-ignore
      }
    })()
    const before = count(ask.written)
    const removed = removeWhenSeen(score)
    const answer = await phone.ask('POST', ask.path, ask.body)
    expect(removed()).toBe(true)
    expect([answer.status, answer.json.error.code]).toEqual([401, 'not_linked'])
    expect(count(ask.written)).toBe(before)
  },
)
