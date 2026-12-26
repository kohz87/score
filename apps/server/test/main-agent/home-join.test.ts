import type { HomeResponse, TaskDetail } from '@score/contract'
import { expect, test } from 'vitest'
import {
  addAgent,
  newHome,
  rowsOf,
  start,
  stop,
  until,
  PASSWORD,
  type Joined,
} from '../score/join-helpers.ts'
import { through, withPassword } from '../score/r6-helpers.ts'

// RT.U5-1, the whole server in fake mode: choosing, giving, the result, writing to another agent, and a restart in between.

const home = (joined: Joined) => joined.api<HomeResponse>('GET', '/api/home')
const say = async (joined: Joined, roomId: string, text: string) =>
  await joined.api<{ message: { id: string }; routedTo: string[] }>(
    'POST',
    `/api/rooms/${roomId}/messages`,
    { text, home: true },
  )
const directOf = async (joined: Joined, agentId: string) => {
  const { directs } = await joined.api<{ directs: { id: string; leadAgentId: string }[] }>('GET', '/api/rooms') // prettier-ignore
  return directs.find((room) => room.leadAgentId === agentId)!.id
}
const told = (joined: Joined) =>
  rowsOf(
    joined,
    "SELECT message_id, state FROM message_runs WHERE input LIKE 'This is what came of%'",
  )
const words = (joined: Joined, messageId: unknown) =>
  String(rowsOf(joined, 'SELECT parts FROM messages WHERE id = ?', String(messageId))[0]?.['parts'])

test('nobody is it at first; the person gives work out, and the result comes back once, also over a restart', async () => {
  const at = newHome()
  let joined = await start(at)
  await addAgent(joined, 'helper')
  await addAgent(joined, 'second')
  const before = await home(joined)
  expect(before.main).toBeNull()
  expect(before.candidates).toEqual(expect.arrayContaining(['helper', 'second']))
  expect((await joined.request('PUT', '/api/home/main', { agentId: 'nobody' })).statusCode).toBe(
    422,
  )

  const { main } = await joined.api<HomeResponse>('PUT', '/api/home/main', { agentId: 'helper' })
  expect(main).toMatchObject({ agentId: 'helper' })

  await say(joined, main!.roomId, '[fake:give second Slow search | slow]')
  await until(
    () =>
      rowsOf(
        joined,
        "SELECT 1 FROM passed_tasks p JOIN score_tasks t ON t.id = p.task_id AND t.status = 'running'",
      )[0],
  )
  const [card] = (await home(joined)).passed
  expect(card).toMatchObject({ taskId: expect.any(String) })
  // Its card stands at the reply that gave it.
  expect(words(joined, card!.messageId)).toContain('I use a tool')

  await stop(joined)
  joined = await start(at)
  const [reply] = await until(() => {
    const rows = told(joined)
    return rows[0]?.['state'] === 'completed' ? rows : null
  })
  expect(words(joined, reply!['message_id'])).toContain('It came back: Slow search')
  await stop(joined)
  joined = await start(at)
  expect(told(joined)).toHaveLength(1)
  expect((await home(joined)).passed).toEqual([card])
})

test('a message to another agent stands in its own chat and on Home, with its answer', async () => {
  const joined = await start()
  await addAgent(joined, 'helper')
  await addAgent(joined, 'second')
  const { main } = await joined.api<HomeResponse>('PUT', '/api/home/main', { agentId: 'helper' })
  const second = await directOf(joined, 'second')
  const { message, routedTo } = await say(joined, second, '@second are you there?')
  expect(routedTo).toEqual(['second'])
  const [sent] = await (async () => {
    await until(() => rowsOf(joined, "SELECT 1 FROM message_runs WHERE agent_id = 'second' AND state = 'completed'")[0]) // prettier-ignore
    return (await home(joined)).sent
  })()
  expect(sent).toMatchObject({
    ...{ messageId: message.id, agentId: 'second', roomId: second, state: 'answered' },
    ...{ text: '@second are you there?', answer: expect.stringContaining('made-up reply') },
  })
  // A name in the middle of a sentence is somebody the person speaks of: the main agent answers.
  expect((await say(joined, main!.roomId, 'ask @second about it')).routedTo).toEqual(['helper'])
  expect((await home(joined)).sent).toHaveLength(1)
  // Nobody is the main agent any more: Home shows nothing, and every chat stays.
  const none = await joined.api<HomeResponse>('PUT', '/api/home/main', { agentId: null })
  expect(none).toMatchObject({ main: null, passed: [], sent: [] })
})

test('after a search what is given out waits for Start: one version, once, on two devices and over a restart', async () => {
  const at = newHome()
  let joined = await start(at)
  await addAgent(joined, 'helper')
  await addAgent(joined, 'second')
  const { main } = await joined.api<HomeResponse>('PUT', '/api/home/main', { agentId: 'helper' })
  const turns = () =>
    rowsOf(joined, "SELECT state FROM message_runs WHERE agent_id = 'helper'").map(
      ({ state }) => state,
    )
  const replied = (n: number) =>
    until(() => (turns().length === n && turns().every((state) => state === 'completed') ? [1] : null)) // prettier-ignore
  await withPassword(joined)
  await joined.api('POST', '/api/model-providers', {
    ...{ id: 'searches', kind: 'anthropic', label: 'Anthropic', local: false, pricing: 'person' },
    baseUrl: 'https://api.anthropic.com/v1',
  })
  await joined.api('PUT', '/api/model-providers/searches/key', {
    ...{ key: 'made-up-key-of-nobody', password: PASSWORD, acceptReaders: [] },
  })
  await joined.api('PUT', '/api/model-providers/searches/prices', {
    ...{ model: 'fake-small', inputUsd: 1, outputUsd: 5, cacheReadUsd: null, cacheWriteUsd: null },
  })
  await say(joined, main!.roomId, '[fake:search slow search]')
  const { run_id: run } = await until(() => rowsOf(joined, "SELECT run_id FROM message_runs WHERE agent_id = 'helper' AND run_id IS NOT NULL")[0]) // prettier-ignore
  expect(await through(joined, String(run))).toHaveLength(1)
  await replied(1)
  await say(joined, main!.roomId, '[fake:give second Slow search | "Look at the index."]')
  await replied(2)
  const [card] = (await home(joined)).passed
  expect(card).toMatchObject({ held: true })
  const task = () => joined.api<TaskDetail>('GET', `/api/tasks/${card!.taskId}`)
  const read = await task()
  expect(read).toMatchObject({ hermesStatus: 'todo', body: 'Look at the index.' })
  const [reply] = rowsOf(joined, 'SELECT parts FROM messages WHERE id = ?', card!.messageId)
  expect(String(reply!['parts'])).toContain('press Start')

  await stop(joined)
  joined = await start(at)
  expect(await task()).toMatchObject({ hermesStatus: 'todo' })
  const press = (seen: string) =>
    joined.request('POST', `/api/tasks/${card!.taskId}/actions`, {
      ...{ action: 'start', from: 'needs_you', seen },
    })
  // Somebody changed it after it was read: nobody starts what they haven't seen.
  await joined.api('PATCH', `/api/tasks/${card!.taskId}`, { body: 'Look at the log too.' })
  const late = await press(read.updatedAt)
  expect(late.statusCode).toBe(409)
  expect(late.body).toContain('changed since you read it')
  expect(await task()).toMatchObject({ hermesStatus: 'todo' })
  const now = (await task()).updatedAt
  const both = await Promise.all([press(now), press(now)])
  expect(both.map(({ statusCode }) => statusCode).sort()[0]).toBe(200)
  const [told1] = await until(() => {
    const rows = told(joined)
    return rows[0]?.['state'] === 'completed' ? rows : null
  })
  expect(words(joined, told1!['message_id'])).toContain('It came back: Slow search')
  await stop(joined)
  joined = await start(at)
  expect(told(joined)).toHaveLength(1)
  const begun = "SELECT 1 FROM score_task_activity WHERE kind = 'begin' AND task_id = ?"
  expect(rowsOf(joined, begun, card!.taskId)).toHaveLength(1)
})
