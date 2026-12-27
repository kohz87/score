import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { insertRow } from '../db-helpers.ts'
import { browse, screened } from '../score/r6-helpers.ts'
import { addAgent, newChat, rowsOf, say, until, type Joined } from '../score/join-helpers.ts'
import { cards, decide } from '../score/tools-join-helpers.ts'
import { devicesOf, linkPhone } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'
import {
  AT_WORK,
  atWork,
  screen,
  screens,
  screenWorld,
  statusOf,
  untilAtWork,
} from './screen-helpers.ts'

// Stop under a screen (decision 237): the one work that was shown, and nothing else.

const stop = (phone: MadeUpPhone, run: string | null, key: string = randomUUID(), id = 'writer') =>
  phone.ask('POST', `/screens/${id}/stop`, { key, run })
const told = ({ status, json }: Awaited<ReturnType<typeof stop>>) => [status, json.state ?? json.error?.code] // prettier-ignore
const taskRow = (score: Joined, id: string) =>
  rowsOf(score, 'SELECT status, job_id FROM score_tasks WHERE id = ?', id)[0]!

test('a reply: it ends as with the Stop of its chat, once, and stands in the log with the phone’s name', async () => {
  const { score, chat, phone } = await screenWorld()
  await atWork(score, chat)
  const { run, title } = await screen(phone)
  const key = randomUUID()
  // Twice at the same moment, and once more after a lost answer.
  const both = await Promise.all([stop(phone, run, key), stop(phone, run, key)])
  expect([...both, await stop(phone, run, key)].map(told)).toEqual([[200, 'stopped'], [200, 'stopped'], [200, 'stopped']]) // prettier-ignore
  expect(statusOf(score, run!)).toBe('cancelled')
  const { acts } = await devicesOf(score)
  expect(acts).toEqual([
    expect.objectContaining({ act: 'stop', phone: 'My phone', agent: 'The writer', detail: title }),
  ])
  // What it did stays to be read, and the page says who ended it.
  const after = await screen(phone)
  expect(after).toMatchObject({ state: 'off', stopped: true, run: null, seq: null, stop: null, title: null }) // prettier-ignore
  expect(after.steps.at(-1)?.words).toBe('Read the page')
  expect((await screens(phone)).rest.find(({ agentId }) => agentId === 'writer')?.stopped).toBe(true) // prettier-ignore
  // Pressed anew: it was over before.
  const again = await stop(phone, run)
  expect(told(again)).toEqual([409, 'over'])
  expect(again.json.error.message).toBe('It had finished already.')
  expect((await devicesOf(score)).acts).toHaveLength(1)
}, 60_000)

test('a task goes where the web’s Stop puts it, and what waits for this agent goes on', async () => {
  const { score, phone } = await screenWorld()
  const body = { agentId: 'writer', start: 'now', text: `Go on. [fake:browser ${AT_WORK}]` }
  const { id } = await phone.good('POST', '/tasks', { key: randomUUID(), title: 'Compare three offers', ...body }) // prettier-ignore
  const run = await until(() => rowsOf(score, "SELECT id FROM runs WHERE profile = 'writer'")[0]?.['id'] as string | undefined) // prettier-ignore
  const next = await phone.good('POST', '/tasks', { key: randomUUID(), title: 'Draw the cover', ...body }) // prettier-ignore
  await untilAtWork(score, run)
  expect((await phone.good('GET', `/tasks/${id}`)).screen).toBe('writer')
  expect(await screen(phone)).toMatchObject({ run, taskId: id, title: 'Compare three offers', stop: { next: 'Draw the cover' } }) // prettier-ignore
  expect((await stop(phone, run)).status).toBe(200)
  await until(() => taskRow(score, id)['status'] !== 'running')
  const task = await phone.good('GET', `/tasks/${id}`)
  expect([task.column, task.screen]).toEqual(['todo', undefined])
  // The next one begins by itself.
  await until(() => taskRow(score, next.id)['status'] === 'running')
  expect(await until(() => rowsOf(score, "SELECT id FROM runs WHERE profile = 'writer' AND status != 'cancelled'")[0])).toBeTruthy() // prettier-ignore
}, 60_000)

test('a workflow and a work that is in no chat are stopped on the web', async () => {
  const { score, chat, phone } = await screenWorld()
  const run = await atWork(score, chat)
  const at = new Date().toISOString()
  const change = (sql: string, ...args: string[]) =>
    score.server.db.tx((sqlite) => void sqlite.prepare(sql).run(...args))
  // As the turn of a step of a workflow has it.
  change("UPDATE message_runs SET orchestration_attempt_id = 'made-up' WHERE run_id = ?", run)
  expect(await screen(phone)).toMatchObject({ run, stop: null })
  const refused = await stop(phone, run)
  expect([...told(refused), refused.json.error.message]).toEqual([409, 'changed', 'Score can’t stop this from a phone. Stop it on the web.']) // prettier-ignore
  change('UPDATE message_runs SET orchestration_attempt_id = NULL WHERE run_id = ?', run)
  expect((await screen(phone)).stop).toEqual({ next: null })

  // Begun in a terminal: Score sees it, and nobody asked for it here.
  score.server.db.tx((sqlite) => {
    insertRow(sqlite, 'runs', { id: 'outside', profile: 'writer', origin: 'gateway', status: 'running', started_at: at, updated_at: at }) // prettier-ignore
    insertRow(sqlite, 'watch_frames', { agent_id: 'writer', seq: 999, at, run_id: 'outside', surface: 'terminal', payload: '{"cwd":"","command":"ls","output":"","status":"ok"}', caption: 'Ran ls', marker_kind: 'command' }) // prettier-ignore
  })
  // The newest step decides which of the two is shown.
  expect(await screen(phone)).toMatchObject({ run: 'outside', title: null, chat: null, taskId: null, stop: null }) // prettier-ignore
  expect(told(await stop(phone, 'outside'))).toEqual([409, 'changed'])
  expect(statusOf(score, 'outside')).toBe('running')
  // The other one still can be, by the number that the phone was shown.
  expect(told(await stop(phone, run))).toEqual([200, 'stopped'])
}, 60_000)

test('an engine that didn’t take the Stop is asked again by the same press', async () => {
  const { score, chat, phone } = await screenWorld()
  const run = await atWork(score, chat)
  const engine = score.server.port.engines.engineOfRun(run, 'writer')
  const real = engine.stopRun.bind(engine)
  engine.stopRun = () => Promise.reject(new Error('Not now'))
  const key = randomUUID()
  for (let n = 0; n < 3; n++) expect((await stop(phone, run, key)).status).toBe(500)
  engine.stopRun = real
  expect(told(await stop(phone, run, key))).toEqual([200, 'stopped'])
  // One press, however often it was sent.
  expect((await devicesOf(score)).acts).toHaveLength(1)
}, 60_000)

test.each(['reply', 'task'])('while a %s goes on after its Stop, the same press asks the engine once more each time, and is one line', async (what) => {
  const { score, chat, phone } = await screenWorld()
  let run: string
  if (what === 'reply') run = await atWork(score, chat)
  else {
    await phone.good('POST', '/tasks', { key: randomUUID(), title: 'Compare three offers', agentId: 'writer', start: 'now', text: `Go on. [fake:browser ${AT_WORK}]` }) // prettier-ignore
    run = await until(() => rowsOf(score, "SELECT id FROM runs WHERE profile = 'writer'")[0]?.['id'] as string | undefined) // prettier-ignore
    await untilAtWork(score, run)
  }
  const engine = score.server.port.engines.engineOfRun(run, 'writer')
  const real = engine.stopRun.bind(engine)
  let asked = 0
  // It heard it, and its work goes on.
  engine.stopRun = () => Promise.resolve(void asked++)
  const key = randomUUID()
  for (const times of [1, 2, 3]) {
    expect(told(await stop(phone, run, key))).toEqual([200, 'stopping'])
    expect(asked).toBe(times)
  }
  engine.stopRun = real
  expect(told(await stop(phone, run, key))).toEqual([200, 'stopped'])
  expect(told(await stop(phone, run, key))).toEqual([200, 'stopped'])
  expect((await devicesOf(score)).acts).toHaveLength(1)
}, 60_000) // prettier-ignore

test.each(['phone', 'web'])('Stop pressed again on the %s only asks the engine again: what was written since is answered, and new work goes on', async (where) => {
  const { score, chat, phone } = await screenWorld()
  const run = await atWork(score, chat)
  const engine = score.server.port.engines.engineOfRun(run, 'writer')
  const real = engine.stopRun.bind(engine)
  const asked: string[] = []
  engine.stopRun = ({ runId }) => Promise.resolve(void asked.push(runId))
  const [key, reply] = [randomUUID(), rowsOf(score, 'SELECT message_id FROM message_runs WHERE run_id = ?', run)[0]!['message_id']] // prettier-ignore
  const press = async () => {
    if (where === 'phone') return void expect((await stop(phone, run, key)).status).toBe(200)
    await score.api('POST', `/api/rooms/${chat.roomId}/messages/${String(reply)}/stop`, {})
  }
  const waits = () =>
    rowsOf(score, "SELECT state FROM message_runs WHERE agent_id = 'writer' AND run_id IS NOT ?", run).map(({ state }) => state) // prettier-ignore
  // What was written before the first Stop doesn't begin by itself, as ever.
  await score.api('POST', `/api/rooms/${chat.roomId}/messages`, { text: 'Before', jobId: chat.id })
  await press()
  expect(waits()).toEqual(['failed'])
  const next = atWork(score, chat)
  await until(() => waits().length === 2)
  await press()
  await press()
  expect(waits()).toEqual(['failed', 'pending'])
  expect(asked).toEqual([run, run, run])
  engine.stopRun = real
  await press()
  const begun = await next
  expect([statusOf(score, run), begun === run]).toEqual(['cancelled', false])
  // Sent once more when the next work has begun: it isn't its Stop.
  if (where === 'phone') expect(told(await stop(phone, run, key))).toEqual([200, 'stopped'])
  else await expect(press()).rejects.toThrow()
  expect(statusOf(score, begun)).toBe('waiting_for_approval')
}, 60_000) // prettier-ignore

test('a task that goes on after its Stop: the same press leaves what was written to it since', async () => {
  const { score, phone } = await screenWorld()
  const { id } = await phone.good('POST', '/tasks', { key: randomUUID(), title: 'Compare three offers', agentId: 'writer', start: 'now', text: `Go on. [fake:browser ${AT_WORK}]` }) // prettier-ignore
  const run = await until(() => rowsOf(score, "SELECT id FROM runs WHERE profile = 'writer'")[0]?.['id'] as string | undefined) // prettier-ignore
  await untilAtWork(score, run)
  const engine = score.server.port.engines.engineOfRun(run, 'writer')
  engine.stopRun = () => Promise.resolve()
  const key = randomUUID()
  expect(told(await stop(phone, run, key))).toEqual([200, 'stopping'])
  const [job] = rowsOf(score, 'SELECT j.id, j.room_id FROM jobs j JOIN score_tasks t ON t.job_id = j.id WHERE t.id = ?', id) // prettier-ignore
  await score.api('POST', `/api/rooms/${String(job!['room_id'])}/messages`, { text: 'And then this', jobId: job!['id'] }) // prettier-ignore
  const states = () =>
    rowsOf(score, "SELECT state FROM message_runs WHERE agent_id = 'writer'").map(
      ({ state }) => state,
    )
  expect(states()).toEqual(['active', 'pending'])
  expect(told(await stop(phone, run, key))).toEqual([200, 'stopping'])
  expect(states()).toEqual(['active', 'pending'])
}, 60_000)

test('Stop ends this work or none, and never touches another agent or waiting work', async () => {
  const { score, chat, phone } = await screenWorld()
  await screened(score, 'painter')
  await addAgent(score)
  const other = await newChat(score, 'painter')
  const theirs = await atWork(score, other)
  const waiting = await newChat(score, 'writer')
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom('begin', 'finish', 'stop', 'old', 'again', 'other'), { minLength: 2, maxLength: 7 }), // prettier-ignore
      async (acts) => {
        const runs: string[] = []
        const pressed: { key: string; run: string }[] = []
        const open = () => runs.find((run) => !['cancelled', 'completed', 'failed'].includes(statusOf(score, run))) // prettier-ignore
        const all = () => new Map(runs.map((run) => [run, statusOf(score, run)]))
        for (const act of ['begin', ...acts]) {
          const now = open()
          const before = all()
          const may = new Set<string>()
          if (act === 'begin' && !now) runs.push(await browse(score, chat, AT_WORK))
          else if (act === 'finish' && now) {
            const card = await until(() =>
              cards(score, now).find((one) => one['status'] === 'pending'),
            )
            await decide(score, card, 'deny')
            await until(() => !open())
            continue
          } else if (act === 'stop' && now) {
            const press = { key: randomUUID(), run: now }
            pressed.push(press)
            may.add(now)
            expect(told(await stop(phone, press.run, press.key))).toEqual([200, 'stopped'])
          } else if (act === 'old') {
            const old = runs.find((run) => run !== now)
            if (old) expect(told(await stop(phone, old))).toEqual([409, 'over'])
          } else if (act === 'again') {
            const press = pressed.at(-1)
            if (press) expect(told(await stop(phone, press.run, press.key))).toEqual([200, 'stopped']) // prettier-ignore
          } else if (act === 'other')
            // The work of another agent, under this one's name.
            expect(told(await stop(phone, theirs))).toEqual([409, 'over'])
          for (const [run, status] of before)
            if (may.has(run)) expect(statusOf(score, run)).toBe('cancelled')
            else if (status === 'cancelled') expect(statusOf(score, run)).toBe('cancelled')
            else expect(statusOf(score, run), act).not.toBe('cancelled')
          expect(statusOf(score, theirs)).toBe('waiting_for_approval')
        }
        const last = open()
        if (last) await stop(phone, last)
      },
    ),
    { numRuns: 10 },
  )
  // Something that waits in another chat of the same agent begins as soon as this one is stopped.
  const run = await atWork(score, chat)
  const after = say(score, waiting, 'And then this')
  expect(told(await stop(phone, run))).toEqual([200, 'stopped'])
  await until(() => rowsOf(score, "SELECT 1 FROM messages WHERE room_id = ? AND author_kind = 'you'", waiting.roomId).length) // prettier-ignore
  const begun = await after
  await until(() => statusOf(score, begun) === 'completed')

  // Removed while it is pressed: nothing is ended.
  const left = await atWork(score, chat)
  const gone = await linkPhone(score)
  await score.api('DELETE', `/api/settings/devices/phones/${gone.id}`)
  await expect(stop(gone, left)).rejects.toThrow()
  expect(statusOf(score, left)).toBe('waiting_for_approval')
}, 120_000)
