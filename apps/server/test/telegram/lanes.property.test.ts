import fc from 'fast-check'
import { expect, test } from 'vitest'
import { migrate } from '../../src/db/migrate.ts'
import { putOutbox } from '../../src/telegram/outbox.ts'
import { migrationDir, open } from '../db-helpers.ts'
import { ROOM, World } from './world.ts'

// U5-2l and U5-2m: what waits stands in nobody's way. A press, /stop and /status are dealt with at once, whatever waits for a
// yes, for its next try or for a file; and nothing goes away without a line.

const ME = { id: 4711, name: 'Sam' }
const HOUR = 3_600_000
async function linked(): Promise<World> {
  const db = open()
  migrate(db, migrationDir)
  const world = new World(db)
  await world.link(ME)
  return world
}
const texts = (world: World) => world.telegram.sent.map(({ text }) => text)
const file = (name: string) => ({ name, type: 'text/plain', data: Buffer.from(name).toString('base64') }) // prettier-ignore

/** What may stand in the way. */
const waiting = fc.oneof(
  fc.record({ is: fc.constant('old' as const), many: fc.integer({ min: 1, max: 130 }) }),
  fc.record({ is: fc.constant('oldAlbum' as const), many: fc.integer({ min: 2, max: 10 }) }),
  fc.record({ is: fc.constant('hangs' as const), many: fc.integer({ min: 1, max: 5 }) }),
  fc.record({ is: fc.constant('busy' as const), many: fc.integer({ min: 1, max: 5 }) }),
)
test('whatever waits, a press, /stop, /status and a new message are dealt with', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(waiting, { minLength: 1, maxLength: 4 }),
      fc.shuffledSubarray(['press', 'stop', 'status', 'new'] as const, { minLength: 1 }),
      async (first, then) => {
        const world = await linked()
        const { telegram } = world
        world.approvalsOn(true)
        const id = world.ask()
        await world.settle()
        const card = telegram.sent.find(({ pre }) => pre === `rm -rf ${id}`)!
        const past = { date: Math.floor((world.now - 2 * HOUR) / 1000) }
        const kinds = new Map<string, 'hangs' | 'busy'>()
        telegram.before = ({ method, params, path }) => {
          const name = String(params['file_id'] ?? path.split('/').at(-1))
          const kind = kinds.get(name)
          if (method === 'getFile' && kind === 'busy')
            return { status: 429, body: { ok: false, parameters: { retry_after: 600 } } }
          return method === 'file' && kind === 'hangs' ? 'hangs' : undefined
        }
        first.forEach(({ is, many }, at) => {
          for (let n = 0; n < many; n += 1) {
            if (is === 'old') telegram.write(ME, `Old ${at}.${n}`, { more: past })
            else if (is === 'oldAlbum')
              telegram.write(ME, n === 0 ? `Album ${at}` : null, {
                file: file(`${n}.txt`),
                more: { ...past, media_group_id: `a${at}` },
              })
            else {
              const message = telegram.write(ME, `Slow ${at}.${n}`, { file: file('slow.txt') })
              kinds.set(`file_${message}`, is)
            }
          }
        })
        // They came first, and are looked at first.
        await world.go(4)
        for (const one of then) {
          if (one === 'press') telegram.press(ME, card.id, card.buttons[1]!.data)
          else if (one === 'new') telegram.write(ME, 'Something new')
          else telegram.write(ME, `/${one}`)
        }
        // All of them came with this look.
        await world.service.poll(0)
        for (let i = 0; i < 2; i += 1) await world.service.tend()
        if (then.includes('press')) expect(world.decisions.get(id)).toEqual(['deny'])
        const left = world.db.sqlite.prepare("SELECT 1 FROM telegram_inbox WHERE kind != 'message'")
        expect(left.all()).toEqual([])
        await world.go(12)
        const said = texts(world)
        // Their answers go before the hundred questions about old messages.
        if (then.includes('stop')) expect(said.some((text) => text.startsWith('Nothing runs in #one.'))).toBe(true) // prettier-ignore
        if (then.includes('status')) expect(said.some((text) => text.startsWith('Your messages go to'))).toBe(true) // prettier-ignore
        // The new one stands behind all of them, and has its turn within some looks.
        await world.go(20)
        const stoppedAfter = then.includes('stop') && then.indexOf('stop') > then.indexOf('new')
        if (then.includes('new') && !stoppedAfter)
          expect(world.posted.map(({ text }) => text)).toContain('Something new')
        expect(world.errors).toEqual([])
        await world.service.stop()
      },
    ),
    { numRuns: 60 },
  )
}, 120_000)

test('after a day without a yes one line says so, and an album counts once', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 3 }), async (single, albums) => {
      const world = await linked()
      const past = { date: Math.floor((world.now - 2 * HOUR) / 1000) }
      for (let n = 0; n < single; n += 1) world.telegram.write(ME, `Old ${n}`, { more: past })
      for (let a = 0; a < albums; a += 1)
        for (let n = 0; n < 4; n += 1)
          world.telegram.write(ME, n === 0 ? `Album ${a}` : null, {
            file: file(`${n}.txt`),
            more: { ...past, media_group_id: `a${a}` },
          })
      await world.settle()
      await world.go(3, 2000)
      const asks = texts(world).filter((text) => text.endsWith('Still do this?'))
      expect(asks).toHaveLength(single + albums)
      expect(asks.filter((text) => text.includes('(4 files)'))).toHaveLength(albums)
      world.now += 25 * HOUR
      await world.go(3, 2000)
      const lines = texts(world).filter((text) => text.startsWith('You didn’t say yes to'))
      const many = single + albums
      expect(lines).toHaveLength(many === 0 ? 0 : 1)
      if (many === 1) expect(lines[0]).toContain('an old message of yours')
      if (many > 1) expect(lines[0]).toContain(`${many} old messages of yours`)
      expect(world.db.sqlite.prepare('SELECT 1 FROM telegram_inbox').all()).toEqual([])
      expect(world.posted).toEqual([])
      await world.service.stop()
    }),
    { numRuns: 16 },
  ) // prettier-ignore
}, 60_000)

test('/stop takes away what was written for that chat before it, and says how much', async () => {
  const world = await linked()
  const { telegram } = world
  telegram.before = ({ method }) => (method === 'file' ? 'hangs' : undefined)
  telegram.write(ME, 'Read this', { file: file('a.txt') })
  telegram.write(ME, 'Compare', { file: file('b.txt'), more: { media_group_id: 'x' } })
  telegram.write(ME, null, { file: file('c.txt'), more: { media_group_id: 'x' } })
  await world.go(4)
  telegram.write(ME, '/stop')
  await world.go(3)
  expect(texts(world).at(-1)).toBe('Nothing runs in #one. 2 messages that still waited for it weren’t started.') // prettier-ignore
  telegram.before = () => undefined
  await world.settle()
  expect(world.posted).toEqual([])
  await world.service.stop()
})

test('a file that takes long on its way out holds up no answer, and goes after its own words', async () => {
  const world = await linked()
  const put = (origin: string, more: { after?: number | null } = {}, isFile = false) =>
    world.db.tx((sqlite) =>
      putOutbox(
        sqlite,
        {
          ...{ origin, ...more },
          body: isFile
            ? { kind: 'file', name: origin, from: { mediaId: 'x' } }
            : { kind: 'text', text: origin },
        },
        world.iso(),
      ),
    )
  const order: string[] = []
  let letGo = () => {}
  const slow = new Promise<void>((resolve) => (letGo = resolve))
  world.slowFile = async ({ name }) => {
    order.push(name)
    if (name === 'slow') await slow
    return `The file “${name}” is in Score.`
  }
  put('slow', { after: put('its words') }, true)
  put('later')
  world.now += 5000
  await world.go(1)
  // The words went; the file is on its way, and the loop of the words goes on.
  const underWay = world.service.send('files')
  world.now += 1000
  await world.service.send('words')
  expect(order).toEqual(['slow'])
  expect(texts(world).slice(-2)).toEqual(['its words', 'later'])
  letGo()
  await underWay
  expect(texts(world).at(-1)).toBe('The file “slow” is in Score.')
  // No file before its words.
  put('early', { after: put('words first') }, true)
  world.now += 5000
  expect(await world.service.send('files')).toBeNull()
  await world.settle()
  expect(texts(world).slice(-2)).toEqual(['words first', 'The file “early” is in Score.'])
  await world.service.stop()
})

test('after a yes an old message goes to the chat that the question named', async () => {
  const world = await linked()
  const other = world.room('room-2', '#two')
  const past = { date: Math.floor((world.now - 2 * HOUR) / 1000) }
  world.telegram.write(ME, 'Delete the drafts.', { more: past })
  await world.settle()
  await world.go(2)
  const ask = world.telegram.sent.at(-1)!
  expect(ask.text).toContain('for #one:')
  world.telegram.write(ME, '/to')
  await world.settle()
  const list = world.telegram.sent.at(-1)!
  world.telegram.press(ME, list.id, list.buttons.find(({ text }) => text.includes('#two'))!.data)
  await world.settle()
  expect(world.bot!.roomId).toBe(other)
  world.telegram.press(ME, ask.id, ask.buttons[0]!.data)
  await world.settle()
  expect(world.posted).toMatchObject([{ text: 'Delete the drafts.', roomId: ROOM }])
  await world.service.stop()
})

test('a yes that is newer than /stop stays, and one from before it is stopped', async () => {
  await fc.assert(
    fc.asyncProperty(
      // Old messages with a yes, /stop somewhere among these, and how much of it Telegram hands over at once.
      fc.integer({ min: 1, max: 4 }).chain((many) => fc.tuple(fc.constant(many), fc.nat(many))),
      fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
      async ([many, before], looks) => {
        const world = await linked()
        const { telegram } = world
        const past = { date: Math.floor((world.now - 2 * HOUR) / 1000) }
        for (let n = 0; n < many; n += 1) telegram.write(ME, `Old ${n}.`, { more: past })
        await world.settle()
        await world.go(many + 1, 2000)
        const asks = telegram.sent.filter(({ text }) => text.endsWith('Still do this?'))
        expect(asks).toHaveLength(many)
        const look = async (at: number) => {
          if (looks[at]) await world.service.poll(0)
        }
        const yes = async (at: number) => {
          telegram.press(ME, asks[at]!.id, asks[at]!.buttons[0]!.data)
          await look(at)
        }
        for (let at = 0; at < before; at += 1) await yes(at)
        telegram.write(ME, '/stop')
        await look(4)
        for (let at = before; at < many; at += 1) await yes(at)
        // Nothing was dealt with up to here.
        await world.settle()
        const posted = world.posted.map(({ text }) => text).sort()
        expect(posted).toEqual(Array.from({ length: many - before }, (_, at) => `Old ${before + at}.`)) // prettier-ignore
        await world.service.stop()
      },
    ),
    { numRuns: 60 },
  )
}, 60_000)
