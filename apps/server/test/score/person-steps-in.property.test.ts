import fc from 'fast-check'
import { copyFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { rows, type Row } from './engine-helpers.ts'
import { addAgent, databaseFiles, start, stop, until, type Joined } from './join-helpers.ts'

// RT.U1-17: the person writes while two Score agents hand work to each other. The whole server in fake mode; the talk ends by
// itself (`[fake:handoff 2]`), so a message can also come during its last turn, and after it.

const AGENTS = ['first', 'second'] as const
const text = (row: Row): string =>
  (JSON.parse(String(row['parts'])) as { kind: string; text?: string }[])
    .map((part) => part.text ?? '')
    .join('')

const turnsOf = ({ server: { db } }: Joined, roomId: string): Row[] =>
  rows(
    db,
    `SELECT t.*, r.started_at, r.ended_at, r.status FROM message_runs t LEFT JOIN runs r ON r.id = t.run_id
     WHERE t.room_id = ? ORDER BY t.rowid`,
    roomId,
  )
const atRest = (joined: Joined, roomId: string) => {
  const turns = turnsOf(joined, roomId)
  return turns.length > 0 && turns.every((turn) => !['pending', 'active'].includes(String(turn['state']))) // prettier-ignore
}

async function room({ api }: Joined): Promise<string> {
  const name = `team-${Math.random().toString(36).slice(2, 8)}`
  const made = await api<{ id: string }>('POST', '/api/rooms', {
    ...{ name, leadAgentId: 'first', members: AGENTS },
  })
  return made.id
}
const post = async ({ api }: Joined, roomId: string, words: string) =>
  (await api<{ message: { id: string } }>('POST', `/api/rooms/${roomId}/messages`, { text: words }))
    .message.id

/** After a crash the exchange waits for the person: they go on. */
async function goOn(joined: Joined, roomId: string): Promise<void> {
  const held = rows(
    joined.server.db,
    `SELECT id FROM exchanges WHERE state IN ('waiting_on_you', 'paused_budget')
       AND job_id IN (SELECT id FROM jobs WHERE room_id = ?)`,
    roomId,
  )
  for (const { id } of held)
    await joined.api('POST', `/api/exchanges/${String(id)}/decision`, { option: 'retry' })
}

const said = fc.record({
  after: fc.integer({ min: 0, max: 600 }),
  to: fc.constantFrom(null, ...AGENTS),
})

test('U17-d: whenever the person writes, each message is in one turn of the agent it is for, in order, also over a crash', async () => {
  let current = await start()
  for (const id of AGENTS) await addAgent(current, id)
  const ways = new Set<string>()
  await fc.assert(
    fc.asyncProperty(
      fc.array(said, { minLength: 1, maxLength: 4 }),
      fc.option(fc.integer({ min: 100, max: 1500 }), { nil: null, freq: 2 }),
      async (messages, crashAt) => {
        const roomId = await room(current)
        const began = Date.now()
        await post(current, roomId, 'Talk [fake:handoff 2] first second')
        const posted: { id: string; to: string | null; mark: string }[] = []
        for (const [n, { after, to }] of messages.entries()) {
          await wait(after)
          const mark = `<word ${n}>`
          posted.push({
            ...{ to, mark },
            // The last word counts for the made-up model: without one it would take up the talk quoted above it again.
            id: await post(current, roomId, `${to ? `@${to} ` : ''}${mark} [fake:no-usage]`),
          })
        }
        if (crashAt !== null) {
          await wait(Math.max(0, began + crashAt - Date.now()))
          const { home, server } = current
          const saved = join(home, '..', 'crashed.db')
          rmSync(saved, { force: true })
          server.db.sqlite.prepare('VACUUM INTO ?').run(saved)
          await stop(current)
          for (const path of databaseFiles(home)) rmSync(path)
          copyFileSync(saved, join(home, 'score.db'))
          current = await start(home)
          await until(() => atRest(current, roomId))
          await goOn(current, roomId)
        }
        await until(() => atRest(current, roomId))

        const { db } = current.server
        const turns = turnsOf(current, roomId)
        const stored = rows(db, "SELECT * FROM messages WHERE room_id = ? AND author_kind = 'you'", roomId) // prettier-ignore
        const answered = rows(db, 'SELECT * FROM turn_messages')
        for (const { id, to, mark } of posted) {
          expect(stored.filter((row) => text(row).includes(mark))).toHaveLength(1)
          const own = turns.filter(
            (turn) => turn['hop'] === 0 && answered.some((row) => row['message_id'] === id && row['turn_id'] === turn['turn_id']), // prettier-ignore
          )
          const told = turns.filter((turn) => String(turn['admission_input']).includes(mark))
          // Without a name it is the lead's.
          expect([mark, own.map((turn) => turn['agent_id'])]).toEqual([mark, [to ?? 'first']])
          expect(own.every((turn) => told.includes(turn))).toBe(true)
          expect([mark, told.length > 0]).toEqual([mark, true])
          ways.add(to ? 'named' : 'to the lead')
          if (own.some((turn) => turn['parent_message_id'] !== id)) ways.add('read with another')
          // An agent that answered was told once. After a crash its unanswered turn is told again.
          if (crashAt === null)
            for (const agent of AGENTS)
              expect(told.filter((turn) => turn['agent_id'] === agent).length).toBeLessThanOrEqual(
                1,
              )
        }
        for (const agent of AGENTS) {
          const own = turns.filter((turn) => turn['agent_id'] === agent && turn['started_at'])
          // One after the other, in the order they were asked for.
          for (const [i, turn] of own.entries())
            if (i > 0)
              expect(String(turn['started_at']) >= String(own[i - 1]!['ended_at'])).toBe(true)
        }
        const ids = turns.flatMap((turn) => (turn['run_id'] ? [turn['run_id']] : []))
        expect(new Set(ids).size).toBe(ids.length)
        // The talk itself went on to its end; a crash in its first reply ends it, as no exchange is open yet.
        const ends = turns.filter((turn) => String(turn['input']).includes('[fake:handoff 0]'))
        if (crashAt === null) expect(ends).toMatchObject([{ status: 'completed' }])
        expect(ends.filter((turn) => turn['status'] === 'completed').length).toBeLessThanOrEqual(1)
      },
    ),
    {
      numRuns: 10,
      endOnFailure: true,
      // In the middle, during the last turn, and long after.
      examples: [
        // Right behind each other: read together.
        [Array.from({ length: 4 }, () => ({ after: 0, to: null })), null],
        [
          [
            { after: 200, to: null },
            { after: 100, to: 'second' },
          ],
          null,
        ],
        [
          [
            { after: 300, to: null },
            { after: 300, to: null },
          ],
          700,
        ],
        [
          [
            { after: 500, to: null },
            { after: 550, to: null },
          ],
          null,
        ],
      ],
    },
  )
  expect([...ways]).toEqual(expect.arrayContaining(['named', 'to the lead', 'read with another']))
}, 120_000)
