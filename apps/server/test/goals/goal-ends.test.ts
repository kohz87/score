import { expect, test } from 'vitest'
import { startGoal } from '../../src/domain/goals/acts.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { removeAgent } from '../../src/domain/score-agents/lifecycle.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { AT, newGoal, ROOM, services, started, team, view } from './helpers.ts'

// Decision 240: a goal and the chat it stands in go together (LW-j).

test('a card in a chat that was closed can’t be started', () => {
  const sqlite = team()
  const id = newGoal(sqlite)
  const { job_id, version } = goalRow(sqlite, id)
  const closed = (at: string | null) =>
    sqlite.prepare('UPDATE jobs SET state = ?, closed_at = ? WHERE id = ?').run(at ? 'closed' : 'open', at, job_id) // prettier-ignore
  const start = () => startGoal(sqlite, id, version, { services, now: AT })
  closed(AT)
  expect(start).toThrow()
  expect(view(sqlite, id).state).toBe('filling')
  closed(null)
  start()
  expect(view(sqlite, id).state).toBe('waiting')
})

test('a goal ends with its agent also when Score runs that agent by now', async () => {
  const sqlite = team()
  const id = started(sqlite)
  // What a change of engine leaves: the chat with its goal, and an agent of Score's own.
  sqlite.prepare("UPDATE rooms SET lead_agent_id = 'cedar' WHERE id = ?").run(ROOM)
  const submit = (async ({ apply }: { apply(at: object): unknown }) => {
    sqlite.exec('BEGIN')
    apply({ sqlite, now: AT })
    sqlite.exec('COMMIT')
  }) as unknown as Ingest['submit']
  expect(await removeAgent({ submit }, 'cedar')).toEqual([id])
  expect(view(sqlite, id)).toMatchObject({
    state: 'ended',
    ended: { outcome: 'not_met', note: expect.stringContaining('was removed from the team.') as string }, // prettier-ignore
  })
})
