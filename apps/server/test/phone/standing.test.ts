import {
  AppStandingSchema,
  AppWaitingSchema,
  FIRST_PHONE_SETTINGS,
  type StreamEvent,
} from '@score/contract'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { commandOnPhone } from '../../src/app-phone-commands.ts'
import { insertProgram, programRow } from '../../src/connector-programs/store.ts'
import { createJob } from '../../src/domain/exchanges/job-store.ts'
import type { ProgramView } from '../../src/domain/needs-elsewhere.ts'
import { phoneOf } from '../../src/phone/store.ts'
import { noticeOf } from '../../src/phone/api/notices.ts'
import { otherNotices, standingOf } from '../../src/phone/api/standing.ts'
import { waitingOf } from '../../src/phone/api/waiting.ts'
import { callsOnPhone, showsAll } from '../../src/telegram/approval-text.ts'
import { insertRow } from '../db-helpers.ts'
import { rowsOf, say, until, type Joined } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import { atEnd, endStreams, listen, notices, type Frame } from './stream-helpers.ts'

// The stream of a phone in the pocket: what still stands, and what only Score's pages can answer (decision 232).

afterEach(endStreams)
async function linked() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  atEnd(() => phone.leave())
  return { score, phone }
}
const standing = (frames: Frame[]) =>
  frames.flatMap(({ event, data }) => (event === 'standing' ? [AppStandingSchema.parse(data)] : []))
const approvalsIn = (frames: Frame[]) =>
  standing(frames).at(-1)?.items.flatMap(({ about }) => (about.what === 'approval' ? [about.id] : [])) // prettier-ignore

test('answered in Score, a notification is over on the phone at once, and also for one that was away meanwhile', async () => {
  const { score, phone } = await linked()
  const { chat } = await addWorker(score)
  const pocket = await listen(phone, '?notices=1&beat=240')
  await until(() => standing(pocket.frames).length > 0)
  // The made-up team has asks of its own.
  const theirs = new Set(approvalsIn(pocket.frames))
  const mine = (frames: Frame[]) => approvalsIn(frames)?.filter((id) => !theirs.has(id))
  await say(score, chat, 'Tidy up [fake:dangerous]')
  const notice = await until(() => notices(pocket.frames).find(({ about }) => about.what === 'approval' && !theirs.has(about.id))) // prettier-ignore
  await until(() => mine(pocket.frames)?.length === 1)
  const last = standing(pocket.frames).at(-1)!
  expect(last.items).toContainEqual({ id: notice.id, about: notice.about })
  // The notice is never after the list that has it.
  const at = (wanted: (frame: Frame) => boolean) => pocket.frames.findIndex(wanted)
  expect(at(({ data }) => data.id === notice.id)).toBeLessThan(
    at(({ event, data }) => event === 'standing' && JSON.stringify(data).includes(notice.id)),
  )

  const away = `?notices=1&beat=240&since=${pocket.at.last}&epoch=${encodeURIComponent(pocket.epoch)}` // prettier-ignore
  await score.api('POST', `/api/approvals/${notice.about.id}/decision`, { choice: 'deny' })
  await until(() => mine(pocket.frames)?.length === 0)
  const back = await listen(phone, away)
  await until(() => standing(back.frames).length > 0)
  expect(mine(back.frames)).toEqual([])
  // It says up to where the phone has everything, also when nothing of it was for the phone.
  const first = back.frames.find(({ event }) => event === 'standing')!
  expect(first.id).toBeGreaterThanOrEqual(back.seq)
  // Switched off, nothing of it stands.
  await phone.good('PUT', '/device/settings', { ...FIRST_PHONE_SETTINGS, waits: false })
  const off = await listen(phone, away)
  await until(() => standing(off.frames).length > 0)
  expect(standing(off.frames)[0]!.items).toEqual([])
})

test('the sign of life may be rare, but only for a phone in the pocket and within bounds', async () => {
  const { phone } = await linked()
  for (const query of [
    '?beat=240',
    '?notices=1&beat=24',
    '?notices=1&beat=601',
    '?notices=1&beat=x',
  ])
    expect((await phone.ask('GET', `/stream${query}`)).status, query).toBe(400)
})

const WHAT = ['pause', 'code', 'step', 'node', 'stopped', 'report', 'program'] as const
/** The least that is a workflow. */
const WORKFLOW = JSON.stringify({
  name: 'Letter',
  inputs: [],
  nodes: [{ id: 'e', kind: 'end', label: 'End' }],
  edges: [],
})
const T = '2026-12-25T10:00:00.000Z'
const LATER = '2026-12-25T11:00:00.000Z'
const WORDS = { command: 'node', args: ['x.js'], env: [], network: 'none', folders: [], source: null } as const // prettier-ignore
const programOf: ProgramView = (sqlite, id) => {
  const row = programRow(sqlite, id)
  return row && ({ state: row.approved ? 'ready' : 'approve', changedAt: row.changed_at } as ReturnType<ProgramView>) // prettier-ignore
}
const deps = { clock: () => Date.parse(T), disabled: () => [], commandOnPhone, callsOnPhone, showsAll, programOf } // prettier-ignore
function put({ server }: Joined, what: (typeof WHAT)[number], n: number): StreamEvent {
  const { sqlite } = server.db
  const run = `run${n}`
  const put = (table: string, row: object) => insertRow(sqlite, table, row as never)
  const event = (type: string, id: string) => ({ seq: 1, ts: T, type, data: { id } }) as StreamEvent
  if (what === 'pause') {
    const { id: job } = sqlite.prepare('SELECT id FROM jobs WHERE deleted_at IS NULL LIMIT 1').get() as { id: string } // prettier-ignore
    put('exchanges', {
      ...{ id: `x${n}`, job_id: job, kind: 'ask', from_agent_id: 'lead', to_agent_id: 'builder' },
      ...{ state: 'waiting_on_you', budget: 8, opened_by_turn_id: 't', created_at: T, updated_at: T }, // prettier-ignore
    })
    return event('exchange.upserted', `x${n}`)
  }
  if (what === 'code') {
    put('code_asks', {
      ...{ id: `c${n}`, folder: 'a'.repeat(64), ref: 'agent:builder', kind: 'push', card: '{}' },
      ...{ digest: 'b'.repeat(64), state: 'open', created_at: T, expires_at: LATER },
    })
    return event('code.ask.updated', `c${n}`)
  }
  if (what === 'report') {
    const triggerId = `trg_${String(n).padStart(24, '0')}`
    put('triggers', {
      ...{ id: triggerId, name: 'Ask', app: 'Portal', secret_sealed: 'x', mapping: '{}' },
      ...{ template: 'Answer', created_at: T, updated_at: T },
      report_back: '{"mode":"lead_decides","tool":"add_comment","args":"{}"}',
    })
    const { id: roomId } = sqlite.prepare("SELECT id FROM rooms WHERE kind = 'room' LIMIT 1").get() as { id: string } // prettier-ignore
    const { job } = createJob(sqlite, roomId, 'A question', T, {}, { allowBusy: true })
    const source = { app: 'Portal', ref: 'q', title: null, link: null, triggerId, missing: [] }
    sqlite.prepare('UPDATE jobs SET source = ? WHERE id = ?').run(JSON.stringify(source), job.id)
    const reportBack = { state: 'needs_ok', tool: 'add_comment', at: null }
    return { ...event('job.upserted', job.id), data: { id: job.id, roomId, reportBack } } as unknown as StreamEvent // prettier-ignore
  }
  if (what === 'program') {
    insertProgram(
      sqlite,
      { id: `p${n}`, label: `Program ${n}`, base: `p${n}` },
      { ...WORDS, args: ['x.js'], env: [], folders: [] },
      null,
      T,
    )
    return event('connector.updated', `p${n}`)
  }
  put('orchestrations', {
    ...{ id: run, planner: what === 'node' ? 'workflow' : 'lead', title: 'Run', goal: 'g' },
    ...(what === 'node' ? {} : { lead_agent_id: 'lead', lead_incarnation: 'i' }),
    ...{ allowed_agents: '[]', room_id: `room${n}`, brief_id: `brief${n}`, gate_policy: 'none' },
    ...{
      max_steps: 3,
      max_lead_turns: 3,
      max_concurrent_steps: 1,
      lead_turn_estimate_usd: 0,
      acknowledgement: '{}',
      preflight: '{}',
      reserve_bytes: 0,
    },
    ...{ step_estimate_usd: 0, created_at: T, updated_at: T },
    ...(what === 'stopped' ? { status: 'paused', pause_reason: 'budget' } : { status: 'running' }),
  })
  const gate = { orchestration_id: run, payload: '{}', payload_hash: 'h', status: 'open', created_at: T } // prettier-ignore
  if (what === 'step') put('orc_gates', { ...gate, id: 'g', step_id: 's', requested_by: 'lead' })
  if (what === 'node') {
    put('wf_runs', {
      ...{ orchestration_id: run, workflow_id: 'w', version: 1, workflow_name: 'Letter' },
      ...{ definition: WORKFLOW, definition_hash: 'h', inputs: '{}', gate_policy: 'gates-only' },
      ...{ unknown_spend: 'pause', created_at: T },
    })
    for (const id of ['a', 'b']) put('wf_gates', { ...gate, id, node_id: id })
  }
  return event(what === 'node' ? 'workflow.run.upserted' : 'orchestration.upserted', run)
}

test('a pause, code and a workflow ring too, each wait by one name, and what rings is what stands', async () => {
  const { score, phone } = await linked()
  const { sqlite } = score.server.db
  sqlite.exec('PRAGMA foreign_keys = OFF')
  let n = 0
  fc.assert(
    fc.property(fc.array(fc.constantFrom(...WHAT), { minLength: 1, maxLength: 8 }), fc.boolean(), (all, hideDetails) => {
      sqlite.exec('SAVEPOINT one')
      try {
        const settings = { ...FIRST_PHONE_SETTINGS, hideDetails }
        const me = { ...phoneOf(sqlite, phone.id)!, settings }
        const before = standingOf(sqlite, deps, me).items.length
        const rung = all.flatMap((what) => {
          const event = put(score, what, n++)
          const every = otherNotices(sqlite, deps, event, () => settings, 0)
          // A connector's event tells of all connectors that wait, each by its name; a phone shows a name once.
          const first = what === 'program' ? every.filter(({ id }) => id.startsWith(`program:${(event.data as { id: string }).id}:`)) : every
          expect(first).toHaveLength(what === 'node' ? 2 : 1)
          expect(otherNotices(sqlite, deps, event, () => settings, 0)).toEqual(every)
          expect(otherNotices(sqlite, deps, event, () => ({ ...settings, waits: false }), 0)).toEqual([])
          for (const one of first) expect(one.text === null).toBe(hideDetails)
          return first
        })
        const { items } = standingOf(sqlite, deps, me)
        expect(items).toHaveLength(before + rung.length)
        for (const { id, about } of rung) expect(items).toContainEqual({ id, about })
        expect(new Set(rung.map(({ id }) => id)).size).toBe(rung.length)
      } finally {
        sqlite.exec('ROLLBACK TO one; RELEASE one')
      }
    }), // prettier-ignore
    { numRuns: 60 },
  )
  expect(rowsOf(score, 'SELECT 1 FROM code_asks')).toEqual([])
})

/** Two connectors that share a sign-in which ended, and one with its own that needs another client. */
function signIns({ server }: Joined) {
  const { sqlite } = server.db
  const put = (table: string, row: object) => insertRow(sqlite, table, row as never)
  const known = { issuer: 'https://i.example', token_endpoint: 'https://i.example/t', client_id: 'c' } // prettier-ignore
  put('connector_sign_ins', { ...known, id: 'google:', kind: 'google', state: 'again', again_at: T, updated_at: T }) // prettier-ignore
  put('connector_sign_ins', { ...known, id: 'desk', kind: 'service', state: 'signed_in', trouble: 'client', updated_at: LATER }) // prettier-ignore
  for (const [id, group] of [
    ['mail', 'google:'],
    ['diary', 'google:'],
    ['desk', 'desk'],
  ] as const) {
    put('mcp_servers', { id, label: `The ${id}`, url: `https://${id}.example/`, origin: `https://${id}.example`, auth: 'none', created_at: T, updated_at: T }) // prettier-ignore
    put('connector_sign_in_servers', {
      server_id: id,
      sign_in_id: group,
      rights: '["gmail.read"]',
      granted: 1,
    })
  }
}

test('a sign-in that ended and the stop after a crash are in the bell and ring, each once, with where to go', async () => {
  const { score, phone } = await linked()
  const { sqlite } = score.server.db
  const waiting = async () => AppWaitingSchema.parse(await phone.good('GET', '/waiting')).items.filter(({ kind }) => kind === 'other') // prettier-ignore
  const before = (await waiting()).length
  signIns(score)
  sqlite.prepare('UPDATE orc_global SET fenced = 1, since = ?').run(T)
  const more = (await waiting()).filter((item) => 'where' in item)
  expect(more.map((item) => 'text' in item && item.text)).toEqual([
    'Starting work is blocked until you review the runs it stopped.',
    'Sign in again to The desk.',
    'Sign in again to The diary and The mail.',
  ])
  for (const item of more) expect('where' in item && item.where).toMatch(/ in Score, under /)
  expect(await waiting()).toHaveLength(before + 3)

  const deps = { programOf }
  const event = (type: string) => ({ seq: 1, ts: T, type, data: { id: 'mail' } }) as StreamEvent
  const told = (hideDetails: boolean) =>
    ['orchestration.fence.updated', 'connector.updated'].flatMap((type) =>
      otherNotices(sqlite, deps, event(type), () => ({ ...FIRST_PHONE_SETTINGS, hideDetails }), 0),
    )
  expect(told(false).map(({ id }) => id)).toEqual(more.map((item) => 'id' in item && item.id))
  expect(told(false).at(-1)!.title).toBe('Sign in again to The diary and The mail')
  // Hidden details name no connector.
  expect(JSON.stringify(told(true).map(({ title, text }) => ({ title, text })))).not.toMatch(/The /)
})

test('a run that can’t be read keeps its gate in the bell, and nothing else falls out with it', async () => {
  const { score, phone } = await linked()
  const { sqlite } = score.server.db
  sqlite.exec('PRAGMA foreign_keys = OFF')
  const ids = () => waitingOf(sqlite, deps, phoneOf(sqlite, phone.id)!).map(({ id }) => id)
  const mine = ['gate:run900:node:a', 'gate:run900:node:b', 'stopped:run901:budget']
  // Without an `await` up to the second look: the server goes on working, pauses a run that nothing can wake (this one has no nodes),
  // and its made-up team finishes tasks. Either would change the list in between.
  put(score, 'node', 900)
  put(score, 'stopped', 901)
  const whole = ids()
  expect(whole).toEqual(expect.arrayContaining(mine))
  sqlite.prepare("UPDATE wf_runs SET definition = '{}' WHERE orchestration_id = 'run900'").run()
  expect(new Set(ids())).toEqual(new Set(whole))
  // The server's next look pauses that run: it then waits once, for the person to try again or stop it, and the phone gets that.
  await vi.waitFor(
    async () => {
      const { items } = AppWaitingSchema.parse(await phone.good('GET', '/waiting'))
      const own = items.map(({ id }) => id).filter((id) => /:run90[01]:/.test(id))
      expect(own.sort()).toEqual(['stopped:run900:unreadable', 'stopped:run901:budget'])
    },
    { timeout: 20_000, interval: 200 },
  )
})

test('more than a hundred of a kind are all there', async () => {
  const { score, phone } = await linked()
  score.server.db.sqlite.exec('PRAGMA foreign_keys = OFF')
  for (let n = 0; n < 130; n++) put(score, 'code', n)
  const { items } = AppWaitingSchema.parse(await phone.good('GET', '/waiting'))
  expect(items.filter(({ id }) => id.startsWith('code:'))).toHaveLength(130)
})

test('a question offers its answers only when they are few and short, one is chosen, and no details are hidden', async () => {
  const { score } = await linked()
  const { sqlite } = score.server.db
  sqlite.exec('PRAGMA foreign_keys = OFF')
  const row = {
    ...{ id: 'q1', profile: 'lead', run_id: 'r', prompt_id: 'p', question: 'Which one?' },
    ...{ status: 'pending', delivery: 'none', created_at: T, updated_at: T },
  }
  insertRow(sqlite, 'agent_questions', row as never)
  const option = fc.oneof(fc.constantFrom('Yes', 'No', 'x'.repeat(40), 'x'.repeat(41), 'Y\u202Ees', 'two\nlines', 'a  b'), fc.string({ minLength: 1, maxLength: 50 })) // prettier-ignore
  fc.assert(
    fc.property(fc.array(option, { maxLength: 5 }), fc.boolean(), fc.boolean(), (options, multiSelect, hideDetails) => {
      const data = { id: 'q1', agentId: 'lead', question: 'Which one?', options, multiSelect }
      const event = { seq: 1, ts: T, type: 'question.requested', data } as unknown as StreamEvent
      const notice = noticeOf(sqlite, event, () => ({ ...FIRST_PHONE_SETTINGS, hideDetails }), 0)!
      const fits = options.every((one) => one.length <= 40 && !/\s{2}|[\p{C}\p{Zl}\p{Zp}]/u.test(one))
      const isOffered = fits && !multiSelect && !hideDetails && options.length > 0 && options.length <= 3
      expect(notice.answers).toEqual(isOffered ? options : undefined)
      if (hideDetails) expect(notice.text).toBeNull()
    }), // prettier-ignore
  )
})

test('what was cut says so and offers no answers: the end of it may be what matters', async () => {
  const { score } = await linked()
  const { sqlite } = score.server.db
  sqlite.exec('PRAGMA foreign_keys = OFF')
  const row = { id: 'q1', profile: 'lead', run_id: 'r', prompt_id: 'p', question: '-' }
  insertRow(sqlite, 'agent_questions', { ...row, status: 'pending', delivery: 'none', created_at: T, updated_at: T } as never) // prettier-ignore
  const ask = (question: string, hideDetails = false) => {
    const data = { id: 'q1', agentId: 'lead', question, options: ['Yes', 'No'], multiSelect: false }
    const event = { seq: 1, ts: T, type: 'question.requested', data } as unknown as StreamEvent
    return noticeOf(sqlite, event, () => ({ ...FIRST_PHONE_SETTINGS, hideDetails }), 0)!
  }
  const cut = ask(`Shall I tidy the folder of the old customer? ${'It has many files. '.repeat(8)}This also deletes the contract for good.`) // prettier-ignore
  expect(cut.text).not.toContain('contract')
  expect(cut).toMatchObject({ cut: true })
  expect(cut).not.toHaveProperty('answers')
  fc.assert(
    fc.property(fc.string({ minLength: 1, maxLength: 400, unit: 'grapheme' }), (question) => {
      const notice = ask(question)
      const isWhole = notice.text === question.replace(/\s+/g, ' ').trim()
      expect('cut' in notice).toBe(!isWhole)
      expect('answers' in notice).toBe(isWhole)
      expect(ask(question, true)).not.toHaveProperty('cut')
    }),
  )
})

test('the title of a message never names the room; its name goes with the words, and of a direct chat not at all', async () => {
  const { score } = await linked()
  const { sqlite } = score.server.db
  const rooms = sqlite.prepare("SELECT id, kind, name FROM rooms WHERE kind IN ('room', 'direct')").all() as { id: string; kind: string; name: string }[] // prettier-ignore
  expect(new Set(rooms.map(({ kind }) => kind)).size).toBe(2)
  for (const { id: roomId, kind, name } of rooms) {
    const id = `m-${roomId}`
    const parts = JSON.stringify([{ kind: 'text', text: 'All done' }])
    insertRow(sqlite, 'messages', { id, room_id: roomId, author_kind: 'agent', author_agent_id: 'lead', to: '[]', refs: '[]', streaming: 0, created_at: T, updated_at: T, parts } as never) // prettier-ignore
    const event = { seq: 1, ts: T, type: 'message.completed', data: { messageId: id, roomId } } as unknown as StreamEvent // prettier-ignore
    const told = (hideDetails: boolean) => noticeOf(sqlite, event, () => ({ ...FIRST_PHONE_SETTINGS, messages: true, hideDetails }), 0)! // prettier-ignore
    expect(told(false).title).toMatch(/ wrote something$/)
    if (kind === 'room') expect(told(false).title).not.toContain(name)
    expect(told(false).text).toBe(kind === 'room' ? `${name}: All done` : 'All done')
    expect(told(true)).toMatchObject({ title: told(false).title, text: null })
  }
})
