import { expect, test } from 'vitest'
import type { Fault } from '../../src/fake/telegram.ts'
import { putOutbox, type OutBody } from '../../src/telegram/outbox.ts'
import { migrate } from '../../src/db/migrate.ts'
import { migrationDir, open } from '../db-helpers.ts'
import { World } from './world.ts'

const ME = { id: 4711, name: 'Sam' }
async function linked(): Promise<World> {
  const db = open()
  migrate(db, migrationDir)
  const world = new World(db)
  world.telegram.write(ME, `/start ${world.code()}`)
  await world.service.poll(0)
  await world.confirm(ME.id)
  await world.settle()
  return world
}
const put = (world: World, origin: string, body: OutBody) =>
  world.db.tx((sqlite) => putOutbox(sqlite, { origin, body }, world.iso()))
const texts = (world: World) => world.telegram.sent.map(({ text }) => text)
const failing = (world: World, method: string, fault: Fault, times = Infinity) => {
  world.telegram.before = (asked) =>
    asked.method === method && (times -= 1) >= 0 ? fault : undefined
}

test('a message that Telegram doesn’t take is replaced by a line, and the next ones go on', async () => {
  const world = await linked()
  failing(world, 'sendMessage', { status: 400 }, 1)
  put(world, 'x1', { kind: 'text', text: 'Odd' })
  put(world, 'x2', { kind: 'text', text: 'Fine' })
  await world.settle()
  expect(texts(world).slice(1)).toEqual([
    'Something for you couldn’t be sent here. It is in Score.',
    'Fine',
  ])
})

test('a message that can’t be changed there gets a new one with the same words', async () => {
  const world = await linked()
  const n = put(world, 'card', { kind: 'text', text: 'A question' })!
  await world.settle()
  failing(world, 'editMessageText', { status: 400 })
  put(world, 'decided', { kind: 'edit', n, text: 'You allowed this.' })
  await world.settle()
  expect(texts(world).slice(1)).toEqual(['A question', 'You allowed this.'])
})

test('after three refusals Score stops, says so, keeps what waits, and goes on when it is asked to', async () => {
  for (const [status, trouble] of [
    [403, 'blocked'],
    [401, 'refused'],
    [418, 'refused'],
  ] as const) {
    const world = await linked()
    failing(world, 'sendMessage', { status })
    put(world, 'x1', { kind: 'text', text: 'Kept' })
    let tries = 0
    for (; tries < 50 && world.bot!.trouble === null; tries += 1) {
      await world.service.tend()
      world.now += 5000
    }
    expect(world.bot!.trouble).toBe(trouble)
    const asked = world.telegram.asked.length
    world.now += 3_600_000
    await world.service.tend()
    expect(world.telegram.asked.length).toBe(asked)
    world.telegram.before = () => undefined
    await world.settle()
    expect(texts(world)).toContain('Kept')
  }
})

test('a webhook that somebody sets later is said on the card', async () => {
  const world = await linked()
  world.telegram.webhook = 'https://elsewhere.example'
  for (let i = 0; i < 5; i += 1) await world.service.poll(0)
  expect(world.bot!.trouble).toBe('webhook')
  expect(await world.service.poll(0)).toBeNull()
})

test('who writes again doesn’t block the bot any more', async () => {
  const world = await linked()
  world.db.sqlite.prepare("UPDATE telegram_bot SET trouble = 'blocked'").run()
  world.telegram.write(ME, 'Here again')
  await world.service.poll(0)
  expect(world.bot!.trouble).toBeNull()
})

test('a message with a key in it goes without the key', async () => {
  const world = await linked()
  const command = `curl -H "Authorization: Bearer ${'k'.repeat(20)}1234567890abcdef" x`
  world.approvalsOn(true)
  world.ask(command)
  await world.settle()
  const last = world.telegram.sent.at(-1)!
  expect(last.text).toContain('waits for your approval')
  expect(last.text).not.toContain('curl')
  expect(last.buttons).toEqual([])
})

test('how a question was decided goes before the answer that came in the same moment', async () => {
  const world = await linked()
  world.approvalsOn(true)
  const id = world.ask()
  await world.settle()
  const card = world.telegram.sent.find(({ pre }) => pre === `rm -rf ${id}`)!
  world.telegram.write(ME, 'And then?')
  await world.service.poll(0)
  world.now += 5000
  world.telegram.press(ME, card.id, card.buttons[0]!.data)
  await world.service.poll(0)
  const calls: string[] = []
  world.telegram.before = ({ method, params }) => {
    if (/^(?:edit|send)Message/.test(method)) calls.push(String(params['text']))
    return undefined
  }
  await world.settle()
  expect(calls).toEqual([
    expect.stringMatching(/You allowed this\.$/),
    expect.stringMatching(/Answer to And then\?$/),
  ])
})
