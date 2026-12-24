import type { AgentMemory, SkillItem, SubagentRow, TeamSkill } from '@score/contract'
import { expect, test } from 'vitest'
import { skillFiles } from '../skills/skills-helpers.ts'
import { entriesOf, rows } from './engine-helpers.ts'
import {
  calls,
  MODEL,
  PASSWORD,
  say,
  settled,
  start,
  stop,
  until,
  type Chat,
  type Joined,
} from './join-helpers.ts'
import { addWorker, cards, decide, said, status, waitingCard } from './tools-join-helpers.ts'

// RT.R4 on a whole server in fake mode, by its own routes: a chat that is summed up and taken back, memory, a skill and helpers.

const LONG = 'word '.repeat(1700)
const sessionOf = ({ server: { db } }: Joined, chat: Chat) =>
  String(
    rows(
      db,
      "SELECT session_id FROM score_sessions WHERE job_id = ? AND session_id NOT LIKE 'sa_%'",
      chat.id,
    )[0]!['session_id'],
  )
const talk = async (joined: Joined, chat: Chat, text: string) => {
  const run = await say(joined, chat, text)
  expect(await settled(joined, run)).toMatchObject({ status: 'completed' })
  return run
}
const messageOf = ({ server: { db } }: Joined, run: string) =>
  String(rows(db, 'SELECT parent_message_id AS id FROM message_runs WHERE run_id = ?', run)[0]!['id']) // prettier-ignore
/** What the model gets of the chat, as the meter counts it. */
const conversation = async ({ api }: Joined, id: string, session: string) =>
  (
    await api<{ parts: { kind: string; tokens: number }[] }>(
      'GET',
      `/api/agents/${id}/sessions/${session}/context`,
    )
  ).parts.find(({ kind }) => kind === 'conversation')!.tokens
const compacted = async (joined: Joined, id: string, session: string) => {
  const { commandId } = await joined.api<{ commandId: string }>(
    'POST',
    `/api/agents/${id}/sessions/${session}/compact`,
    { keepRecent: 1 },
  )
  return until(() => {
    const [event] = rows(
      joined.server.db,
      "SELECT data FROM events WHERE type = 'session.compacted' AND json_extract(data, '$.commandId') = ?",
      commandId,
    )
    return event && (JSON.parse(String(event['data'])) as { status: string })
  })
}
const helpersOf = async ({ api }: Joined, chat: Chat) =>
  (await api<{ items: SubagentRow[] }>('GET', `/api/jobs/${chat.id}/subagents`)).items

test('"Compact", then back to before it: the old text is what the agent has again', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  const runs = [await talk(joined, chat, `One ${LONG}`), await talk(joined, chat, `Two ${LONG}`)]
  const session = sessionOf(joined, chat)
  const whole = await conversation(joined, id, session)
  runs.push(await talk(joined, chat, `Three ${LONG}`))
  expect(await compacted(joined, id, session)).toMatchObject({ status: 'compacted' })
  expect(await conversation(joined, id, session)).toBeLessThan(whole)
  runs.push(await talk(joined, chat, 'Four'))

  await joined.api('POST', `/api/rooms/${chat.roomId}/messages/${messageOf(joined, runs[2]!)}/rewind`, { mode: 'edit' }) // prettier-ignore
  expect(await conversation(joined, id, session)).toBe(whole)
  // Nothing was deleted: the summary and the turns after it are only marked.
  const [kept] = rows(
    joined.server.db,
    "SELECT count(*) AS n, sum(rewound_at IS NOT NULL AND role = 'summary') AS summaries FROM score_entries WHERE session_id = ?",
    session,
  )
  expect(kept).toEqual({ n: 9, summaries: 1 })
  await talk(joined, chat, 'Three again')
}, 60_000)

test('a change of the engine and back: a chat that was summed up before it can’t be taken back to before the change', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  await joined.api('PUT', '/api/session/security/password', { password: PASSWORD })
  const first = await talk(joined, chat, `One ${LONG}`)
  await talk(joined, chat, `Two ${LONG}`)
  const session = sessionOf(joined, chat)
  expect(await compacted(joined, id, session)).toMatchObject({ status: 'compacted' })
  const { instructions } = await joined.api<{ instructions: { digest: string } }>('GET', `/api/agents/${id}/engine?to=codex`) // prettier-ignore
  const change = { confirm: true, password: PASSWORD, instructionsDigest: instructions.digest }
  await joined.api('PUT', `/api/agents/${id}/engine`, { engine: 'codex', ...change })
  await joined.api('PUT', `/api/agents/${id}/engine`, {
    ...{ engine: 'score', confirm: true, password: PASSWORD },
    model: { providerId: `${id}-models`, model: MODEL },
  })
  await talk(joined, chat, 'Three')
  const marks = () =>
    rows(joined.server.db, 'SELECT 1 FROM score_entries WHERE rewound_at IS NOT NULL')
  const refused = await joined.request('POST', `/api/rooms/${chat.roomId}/messages/${messageOf(joined, first)}/rewind`, { mode: 'edit' }) // prettier-ignore
  expect(refused.statusCode).toBe(409)
  expect(marks()).toEqual([])
}, 60_000)

test('a window that is smaller than Score knew: the loop sums up, asks again, and the turn is answered', async () => {
  const joined = await start()
  const { chat } = await addWorker(joined)
  // More than the 20,000 tokens that stay word for word.
  for (let n = 0; n < 12; n += 1) await talk(joined, chat, `${n} ${LONG}`)
  const run = await talk(joined, chat, 'And now? [fake:full]')
  const [first, ...others] = calls(joined, run).map(({ outcome }) => outcome)
  // The refusal, the summary in one or more parts, and the answer.
  expect(first).toBe('rejected')
  expect(others.length).toBeGreaterThanOrEqual(2)
  expect(new Set(others)).toEqual(new Set(['ok']))
  expect(entriesOf(joined.server.db, run).map(([role]) => role)).toContain('summary')
}, 60_000)

test('what it was told to remember in one chat it knows in the next, until the person forgets it', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  await talk(joined, chat, '[fake:remember The release is on Friday]')
  const notes = async () =>
    (await joined.api<AgentMemory>('GET', `/api/agents/${id}/memory-folder`)).notes
  const [note] = await notes()
  expect(note).toMatchObject({ name: 'About its work', inPrompt: true, chat: { roomId: chat.roomId } }) // prettier-ignore
  const other = await joined.api<Chat>('POST', `/api/agents/${id}/chats`, {})
  expect(said(joined, await talk(joined, other, '[fake:recall]'))).toContain(
    'The release is on Friday',
  )
  await joined.api('POST', '/api/knowledge/memory/forget', { path: note!.path })
  expect(await notes()).toEqual([])
  expect(said(joined, await talk(joined, other, 'Again [fake:recall]'))).toBe('I have no notes.')
  // Nor does the call that wrote it still say it.
  expect(JSON.stringify(rows(joined.server.db, 'SELECT parts FROM score_entries WHERE role = \'assistant\' AND session_id = ?', sessionOf(joined, chat)))).not.toContain('Friday') // prettier-ignore
}, 60_000)

test('a skill of the team is loaded only by an agent that has it', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  await joined.api<TeamSkill>('PUT', '/api/skills/notes', {
    files: skillFiles('notes', 'First read, then write.'),
  })
  const without = await talk(joined, chat, '[fake:skill notes]')
  expect(said(joined, without)).toBe('I have no tool load_skill here.')
  await joined.api<SkillItem>('PATCH', `/api/agents/${id}/skills/notes`, { enabled: true })
  const run = await talk(joined, chat, 'Now [fake:skill notes]')
  expect(said(joined, run)).toContain('First read, then write.')
}, 60_000)

test('two helpers with one card: both come back; Stop ends the turn and all of them, and a restart leaves nothing open', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  const run = await say(joined, chat, 'Tidy up [fake:delegate-asks 2]')
  const card = await waitingCard(joined, run)
  expect((await helpersOf(joined, chat)).filter(({ waitingOnYou }) => waitingOnYou)).toHaveLength(1)
  expect((await decide(joined, card, 'once')).statusCode).toBeLessThan(300)
  await settled(joined, run)
  expect(said(joined, run)).toMatch(/Helper 1 \(done\)[^]*Helper 2 \(done\)/)
  expect(await helpersOf(joined, chat)).toMatchObject([{ state: 'done' }, { state: 'done' }])

  const stopped = await say(joined, chat, 'Once more [fake:delegate-asks 2]')
  await waitingCard(joined, stopped)
  await joined.api('POST', `/api/jobs/${chat.id}/stop`, {})
  await until(() => status(joined, stopped) === 'cancelled')
  expect(cards(joined, stopped)).toMatchObject([{ status: 'withdrawn' }])
  const after = await helpersOf(joined, chat)
  expect(after).toHaveLength(4)
  expect(after.filter(({ state }) => state === 'running')).toEqual([])
  // What the person read of it is in the turn's own session, and in none of a helper's.
  const [own] = rows(
    joined.server.db,
    "SELECT DISTINCT session_id AS id FROM score_entries WHERE run_id = ? AND role = 'user' AND session_id NOT LIKE 'sa_%'",
    stopped,
  )
  expect(own!['id']).toBe(sessionOf(joined, chat))

  const third = await say(joined, chat, 'And again [fake:delegate-asks 2]')
  await waitingCard(joined, third)
  await stop(joined)
  const again = await start(joined.home)
  expect(await settled(again, third)).toMatchObject({ status: 'interrupted' })
  expect((await helpersOf(again, chat)).filter(({ state }) => state === 'running')).toEqual([])
  expect(cards(again, third).filter(({ status }) => status === 'pending')).toEqual([])
  expect(said(again, await talk(again, chat, 'Still there? [fake:tool]'))).toContain('The command ran') // prettier-ignore

  // Its helpers have the agent's own model: a Hermes setting is refused, and changes nothing.
  const limits = await again.api('GET', `/api/agents/${id}/subagents`)
  expect(limits).toMatchObject({ control: 'limits', model: null, maxIterations: null, timeoutSeconds: null }) // prettier-ignore
  for (const over of [{ model: 'other' }, { maxIterations: 5 }, { timeoutSeconds: 60 }]) {
    const refused = await again.request('PUT', `/api/agents/${id}/subagents`, { ...over, maxConcurrent: 1 }) // prettier-ignore
    expect([refused.statusCode, refused.json().error.code]).toEqual([422, 'unsupported'])
  }
  expect(await again.api('GET', `/api/agents/${id}/subagents`)).toEqual(limits)
  // Off: the model isn't offered any.
  await again.api('PUT', `/api/agents/${id}/subagents`, { enabled: false })
  const off = await talk(again, chat, 'Alone now [fake:delegate 2]')
  expect(said(again, off)).toBe('I have no tool delegate here.')
}, 60_000)
