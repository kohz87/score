import fc from 'fast-check'
import { expect, test } from 'vitest'
import { HttpError } from '../../src/errors.ts'
import type { Fault } from '../../src/fake/telegram.ts'
import { TelegramError } from '../../src/telegram/api.ts'
import { migrationDir, open } from '../db-helpers.ts'
import { migrate } from '../../src/db/migrate.ts'
import { World } from './world.ts'

// RT.U5-2 a, b, c, f: any order of messages, repeats, crashes, unlinks and wrong or missing answers of Telegram.

const ME = { id: 4711, name: 'Sam' }
const OTHER = { id: 4712, name: 'Sam' }
const FAULTS: Fault[] = [
  ...(['refused', 'lost'] as const),
  { status: 500 },
  { status: 200, body: { ok: 'maybe' } },
  { status: 429, body: { ok: false, parameters: { retry_after: 7 } } },
  { status: 429 },
  { status: 404 },
  { status: 403 },
]

const who = fc.constantFrom('me', 'other', 'group', 'bot')
const step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('write' as const), who }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('burst' as const), many: fc.integer({ min: 2, max: 4 }) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('forward' as const), who }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('code' as const) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('start' as const), who, right: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('confirm' as const), who }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('unlink' as const) }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant('press' as const), who, n: fc.nat(20) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('repeat' as const), n: fc.nat(20) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('broken' as const), id: fc.boolean() }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('ask' as const) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('inScore' as const), n: fc.nat(5) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('switch' as const), on: fc.boolean() }) },
  {
    weight: 3,
    arbitrary: fc.record({
      ...{ do: fc.constant('fault' as const), fault: fc.constantFrom(...FAULTS) },
      times: fc.integer({ min: 1, max: 4 }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('crash' as const) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom('killedPoll' as const, 'killedTend' as const), after: fc.nat(6) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('later' as const), ms: fc.oneof(fc.constantFrom(1000, 2000, 5000), fc.integer({ min: 1, max: 20_000 })) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('muchLater' as const), ms: fc.constantFrom(11 * 60_000, 2 * 3_600_000) }) },
  { weight: 8, arbitrary: fc.record({ do: fc.constant('poll' as const) }) },
  { weight: 10, arbitrary: fc.record({ do: fc.constant('tend' as const) }) },
) // prettier-ignore
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never

/** The same steps, but from a linked bot: most of what can go wrong is after that. */
const LINK: Step[] = [
  { do: 'code' },
  { do: 'start', who: 'me', right: true },
  { do: 'poll' },
  { do: 'confirm', who: 'me' },
  { do: 'switch', on: true },
]

async function play(world: World, steps: readonly Step[]) {
  const { telegram } = world
  let code: { text: string; until: number; used: boolean } | null = null
  let linked: number | null = null
  /** Goes up with every end of the link. */
  let epoch = 0
  const wrote: { text: string; epoch: number; own: boolean }[] = []
  const brought: Record<string, unknown>[] = []
  const asks: string[] = []
  const bring = telegram.bring.bind(telegram)
  telegram.bring = (update, id) => {
    const given = bring(update, id)
    brought.push({ update_id: given, ...update })
    return given
  }
  const buttons = new Map<string, number>()
  let n = 0
  let quietUntil = 0
  let faults: Fault[] = []
  const tooEarly: string[] = []
  /** Questions that went there with the switch off. */
  const leaked: string[] = []
  const times: number[] = []
  telegram.before = ({ method, params }) => {
    const isCard = JSON.stringify(params['reply_markup'] ?? '').includes('Approve')
    if (isCard && !world.bot?.approvals) leaked.push(String(params['text']))
    const sends = ['sendMessage', 'sendDocument', 'editMessageText'].includes(method)
    if (sends) {
      if (world.now < quietUntil) tooEarly.push(method)
      const last = times.at(-1)
      if (last !== undefined && world.now - last < 1000) tooEarly.push(`${method} at once`)
      times.push(world.now)
    }
    const fault = faults.shift()
    if (sends && typeof fault === 'object' && fault.status === 429)
      quietUntil = world.now + (fault.body ? 7000 : 1000)
    return fault
  }
  const from = (one: Step & { who: string }) => (one.who === 'other' ? OTHER : ME)
  const more = (one: Step & { who: string }) =>
    one.who === 'group'
      ? { chat: { id: -5, type: 'group' } }
      : one.who === 'bot'
        ? { from: { id: ME.id, is_bot: true, first_name: 'x' } }
        : {}
  const quiet = async (work: Promise<unknown>) => {
    try {
      await work
    } catch (error) {
      if (!(error instanceof TelegramError)) throw error
    }
  }
  for (const one of steps) {
    const askedBefore = world.bot!.asked
    switch (one.do) {
      case 'write':
      case 'forward': {
        const text = `Words ${(n += 1)} of ${one.who}`
        const own = one.do === 'write' && one.who === 'me' && linked === ME.id
        const passed = one.do === 'forward' ? { forward_origin: { type: 'user' } } : {}
        telegram.write(from(one), text, { more: { ...more(one), ...passed } })
        wrote.push({ text, epoch, own })
        break
      }
      case 'burst':
        for (let i = 0; i < one.many; i += 1) {
          const text = `Words ${(n += 1)} of a burst`
          telegram.write(ME, text)
          wrote.push({ text, epoch, own: linked === ME.id })
        }
        break
      case 'code': {
        const made = world.code()
        if (made) code = { text: made, until: world.now + 10 * 60_000, used: false }
        break
      }
      case 'start':
        telegram.write(from(one), `/start ${one.right && code ? code.text : 'A'.repeat(22)}`, {
          more: more(one),
        })
        break
      case 'confirm': {
        const before = world.bot!
        const user = from(one)
        if (await world.confirm(user.id)) {
          // Only the account that was shown, and only within its time.
          expect(before.person).toBeNull()
          linked = user.id
          epoch += 1
        }
        break
      }
      case 'unlink':
        world.unlink()
        linked = null
        epoch += 1
        break
      case 'press': {
        // Any button that ever stood there: the person's Telegram may show an old one.
        const it = [...buttons][one.n % Math.max(1, buttons.size)]
        if (it) telegram.press(from(one), it[1], it[0])
        else telegram.press(from(one), 1, 'nothing of ours')
        break
      }
      case 'repeat': {
        const update = brought[one.n % Math.max(1, brought.length)]
        const id = update?.['update_id']
        if (update && typeof id === 'number') telegram.bring(update, id)
        break
      }
      case 'broken':
        telegram.bring(one.id ? { message: { nonsense: true } } : { update_id: 'x' })
        break
      case 'ask':
        asks.push(world.ask())
        break
      case 'inScore': {
        const id = asks[one.n % Math.max(1, asks.length)]
        try {
          if (id) world.decide(id, 'deny')
        } catch (error) {
          // Decided already, or its time is over.
          if (!(error instanceof HttpError)) throw error
        }
        break
      }
      case 'switch':
        world.approvalsOn(one.on)
        break
      case 'fault':
        faults = Array.from({ length: one.times }, () => one.fault)
        break
      case 'crash':
        await world.crash()
        break
      case 'killedPoll':
        await quiet(world.killedIn(one.after, () => world.service.poll(0)))
        break
      case 'killedTend':
        await quiet(world.killedIn(one.after, () => world.service.tend()))
        // How long to wait was said to a process that is gone: the next one hears it again. The second between two stays.
        quietUntil = 0
        break
      case 'later':
      case 'muchLater':
        world.now += one.ms
        break
      case 'poll':
        await quiet(world.service.poll(0))
        break
      case 'tend':
        await quiet(world.service.tend())
        break
    }
    for (const { id, buttons: now } of telegram.sent)
      for (const { data } of now) buttons.set(data, id)
    const bot = world.bot!
    expect(bot.person?.id ?? null).toBe(linked)
    if (bot.asked && bot.asked.at !== askedBefore?.at) {
      // The code counted: the newest one, for the first time, and in its time.
      expect(code).toMatchObject({ used: false })
      expect(world.now).toBeLessThan(code!.until)
      code!.used = true
    }
  }
  faults = []
  return { wrote, asks, tooEarly, leaked, epoch }
}

test('any order of what can happen', async () => {
  const db = open()
  migrate(db, migrationDir)
  let posts = 0
  let answers = 0
  let decisions = 0
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        fc.constantFrom([], LINK),
        // Anything may happen on the way to the link.
        fc
          .array(fc.array(step, { maxLength: 2 }), { minLength: 4, maxLength: 4 })
          .map((between) => LINK.flatMap((one, i) => [one, ...(between[i] ?? [])])),
      ),
      fc.array(step, { minLength: 5, maxLength: 60 }),
      async (first, steps) => {
        const world = new World(db)
        const { wrote, asks, tooEarly, leaked, epoch } = await play(world, [...first, ...steps])
        await world.settle()
        // f) A second between two messages, and as long as Telegram asked for.
        expect(tooEarly).toEqual([])
        expect(leaked).toEqual([])
        expect(world.errors).toEqual([])
        const posted = world.posted.map(({ text }) => text)
        // a) Only what the linked person wrote themselves, in their private chat, while they were linked.
        const theirs = new Set(wrote.filter(({ own }) => own).map(({ text }) => text))
        expect(posted.filter((text) => !theirs.has(text))).toEqual([])
        // b) Once, whatever came twice.
        expect(new Set(posted).size).toBe(posted.length)
        if (world.bot!.person) expect(world.telegram.kept).toBe(0)
        const said = world.telegram.sent.map(({ text }) => text)
        for (const { text, own, epoch: then } of wrote) {
          if (!own || then !== epoch) continue
          // Done, or shown with the question whether to still do it.
          const isAsked = said.some((one) => one.includes(`\n\n${text}\n\nStill do this?`))
          expect(posted.includes(text) || isAsked, text).toBe(true)
          // c) What was done is answered there.
          if (posted.includes(text)) expect(said).toContain(`helper:\nAnswer to ${text}`)
        }
        for (const id of asks) expect(world.decisions.get(id)?.length ?? 0).toBeLessThanOrEqual(1)
        // Only one person ever gets anything, and it doesn't answer itself.
        expect(said.length).toBeLessThanOrEqual(2 + 6 * (wrote.length + asks.length + steps.length))
        posts += posted.length
        answers += said.filter((text) => text.includes('Answer to')).length
        decisions += world.decisions.size
        await world.service.stop()
      },
    ),
    { numRuns: 1500 },
  )
  // The steps reach what they are about.
  expect(posts).toBeGreaterThan(100)
  expect(answers).toBeGreaterThan(100)
  expect(decisions).toBeGreaterThan(100)
}, 180_000)

const press = fc.record({
  do: fc.constant('press' as const),
  who: fc.constantFrom('me', 'me', 'other'),
  n: fc.nat(8),
})
/** Steps that often come together, so that a question gets as far as an answer; what is between them is up to chance. */
const aboutQuestions = fc.oneof(
  { weight: 3, arbitrary: fc.constant<Step[]>([{ do: 'ask' }, { do: 'tend' }, { do: 'later', ms: 2000 }]) },
  { weight: 5, arbitrary: press.map((one): Step[] => [one, { do: 'poll' }, { do: 'tend' }]) },
  { weight: 3, arbitrary: press.map((one): Step[] => [one]) },
  { weight: 1, arbitrary: fc.nat(3).map((n): Step[] => [{ do: 'inScore', n }]) },
  { weight: 1, arbitrary: fc.nat(8).map((n): Step[] => [{ do: 'repeat', n }]) },
  { weight: 1, arbitrary: fc.boolean().map((on): Step[] => [{ do: 'switch', on }]) },
  { weight: 1, arbitrary: fc.constantFrom(...FAULTS).map((fault): Step[] => [{ do: 'fault', fault, times: 1 }]) },
  { weight: 2, arbitrary: fc.nat(8).map((after): Step[] => [{ do: 'killedTend', after }]) },
  { weight: 2, arbitrary: fc.constant<Step[]>([{ do: 'later', ms: 2000 }, { do: 'tend' }]) },
  { weight: 1, arbitrary: fc.constant<Step[]>([{ do: 'muchLater', ms: 2 * 3_600_000 }]) },
  { weight: 2, arbitrary: fc.constant<Step[]>([{ do: 'poll' }]) },
) // prettier-ignore

test('an approval counts once, for the linked person, while the switch is on, however often a button is pressed', async () => {
  const db = open()
  migrate(db, migrationDir)
  let pressed = 0
  let lost = 0
  await fc.assert(
    fc.asyncProperty(fc.array(aboutQuestions, { minLength: 5, maxLength: 25 }), async (steps) => {
      const world = new World(db)
      const { asks, leaked } = await play(world, [...LINK, ...steps.flat()])
      await world.settle()
      expect(world.errors).toEqual([])
      expect(leaked).toEqual([])
      for (const id of asks) {
        const all = world.decisions.get(id) ?? []
        expect(all.length).toBeLessThanOrEqual(1)
        // The message then says how it ended, and has no button any more. After a crash it may have come twice: the newest does.
        const card = world.telegram.sent.findLast(({ pre }) => pre === `rm -rf ${id}`)
        if (!card || all.length === 0) continue
        // One exception: the process died before it knew the number of the message, and with the switch off no question may go
        // there again to be written over. Its buttons stay, and do nothing (`decisions`, `errors`).
        const did = steps.flat()
        const isLost =
          !world.db.sqlite
            .prepare('SELECT 1 FROM telegram_outbox WHERE telegram_id = ?')
            .get(card.id) &&
          did.some((one) => one.do === 'killedTend') &&
          did.some((one) => one.do === 'switch' && !one.on)
        if (isLost) lost += 1
        if (isLost) continue
        expect(card.buttons).toEqual([])
        const how = all[0] === 'deny' ? 'You didn’t allow this.' : 'You allowed this.'
        expect(card.text).toContain(how)
      }
      pressed += world.pressed
      if (!steps.flat().some((one) => one.do === 'press' && one.who === 'me'))
        expect(world.pressed).toBe(0)
      await world.service.stop()
    }),
    { numRuns: 800 },
  )
  expect(pressed).toBeGreaterThan(200)
  expect(lost).toBeLessThan(5)
}, 180_000)
