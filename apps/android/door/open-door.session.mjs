// A real Score with its door open, for the app's contract test (`gradlew :core:contractTest`): made-up agents, a home that is thrown
// away, free ports of 127.0.0.1. It connects to SCORE_APP_TEST_PORT, where the test waits, and does what the person at the computer
// does, one word a line: `code`, `asks`, `stopped`, `confirm <number>`, `refuse`, `phones`, `remove`, `shut`, `open`, `room <name>` (a room
// with the agent in it), `mails <n>` (the agent wants to move so many to the trash, which asks), `later` (a task for tomorrow), `gives` (a task that asks for its Start,
// given out by one that waits for it), `finished <words>` (a task that is done, with what was written about it), `worker` (another agent that takes tasks), `asked` (a task that waits for its Start), `tasks` (each one, and how often it was begun), `said` (what the person wrote, in the order it came), `danger` (an agent wants to run a command that asks), `web <choice>` (the person answers all approvals in Score), `calm` (the agent has answered everything), `app <build> <bytes>` (somebody puts an app into Score's folder for the phones), `mute <on|off>` (every connection but the agent's own takes the question for its models and says nothing), `works` (an agent
// opens a page on its made-up screen, reads it and waits), `over` (whether that work has ended), `note <json>` (somebody writes `body` into the note at `path`), `written <path>` (a note as the web has it), `closed <path>` (no agent may read it),
// `fact <words>` (the agent remembers it). It ends with the connection.
import { mkdirSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, test } from 'vitest'
import { chooseMain } from '../../server/src/domain/main-agent/main.ts'
import { FakeProvider } from '../../server/src/runtimes/score/fake-provider.ts'
import { beginLink, devicesOf, ROOT, withDoor } from '../../server/test/phone/door-helpers.ts'
import { giveGmail } from '../../server/test/phone/mail-helpers.ts'
import { asksStart, givenBy } from '../../server/test/phone/start-helpers.ts'
import { atWork, statusOf } from '../../server/test/phone/screen-helpers.ts'
import { screened } from '../../server/test/score/r6-helpers.ts'
import { addWorker, decide } from '../../server/test/score/tools-join-helpers.ts'
import { addAgent, newChat, PASSWORD, rowsOf, say } from '../../server/test/score/join-helpers.ts'

test('a door for the app', async () => {
  const { score, port } = await withDoor()
  await addAgent(score)
  score.server.db.tx((sqlite) => chooseMain(sqlite, 'helper', new Date().toISOString()))
  await score.api('POST', '/api/tasks', { title: 'Compare three hosting plans' })

  let link = null
  let screenRun = null
  const { listModels } = FakeProvider.prototype
  const noteAt = (path) =>
    `/api/knowledge/notes/${path.split('/').map(encodeURIComponent).join('/')}`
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
    async mails(count) {
      await giveGmail(score, 'helper', 'ask')
      await say(score, await newChat(score), `Clean up [fake:trash ${count}]`)
    },
    async danger() {
      const { chat, id } = await addWorker(score)
      await say(score, chat, 'Tidy up [fake:dangerous]')
      return { id }
    },
    async web(choice) {
      const open = rowsOf(
        score,
        "SELECT id FROM approvals WHERE phase = 'human_pending' AND status = 'pending' AND visible = 1",
      )
      for (const card of open) await decide(score, card, choice)
      return { answered: open.length }
    },
    later: () =>
      score.api('POST', '/api/tasks', {
        title: 'Look at the numbers',
        assignee: 'helper',
        when: {
          kind: 'wait',
          at: new Date(Date.now() + 86_400_000).toISOString(),
          timezone: 'UTC',
        },
      }),
    gives: async () => {
      const lead = await score.api('POST', '/api/tasks', { title: 'Plan the week' })
      const id = asksStart(score, { assignee: 'helper' })
      await givenBy(score, lead.id, id)
      return { id }
    },
    async worker() {
      return { id: (await addWorker(score)).id }
    },
    asked: async () => ({ id: asksStart(score, { assignee: (await addWorker(score)).id }) }),
    tasks: async () => ({
      tasks: rowsOf(
        score,
        `SELECT t.id, t.title, t.status, (SELECT count(*) FROM jobs j WHERE json_extract(j.source, '$.triggerId') = t.id) AS begun
         FROM score_tasks t ORDER BY t.rowid`,
      ),
    }),
    async finished(words) {
      const { id } = await score.api('POST', '/api/tasks', { title: 'Compare the plans' })
      await score.api('POST', `/api/tasks/${id}/actions`, {
        ...{ action: 'complete', ...(words ? { text: words } : {}) },
      })
      return { id }
    },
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
    app(words) {
      const [build, size] = words.split(' ')
      const folder = join(score.home, 'android-app')
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, `score-0.2.0-${build}.apk`), Buffer.alloc(Number(size), build))
    },
    async mute(word) {
      FakeProvider.prototype.listModels = listModels
      if (word === 'off') return
      await score.api('POST', '/api/model-providers', {
        ...{ id: 'mute', kind: 'openai-compatible', label: 'The mute one', local: true },
        ...{ pricing: 'none', baseUrl: 'http://127.0.0.1:9/v1' },
      })
      // The agent's own is asked first.
      let asked = 0
      FakeProvider.prototype.listModels = function (signal) {
        return asked++ === 0 ? listModels.call(this, signal) : new Promise(() => {})
      }
    },
    async works() {
      screenRun = await atWork(score, await screened(score))
      return { id: 'writer', run: screenRun }
    },
    async note(json) {
      const { path, body } = JSON.parse(json)
      const now = await score.request('GET', noteAt(path))
      const etag = now.statusCode === 200 ? now.json().etag : null
      return score.api('PUT', noteAt(path), { body, etag })
    },
    async written(path) {
      const now = await score.request('GET', noteAt(path))
      return now.statusCode === 200 ? { body: now.json().body, access: now.json().access } : null
    },
    closed: (path) => score.api('PUT', '/api/knowledge/access', { path, access: 'none' }),
    fact: (text) => score.api('POST', '/api/agents/helper/memory-folder/facts', { text }),
    over: async () => ({ over: statusOf(score, screenRun) === 'cancelled' }),
    calm: async () => {
      const runs = rowsOf(
        score,
        "SELECT state, room_id FROM message_runs WHERE state IN ('pending', 'active') AND agent_id = 'helper'",
      )
      return { calm: runs.length === 0, runs }
    },
  }
  const app = connect({ host: '127.0.0.1', port: Number(process.env.SCORE_APP_TEST_PORT) })
  const answer = (value) => app.write(`${JSON.stringify(value)}\n`)
  answer({ ok: { port } })
  let done = 0
  for await (const line of createInterface({ input: app })) {
    const [name, ...rest] = line.split(' ')
    try {
      answer({ ok: (await commands[name](rest.join(' '))) ?? null })
      done += 1
    } catch (error) {
      answer({ error: String(error) })
    }
  }
  expect(done).toBeGreaterThan(0)
})
