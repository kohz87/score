import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { changeRecap, markChange } from '../../src/domain/engine-change/points.ts'
import { jobRunInput } from '../../src/domain/exchanges/context.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { MessageRunSchema } from '../../src/domain/message-runs.ts'
import { cliSessionFor, rememberCliSession } from '../../src/runtimes/coding/store.ts'
import { insertRow } from '../db-helpers.ts'
import { AT } from './helpers.ts'
import { ask, said, seen, world, type World } from './work-helpers.ts'

// docs/bugs/v2.md GR-6: the goals of a chat share one work room, so whoever was on the card from outside the room read the earlier
// ones. A guest gets this goal and nothing else of the chat; a member keeps what it knows.

vi.setConfig({ testTimeout: 120_000 })

/** What the agent at work is told, and the session its program goes on with. */
function givenNow(w: World) {
  const { turnId } = w.now()!
  const turn = MessageRunSchema.parse(w.sqlite.prepare('SELECT * FROM message_runs WHERE turn_id = ?').get(turnId)) // prettier-ignore
  const input = jobRunInput(w.sqlite, turn, { coding: true })
  const session = cliSessionFor(w.sqlite, turn.job_id!, turn.agent_id)
  return {
    said: `${input}\n${changeRecap(w.sqlite, turn) ?? ''}`,
    session,
    /** What its program does with it. */
    remember: (name: string) =>
      rememberCliSession(w.sqlite, turn.job_id!, turn.agent_id, session ?? name, AT),
  }
}
const join = (w: World, isIn: boolean) =>
  w.sqlite
    .prepare('UPDATE rooms SET members = ? WHERE id = ?')
    .run(JSON.stringify(isIn ? ['atlas', 'birch'] : ['atlas']), goalRow(w.sqlite, w.id).room_id)

/** Whatever else can stand in the work room. */
const EXTRAS: Record<string, (w: World, word: string, n: number) => void> = {
  summary(w, text, n) {
    const { roomId, jobId } = seen(w).work.chat!
    const covers = w.sqlite.prepare('SELECT id FROM messages WHERE job_id = ? ORDER BY rowid DESC LIMIT 1').get(jobId)! // prettier-ignore
    const parts = [{ kind: 'summary', text, coversUntil: covers['id'], stale: false }]
    insertRow(w.sqlite, 'messages', {
      ...{ id: `summary-${w.id}-${n}`, room_id: roomId, job_id: jobId, author_kind: 'agent' },
      ...{ author_agent_id: 'atlas', to: '[]', refs: '[]', parts: JSON.stringify(parts) },
      ...{ streaming: 0, created_at: AT, updated_at: AT },
    })
  },
  pin(w, text, n) {
    const { roomId, jobId } = seen(w).work.chat!
    const id = `pinned-${w.id}-${n}`
    insertRow(w.sqlite, 'messages', {
      ...{ id, room_id: roomId, job_id: jobId, author_kind: 'you', to: '[]', refs: '[]' },
      ...{ parts: JSON.stringify([{ kind: 'text', text }]), streaming: 0 },
      ...{ created_at: AT, updated_at: AT },
    })
    w.sqlite.prepare('INSERT INTO room_pins (room_id, message_id, pinned_at) VALUES (?, ?, ?)').run(roomId, id, AT) // prettier-ignore
  },
  'another engine': (w) => markChange(w.sqlite, { agentId: 'birch', from: 'codex', to: 'claude-code' }, AT), // prettier-ignore
}

test('a guest is told of this goal alone, and its program remembers no other; a member keeps all', async () => {
  const reached = new Set<string>()
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          isIn: fc.boolean(),
          extras: fc.subarray(Object.keys(EXTRAS)),
          again: fc.boolean(),
        }),
        { minLength: 2, maxLength: 4 },
      ),
      async (goals) => {
        const w = await world({}, false, [], { members: ['atlas'] })
        try {
          await w.endGoal()
          for (const [n, { isIn, extras, again }] of goals.entries()) {
            const mark = `goal${n}-`
            join(w, isIn)
            await w.another({
              text: `${mark}text`,
              added: ['birch'],
              end: { kind: 'rounds', rounds: 2 },
            })
            givenNow(w).remember('atlas-session')
            await w.end({ changes: true, reply: `${mark}first${ask('birch', `${mark}question`)}` })
            for (const [at, name] of extras.entries()) EXTRAS[name]!(w, `${mark}${name}`, at)
            for (let turn = 0; turn < (again ? 2 : 1); turn += 1) {
              expect(w.now()!.agent).toBe('birch')
              const { said: told, session, remember } = givenNow(w)
              expect(told).toContain(`${mark}question`)
              const others = goals.flatMap((_, m) => (m !== n && told.includes(`goal${m}-`) ? [m] : [])) // prettier-ignore
              if (!isIn) {
                expect(others).toEqual([])
                expect(session).toBe(turn === 0 ? null : `birch-${n}`)
                reached.add('guest')
              } else if (n > 0) {
                // Its program goes on where it was, or it is told.
                if (goals[n - 1]!.isIn) expect(session).not.toBeNull()
                reached.add(others.length ? 'told' : 'remembers')
              }
              remember(`birch-${n}`)
              await w.say(`${mark}words`)
              await w.end({ changes: true, reply: `${mark}answer${said('Looked.').slice(5)}` })
              if (turn === 0 && again) await w.end({ changes: true, reply: ask('birch', `${mark}question`) }) // prettier-ignore
            }
            await w.endGoal()
          }
          expect(w.errors).toEqual([])
        } finally {
          w.sqlite.exec('DELETE FROM coding_sessions; DELETE FROM engine_changes; DELETE FROM room_pins') // prettier-ignore
          await w.close()
        }
      },
    ),
    { numRuns: 60 },
  )
  expect([...reached].sort()).toEqual(['guest', 'remembers', 'told'])
})
