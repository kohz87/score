import { AppChatsSchema, FIRST_PHONE_SETTINGS } from '@score/contract'
import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { storeMessage, updateMessage } from '../../src/domain/rooms.ts'
import { isQuiet } from '../../src/phone/api/quiet.ts'
import { addAgent, rowsOf, say, stop, start, until, type Joined } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'
import { atEnd, endStreams, listen, notices, type Frame } from './stream-helpers.ts'

afterEach(endStreams)

async function linked(joined?: Joined) {
  const { score } = await withDoor(joined)
  const phone = await linkPhone(score)
  atEnd(() => phone.leave())
  return { score, phone }
}
// The made-up team of fake mode goes about its own work meanwhile, and on a busy computer in the middle of a test. Its tasks are
// notices too, so each test hears only of what it is about, or looks for its own.
const NO_TASKS = { ...FIRST_PHONE_SETTINGS, waits: false, done: false }
const chatOf = async (phone: MadeUpPhone, id: string) =>
  AppChatsSchema.parse(await phone.good('GET', '/chats')).items.find(({ agentId }) => agentId === id)! // prettier-ignore

test('the text of a reply comes as it is written, and what changed is named', async () => {
  const { score, phone } = await linked()
  await addAgent(score)
  await phone.good('PUT', '/device/settings', NO_TASKS)
  const chat = await chatOf(phone, 'helper')
  const { frames } = await listen(phone)
  await phone.good('POST', `/chats/${chat.id}/messages`, { key: randomUUID(), text: 'Hello' })
  await until(() => frames.some(({ event, data }) => event === 'text' && data.chatId === chat.id))
  expect(frames).toContainEqual(expect.objectContaining({ event: 'changed', data: { what: 'chat', id: chat.id } })) // prettier-ignore
  // Nothing of Score's own stream: its events have other names.
  expect(new Set(frames.map(({ event }) => event))).toEqual(new Set(['hello', 'changed', 'text']))
})

test('the block by which an agent hands work on never reaches the phone: not in pieces, the chat, its row or a notice', async () => {
  const { score, phone } = await linked()
  await addAgent(score)
  await phone.good('PUT', '/device/settings', { ...NO_TASKS, messages: true, hideDetails: false })
  const chat = await chatOf(phone, 'helper')
  const { frames } = await listen(phone)
  const write = (append: string | null) =>
    score.server.ingest.submit({
      ...{ source: 'test', identity: randomUUID() },
      apply: ({ sqlite, now }) => updateMessage(sqlite, chat.id, 'm1', append, now),
    })
  await score.server.ingest.submit({
    ...{ source: 'test', identity: randomUUID() },
    apply: ({ sqlite, now }) =>
      storeMessage(sqlite, { id: 'm1', roomId: chat.id, author: { kind: 'agent', agentId: 'helper' }, to: [], refs: [], streaming: true, createdAt: now, parts: [] }, now), // prettier-ignore
  })
  const reply =
    'All done.\n\n```score-action\n{"action":"review","to":"other","note":"Have a look."}\n```'
  const messages = async () => JSON.stringify(await phone.good('GET', `/chats/${chat.id}/messages`))
  for (let at = 0; at < reply.length; at += 7) {
    await write(reply.slice(at, at + 7))
    if (at === 28) expect(await messages()).not.toContain('score-')
  }
  await write(null)
  await until(() => notices(frames).some(({ about }) => about.id === chat.id))
  const pieces = frames.filter(({ event }) => event === 'text').map(({ data }) => data.append)
  expect(pieces.join('').trim()).toBe('All done.')
  expect(await messages()).toContain('All done.')
  expect((await chatOf(phone, 'helper')).last?.text).toBe('All done.')
  expect(JSON.stringify([frames, await messages()])).not.toMatch(/score-action|Have a look/)
})

test('cut off anywhere, the phone goes on where it was: nothing is missing, nothing comes twice', async () => {
  const { score, phone } = await linked()
  await addAgent(score)
  await phone.good('PUT', '/device/settings', { ...NO_TASKS, messages: true, hideDetails: false })
  const chat = await chatOf(phone, 'helper')
  const whole = await listen(phone)
  const from = whole.seq
  const again = `&epoch=${encodeURIComponent(whole.epoch)}`
  for (const text of ['One', 'Two', 'Three'])
    await phone.good('POST', `/chats/${chat.id}/messages`, { key: randomUUID(), text })
  await until(() => rowsOf(score, "SELECT 1 FROM message_runs WHERE state != 'completed' AND room_id = ?", chat.id).length === 0) // prettier-ignore
  await until(() => notices(whole.frames).filter(({ about }) => about.id === chat.id).length >= 1)
  whole.end()
  const last = whole.at.last!
  const seen = (frames: Frame[]) =>
    frames.filter(({ event }) => event !== 'hello').map(({ event, data }) => JSON.stringify([event, { ...data, quiet: 0 }])) // prettier-ignore
  const all = seen(whole.frames)
  const ids = whole.frames.flatMap(({ id }) => (id === null ? [] : [id]))
  expect(ids).toEqual([...ids].sort((a, b) => a - b))
  expect(new Set(ids).size).toBe(ids.length)
  for (const cut of [
    from,
    ids[Math.floor(ids.length / 3)]!,
    ids[Math.floor(ids.length / 2)]!,
    ids.at(-2)!,
  ]) {
    // prettier-ignore
    const rest = await listen(phone, `?since=${cut}${again}`)
    await until(() => (rest.at.last ?? 0) >= last)
    rest.end()
    const before = whole.frames.findIndex(({ id }) => id === cut)
    const missing = seen(whole.frames.slice(before + 1))
    expect(seen(rest.frames.filter(({ id }) => id === null || id <= last)).slice(0, missing.length)).toEqual(missing) // prettier-ignore
    expect(all.length).toBeGreaterThan(missing.length - 1)
  }
  // Another history, or a number that never was: begin anew from here.
  for (const query of ['?since=1&epoch=other', `?since=999999999${again}`]) {
    const { frames } = await listen(phone, query)
    await until(() => frames.length > 1)
    expect(frames[1]).toMatchObject({ event: 'reset', data: { seq: frames[0]!.data.seq } })
  }
}, 60_000)

test('an approval is a notification, with its details only when the person wants them, and not once it is answered', async () => {
  const { score, phone } = await linked()
  const { chat } = await addWorker(score)
  const pocket = await listen(phone, '?notices=1')
  await say(score, chat, 'Tidy up [fake:dangerous]')
  const approvals = (frames: Frame[]) =>
    notices(frames).filter(({ about }) => about.what === 'approval')
  const notice = await until(() => approvals(pocket.frames)[0])
  expect(notice).toMatchObject({ title: expect.stringMatching(/needs your approval$/), text: null, quiet: false }) // prettier-ignore
  expect(JSON.stringify(pocket.frames)).not.toContain('rm -rf')
  // For a phone in the pocket there is nothing but notices.
  expect(new Set(pocket.frames.map(({ event }) => event))).toEqual(new Set(['hello', 'notice']))
  await phone.good('PUT', '/device/settings', { ...FIRST_PHONE_SETTINGS, hideDetails: false })
  const query = `?notices=1&since=${pocket.seq}&epoch=${encodeURIComponent(pocket.epoch)}`
  const open = await listen(phone, query)
  await until(() => approvals(open.frames).length > 0)
  expect(approvals(open.frames)[0]).toMatchObject({ id: notice.id, text: expect.stringMatching(/^Run a command/) }) // prettier-ignore
  await phone.good('POST', `/waiting/approvals/${notice.about.id}`, { choice: 'refuse' })
  const later = await listen(phone, query)
  await new Promise((next) => setTimeout(next, 200))
  expect(approvals(later.frames)).toEqual([])
})

test('with details hidden a notice names neither the words nor the chat', async () => {
  const { score, phone } = await linked()
  await addAgent(score)
  const chat = await chatOf(phone, 'helper')
  await phone.good('PUT', '/device/settings', { ...FIRST_PHONE_SETTINGS, messages: true })
  const pocket = await listen(phone, '?notices=1')
  await phone.good('POST', `/chats/${chat.id}/messages`, { key: randomUUID(), text: 'Hello' })
  const reply = await until(() => notices(pocket.frames).find(({ about }) => about.id === chat.id))
  expect(reply).toMatchObject({ kind: 'message', title: 'The helper wrote something', text: null })
})

test('removing the phone ends its stream at once, and shutting Score isn’t held up by one', async () => {
  const { score, phone } = await linked()
  const one = await listen(phone)
  await score.api('DELETE', `/api/settings/devices/phones/${phone.id}`)
  await until(() => one.at.over)
  const again = await linkPhone(score)
  const two = await listen(again)
  const from = performance.now()
  await stop(score)
  expect(performance.now() - from).toBeLessThan(5000)
  await until(() => two.at.over)
  void start
})

const Time = fc.tuple(fc.nat(23), fc.nat(59)).map(([h, m]) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`) // prettier-ignore
test('quiet hours: from the first minute until the last, over midnight too, in the phone’s own time', () => {
  fc.assert(
    fc.property(Time, Time, fc.integer({ min: 0, max: 1439 }), (from, to, minute) => {
      const settings = { quiet: { on: true, from, to, timezone: 'UTC' } }
      const at = Date.UTC(2026, 11, 25, 0, minute)
      const of = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
      const length = (of(to) - of(from) + 1440) % 1440
      const since = (minute - of(from) + 1440) % 1440
      expect(isQuiet(settings, at)).toBe(since < length)
      expect(isQuiet({ quiet: { ...settings.quiet, on: false } }, at)).toBe(false)
      // Singapore is eight hours ahead all year.
      expect(isQuiet({ quiet: { ...settings.quiet, timezone: 'Asia/Singapore' } }, at - 8 * 3_600_000)).toBe(since < length) // prettier-ignore
      expect(isQuiet({ quiet: { ...settings.quiet, timezone: 'Mars/Base' } }, at)).toBe(false)
    }),
  )
})
