import { AppStandingSchema, FIRST_PHONE_SETTINGS, type StreamEvent } from '@score/contract'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { phoneOf } from '../../src/phone/store.ts'
import { noticeOf } from '../../src/phone/api/notices.ts'
import { otherNotices, standingOf } from '../../src/phone/api/standing.ts'
import { answeredOnPhone, callsOnPhone, showsAll } from '../../src/telegram/approval-text.ts'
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

const WHAT = ['pause', 'code', 'step', 'node', 'stopped'] as const
const T = '2026-12-25T10:00:00.000Z'
const LATER = '2026-12-25T11:00:00.000Z'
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
  put('orchestrations', {
    ...{ id: run, title: 'Run', goal: 'g', lead_agent_id: 'lead', lead_incarnation: 'i' },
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
  if (what === 'node') for (const id of ['a', 'b']) put('wf_gates', { ...gate, id, node_id: id })
  return event('orchestration.upserted', run)
}

test('a pause, code and a workflow ring too, each wait by one name, and what rings is what stands', async () => {
  const { score, phone } = await linked()
  const { sqlite } = score.server.db
  sqlite.exec('PRAGMA foreign_keys = OFF')
  const deps = { clock: () => Date.parse(T), disabled: () => [], answeredOnPhone, callsOnPhone, showsAll } // prettier-ignore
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
          const first = otherNotices(sqlite, event, () => settings, 0)
          expect(first).toHaveLength(what === 'node' ? 2 : 1)
          expect(otherNotices(sqlite, event, () => settings, 0)).toEqual(first)
          expect(otherNotices(sqlite, event, () => ({ ...settings, waits: false }), 0)).toEqual([])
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
