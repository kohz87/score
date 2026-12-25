// A real Score with its door open, for the app's contract test (`gradlew :core:contractTest`): made-up agents, a home that is thrown
// away, free ports of 127.0.0.1. It connects to SCORE_APP_TEST_PORT, where the test waits, and does what the person at the computer
// does, one word a line: `code`, `asks`, `stopped`, `confirm <number>`, `refuse`, `phones`, `remove`, `shut`, `open`, `room <name>` (a room
// with the agent in it), `said` (what the person wrote, in the order it came), `calm` (the agent has answered everything). It ends with the connection.
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { expect, test } from 'vitest'
import { chooseMain } from '../../server/src/domain/main-agent/main.ts'
import { beginLink, devicesOf, ROOT, withDoor } from '../../server/test/phone/door-helpers.ts'
import { addAgent, PASSWORD, rowsOf } from '../../server/test/score/join-helpers.ts'

test('a door for the app', async () => {
  const { score, port } = await withDoor()
  await addAgent(score)
  score.server.db.tx((sqlite) => chooseMain(sqlite, 'helper', new Date().toISOString()))
  await score.api('POST', '/api/tasks', { title: 'Compare three hosting plans' })

  let link = null
  const commands = {
    code: async () => (link = await beginLink(score)),
    asks: async () => ({ asks: (await devicesOf(score)).link?.asks ?? null }),
    stopped: async () => ({ stopped: (await devicesOf(score)).link?.stopped ?? null }),
    confirm: (number) => score.api('POST', `${ROOT}/link/confirm`, { id: link.id, number }),
    refuse: () => score.api('DELETE', `${ROOT}/link`),
    phones: async () => ({ phones: (await devicesOf(score)).phones }),
    async remove() {
      const { phones } = await devicesOf(score)
      for (const { id } of phones) await score.api('DELETE', `${ROOT}/phones/${id}`)
      return { removed: phones.length }
    },
    shut: () => score.api('PUT', `${ROOT}/door`, { on: false }),
    open: () => score.api('PUT', `${ROOT}/door`, { on: true, password: PASSWORD }),
    room: (name) =>
      score.api('POST', '/api/rooms', { name, leadAgentId: 'helper', members: ['helper'] }),
    said: async () => ({
      said: rowsOf(
        score,
        "SELECT room_id, parts FROM messages WHERE author_kind = 'you' ORDER BY rowid",
      ).map((row) => {
        const parts = JSON.parse(row.parts)
        const text = parts.filter(({ kind }) => kind === 'text').map((part) => part.text)
        return { chat: row.room_id, text: text.join(''), files: parts.length - text.length }
      }),
    }),
    calm: async () => {
      const runs = rowsOf(
        score,
        "SELECT state, room_id FROM message_runs WHERE state IN ('pending', 'active') AND agent_id = 'helper'",
      )
      return { calm: runs.length === 0, runs }
    },
  }
  const app = connect({ host: '127.0.0.1', port: Number(process.env.SCORE_APP_TEST_PORT) })
  const say = (value) => app.write(`${JSON.stringify(value)}\n`)
  say({ ok: { port } })
  let done = 0
  for await (const line of createInterface({ input: app })) {
    const [name, ...rest] = line.split(' ')
    try {
      say({ ok: (await commands[name](rest.join(' '))) ?? null })
      done += 1
    } catch (error) {
      say({ error: String(error) })
    }
  }
  expect(done).toBeGreaterThan(0)
})
