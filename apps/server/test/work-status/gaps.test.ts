import { expect, test } from 'vitest'
import { chat, goal, home, NOW, over, pause, put, read, sqlite, turn } from './world.ts'

// Decision 260: what the page needs beside the lists. Who waits for whom, who gave the work, what it does now, and what is asked.

test('an agent with a part of the goal and no turn yet is there, with whom it waits for', () => {
  const jobId = chat('parts')
  const step = goal(jobId, 'g')
  step('lead', 1, 'lead')
  sqlite.exec("UPDATE goal_parts SET state = 'working'")
  const part = { goal_id: 'g', round: 1, parent_id: 'p-lead', from_agent: 'lead' }
  put('goal_parts', { ...part, id: 'p2', n: 2, agent_id: 'builder', state: 'waits' })
  put('goal_parts', { ...part, id: 'p3', n: 3, agent_id: 'tester', state: 'waits', waits_for: 'builder' }) // prettier-ignore
  put('goal_parts', { ...part, id: 'p4', n: 4, agent_id: 'idle', state: 'stopped' })
  const none = { runId: null, messageId: null, startedAt: null, state: 'waits', total: 0 }
  expect(read(jobId).agents).toMatchObject([
    { agentId: 'lead', state: 'works', forAgent: null, waitsFor: null },
    { agentId: 'builder', ...none, forAgent: 'lead', waitsFor: null },
    { agentId: 'tester', ...none, forAgent: 'lead', waitsFor: 'builder' },
  ])
  // The next round has parts of its own.
  over('lead', 'completed')
  sqlite.exec('UPDATE goals SET round = 2')
  expect(read(jobId).agents).toEqual([])
})

test('a paused exchange says what was asked, by whom and why it stands still', () => {
  const jobId = chat('pause')
  pause('e', jobId, { pause_reason: 'turn_failed' })
  const args = JSON.stringify({ to: 'b', question: 'Which size\nshall it have?' })
  put('exchange_actions', { turn_id: 'o-e', action: 'ask', state: 'applied', args })
  const asked = 'Which size shall it have?'
  expect(read(jobId).pauses).toMatchObject([
    { kind: 'exchange', id: 'e', agentId: 'b', forAgent: 'a', reason: 'turn_failed', text: asked },
  ])
  expect(home().lines).toMatchObject([{ kind: 'asks', agentId: 'b', ask: asked, reason: 'turn_failed' }]) // prettier-ignore
})

test('whoever works says for whom, and what it does now', () => {
  const jobId = chat('now')
  put('exchanges', { id: 'x', job_id: jobId, kind: 'ask', from_agent_id: 'a', to_agent_id: 'b', state: 'live' }) // prettier-ignore
  turn('asked', jobId, { agent_id: 'b', exchange_id: 'x' })
  const tool = (name: string, args: string, more = {}) => ({ kind: 'tool', tool: name, args, result: null, status: 'running', ...more }) // prettier-ignore
  const parts = [tool('Read', 'notes.md'), tool('Bash', 'pnpm\ntest'), tool('Grep', 'x', { parentCallId: 'c' }), { kind: 'text', text: 'So' }] // prettier-ignore
  put('messages', { id: 'm-asked', job_id: jobId, room_id: 'now', author_kind: 'agent', created_at: NOW, parts: JSON.stringify(parts) }) // prettier-ignore
  expect(read(jobId).agents).toMatchObject([
    { agentId: 'b', forAgent: 'a', now: 'Bash: pnpm test' },
  ])
  // The one that asked goes on for the person.
  turn('asker', jobId, { agent_id: 'a', exchange_id: 'x' })
  expect(read(jobId).agents.find(({ agentId }) => agentId === 'a')).toMatchObject({ forAgent: null, now: null }) // prettier-ignore
  // Without a list there is nothing left to show of one that is done.
  over('asked', 'completed')
  expect(read(jobId).agents.map(({ agentId }) => agentId)).toEqual(['a'])
})
