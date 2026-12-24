import fc from 'fast-check'
import { expect, test } from 'vitest'
import { memorySpecs } from '../../src/runtimes/score/tools/memory-tools.ts'
import { storeProfile } from '../engines/engines-helpers.ts'
import '../helpers/fast-check-seed.ts'
import { withMemory } from './memory-tools-helpers.ts'
import { TEAM, taskWorld } from './tasks-at-work-helpers.ts'

// R4-5g: who may write memory, over chains of who made which task and which waits for which. The tables, the queue and the
// runner are the real ones.

withMemory()

const link = fc.record({
  maker: fc.constantFrom('person', 'plan', 'agent', 'hermes'),
  assignee: fc.constantFrom(...TEAM),
  chat: fc.constantFrom('other', null),
  /** Which of the ones before it it waits for. */
  waits: fc.uniqueArray(fc.nat(5), { maxLength: 2 }),
})

test('R4-5g: a task writes memory only when no agent made it or any task it builds on; ordinary talk may', async () => {
  const seen = { may: 0, own: 0, down: 0, talk: 0 }
  await fc.assert(
    fc.asyncProperty(fc.array(link, { minLength: 1, maxLength: 6 }), async (links) => {
      const w = taskWorld()
      try {
        w.engine('score')
        for (const id of TEAM) storeProfile(w.db, id, 'score')
        const tools = (turn: { agentId: string; runId: string }) => {
          w.db.sqlite.prepare('UPDATE runs SET session_id = id WHERE id = ?').run(turn.runId)
          w.db.sqlite
            .prepare(
              `INSERT OR IGNORE INTO score_sessions (agent_id, session_id, job_id, room_id, created_at)
               SELECT r.profile, r.session_id, m.job_id, m.room_id, '' FROM runs r JOIN message_runs m ON m.run_id = r.id
               WHERE r.id = ?`,
            )
            .run(turn.runId)
          return memorySpecs(w.db.sqlite, turn).map(({ name }) => name)
        }
        const ids: string[] = []
        const below: Set<number>[] = []
        for (const [n, { maker, assignee, chat, waits }] of links.entries()) {
          const parents = waits.filter((one) => one < n)
          below.push(new Set([n, ...parents.flatMap((one) => [...below[one]!])]))
          const { id } = w.create({
            ...{ title: `Task ${n}`, assignee, origin: maker as 'person' },
            ...{ createdBy: maker === 'agent' ? 'lead' : 'you' },
            ...{ dependsOn: parents.map((one) => ids[one]!), ...(chat ? { roomId: chat } : {}) },
          })
          ids.push(id)
          await w.wake()
          const [turn] = w.dispatch()
          expect(w.task(id).status, JSON.stringify([w.task(id), w.errors])).toBe('running')
          const agentIn = [...below[n]!].some((one) => links[one]!.maker === 'agent')
          expect(tools(turn!)).toEqual(agentIn ? ['recall'] : ['remember', 'forget', 'recall'])
          seen[!agentIn ? 'may' : maker === 'agent' ? 'own' : 'down'] += 1
          w.say(turn!, 'finish', 'Remember this.')
          w.end(turn!)
          await w.wake()
          if (w.status(id) !== 'done') w.act(id, 'complete')
          if (chat === null) {
            // The same thread, the person's own words.
            w.talk(assignee)
            const [talk] = w.dispatch()
            expect(tools(talk!)).toEqual(['remember', 'forget', 'recall'])
            w.end(talk!)
            seen.talk += 1
          }
        }
        expect(w.errors).toEqual([])
      } finally {
        await w.close()
      }
    }),
    { numRuns: 40 },
  )
  for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(5)
}, 60_000)
