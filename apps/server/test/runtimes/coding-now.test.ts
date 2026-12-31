import { ChatWorkResponseSchema, HomeWorkResponseSchema } from '@score/contract'
import { expect, test, vi } from 'vitest'
import {
  addAgent,
  db,
  finished,
  makeRoom,
  request,
  roomId,
  say,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// Decision 278 with the real runtime and made-up programs: what an agent does now, from its records to what a page reads.

setupCodingRuntime()

const now = async () => {
  const said = await request('GET', `/api/work-status?roomId=${roomId}`)
  return ChatWorkResponseSchema.parse(said.json()).work
}
const until = (words: string) =>
  vi.waitFor(async () => expect((await now()).agents[0]?.now).toBe(words), { timeout: 20_000, interval: 50 }) // prettier-ignore
const stop = async (turns: number) => {
  const { id } = db.sqlite.prepare('SELECT message_id AS id FROM message_runs ORDER BY rowid DESC').get()! // prettier-ignore
  await request('POST', `/api/rooms/${roomId}/messages/${id}/stop`)
  await finished(turns)
}

test('Claude Code after a finished list: the name it gave its command, not the command', async () => {
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps] write the page')
  await finished()
  await say('@coder [fixture:now] and now the orders')
  await until('Bash: Count the orders of last week')
  expect(await now()).toMatchObject({
    show: true,
    done: 3,
    total: 3,
    agents: [{ listIsOver: true }],
  })
  const home = HomeWorkResponseSchema.parse((await request('GET', '/api/work-status/home')).json())
  expect(home.home.lines).toMatchObject([
    { step: null, now: 'Bash: Count the orders of last week' },
  ])
  // The chat goes on showing the command itself, and a search is told by what it looks for.
  const steps = db.sqlite.prepare("SELECT preview, says FROM tool_calls WHERE tool != 'TodoWrite' ORDER BY seq").all() // prettier-ignore
  expect(steps.map(({ preview, says }) => [preview, says])).toEqual([
    ['/work/src', 'closeMenu'],
    ['/work/src/import.ts', null],
    ['node scripts/orders.mjs --all', 'Count the orders of last week'],
  ])
  await stop(2)
  expect((await now()).agents[0]!.now).toBeNull()
})

test('Codex, which names no command: the command', async () => {
  await addAgent({ runtime: 'codex', permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:now] go')
  await until("Bash: /bin/bash -lc 'pnpm test'")
  await stop(1)
})
