import fc from 'fast-check'
import { linkSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Duplex } from 'node:stream'
import { setTimeout as realWait } from 'node:timers/promises'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createFakeBrowser, type FakeBrowser } from '../../src/desks/browser/fake-browser.ts'
import type { FakeWeb } from '../../src/desks/browser/fake-pages.ts'
import { joinDesks } from '../../src/desks/desk-join.ts'
import { connectFakeScreen } from '../../src/desks/fake-screen.ts'
import { hostKeyOf } from '../../src/runtimes/score/tools/host-key.ts'
import { browserWorld } from '../score/browser-helpers.ts'
import { closeAll, copyOf, engineSuite } from '../score/engine-helpers.ts'
import { openRun } from '../score/gate-helpers.ts'
import { clickAt, placeOf, typed } from '../score/r6-helpers.ts'
import { SHORT } from './browser/helpers.ts'
import { madeUpWorld, realSocket, refusedLine, shortFolder } from './made-up.ts'

// R6-8b, R6-8c: the story of an agent and a person at real desks (made-up boxes and browsers), joined as the server joins
// them, with a Stop, a crash of the browser, a restart of Score or a take-over in the middle of any call.

engineSuite()
let socket: Awaited<ReturnType<typeof realSocket>>
beforeAll(async () => void (socket = await realSocket(shortFolder())))
afterAll(() => socket.close())

const SITES = ['a', 'b'] as const
const url = (site: string) => `https://${site}.example/`
const page = (site: string) => () => ({
  title: `Site ${site}`,
  children: [
    { role: 'button', name: 'Order' },
    { role: 'textbox', name: 'To', attributes: { type: 'text' } },
    ...SITES.map((to) => ({ role: 'link', name: `to ${to}`, does: { go: url(to) } })),
  ],
})
const web: FakeWeb = { pages: Object.fromEntries(SITES.map((site) => [url(site), page(site)])) }

const what = fc.oneof(
  { weight: 4, arbitrary: fc.record({ open: fc.constantFrom(...SITES), shared: fc.boolean() }) },
  { weight: 6, arbitrary: fc.record({ use: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.constant({ close: true as const }) },
)
const meanwhile = fc.oneof(
  { weight: 4, arbitrary: fc.constant('nothing' as const) },
  { weight: 3, arbitrary: fc.constant('a person takes it' as const) },
  { weight: 1, arbitrary: fc.constantFrom('Stop', 'the browser crashes', 'Score dies') },
)
const call = fc.record({
  who: fc.constantFrom('builder' as const, 'builder' as const, 'reviewer' as const),
  choice: fc.constantFrom('once' as const, 'session' as const, 'session' as const, 'deny' as const),
  what,
  meanwhile,
  after: fc.nat(12),
})
type Call = typeof call extends fc.Arbitrary<infer T> ? T : never

const seen = { did: 0, taken: 0, person: 0, stopped: 0, crashed: 0, died: 0, denied: 0, shared: 0 }

async function story(calls: Call[]) {
  const world = madeUpWorld(socket.path)
  const { clock, started, running, rows, wrong } = world
  /** The browser of each box, as long as the box lives. */
  const browsers = new Map<(typeof started)[number], FakeBrowser>()
  /** Browsers a person drives now. */
  const held = new Set<FakeBrowser>()
  const boxAt = (path: string) => started.findLast(({ box }) => dirname(box) === dirname(dirname(path)))! // prettier-ignore
  /** A line to the box; null when nobody is there any more, as at a real socket. Score may ask only when it can't know. */
  const lineTo = <T extends Duplex>(path: string, made: (browser: FakeBrowser) => T): T => {
    const box = boxAt(path)
    if (world.lives(box)) return made(browserIn(box))
    if (server.joined.keeper.pathsOf(box.desk) === null) wrong.push('a line to a box that is gone')
    return refusedLine() as unknown as T
  }
  const browserIn = (box: (typeof started)[number]) => {
    let fake = browsers.get(box)
    if (!fake) {
      browsers.set(box, (fake = createFakeBrowser(web)))
      const mine = fake
      mine.onMessage = (method) => {
        if (held.has(mine)) wrong.push(`${method} while a person drove`)
        // The line breaks with its box.
        if (!world.lives(box)) mine.end()
      }
    }
    return fake
  }
  const browserOf = (desk: string) => {
    const box = running().find((one) => one.desk === desk)
    return box && browserIn(box)
  }

  let runs = 0
  const start = (made = copyOf()) => {
    let die = () => undefined as void
    const errors: unknown[] = []
    const joined = joinDesks({
      ...{ db: made.db, clock, waits: SHORT, nameOf: (id) => id },
      keeper({ inUse, proxy }) {
        const server = world.server({ inUse, proxy })
        die = server.die
        return server.desks
      },
      proxy: () => ({
        listen: (_id, path) => Promise.resolve(linkSync(socket.path, path)),
        close: () => Promise.resolve(),
      }),
      connect: (path) => lineTo(path, (browser) => browser.connect()),
      viewer: { connect: (path) => lineTo(path, connectFakeScreen), clock: clock.now },
      onError: (error) => errors.push(error),
    })
    const agents = browserWorld({
      made,
      partOf: (questions) => joined.part(questions, () => null),
    })
    const run = {
      builder: openRun(made.db, `r${++runs}`, 'builder', 's-1'),
      reviewer: openRun(made.db, `r${++runs}`, 'reviewer', 's-2'),
    }
    return { made, joined, agents, run, errors, die: () => die() }
  }
  let server = start()
  /** Time goes on, for the boxes and for the pages, until it is done. */
  const pump = async <T>(work: Promise<T>, each: () => void = () => undefined): Promise<T> => {
    let over = false
    const end = () => void (over = true)
    work.then(end, end)
    for (let i = 0; !over; i++) {
      if (i > 4000) throw new Error('It never ended')
      each()
      // Long waits are for the shared browser, which another agent's turn may keep for minutes.
      await clock.pass(i < 400 ? 50 : 1000)
      await realWait(1)
    }
    return work
  }
  await pump(server.joined.keeper.cleanUp())

  /** What the person allowed for good, as `<agent> <kind> <desk> <site>`. */
  const allowed = new Set<string>()
  /** Where it probably is, to know what to disturb. What happened is judged by the box. */
  const uses = { builder: 'own', reviewer: 'own' }
  for (const { who, choice, what, meanwhile, after } of calls) {
    const { agents, joined, run } = server
    let [name, args, desk] = ['browser_act', {} as object, uses[who]]
    if ('open' in what) {
      name = 'browser_open'
      desk = what.shared ? 'shared' : 'own'
      args = { url: url(what.open), shared: what.shared }
    } else if ('close' in what) name = 'browser_close'
    else {
      const { text } = await pump(agents.call(run[who], 'browser_read'))
      const refs = [...text.matchAll(/^(e\d+) /gm)].map((match) => match[1]!)
      const ref = refs[what.use % Math.max(refs.length, 1)] ?? 'e1'
      args = what.use === 1 ? { do: 'type', ref, text: 'hello' } : { do: 'click', ref }
    }
    const id = desk === 'shared' ? 'shared' : who
    const before = new Map([...browsers.values()].map((fake) => [fake, fake.did.length]))
    const persons = new Set<object>()
    const cards = agents.cards().length

    let once: string | null = null
    let answering = false
    const each = () => {
      // Only its own: that of a call that was stopped may still stand there, since nothing ends the runs here.
      const card = agents.cards()[cards]
      if (card?.['status'] !== 'pending' || answering) return
      answering = true
      const at = placeOf(card).kind === 'shared-desk' ? 'shared' : 'own'
      const shown = browserOf(at === 'shared' ? 'shared' : who)?.url ?? ''
      const site = hostKeyOf('open' in what ? url(what.open) : shown)
      const kind = `${who} ${'open' in what ? 'open' : 'act'} ${at} ${site}`
      if (choice !== 'deny') once = kind
      else seen.denied += 1
      if (choice === 'session') allowed.add(kind)
      void agents.answer(choice).finally(() => (answering = false))
    }
    const stop = new AbortController()
    let dead = false
    const ends = agents.call(run[who], name, args, { signal: stop.signal }).catch((error: unknown) => {
      if (!stop.signal.aborted && !dead) throw error
      return null
    }) // prettier-ignore

    async function happens(): Promise<void> {
      for (let i = 0; i < after; i++) await realWait(1)
      if (meanwhile === 'Stop') {
        seen.stopped += 1
        stop.abort(new Error('Stop'))
      } else if (meanwhile === 'the browser crashes') {
        const box = running().find((one) => one.desk === id)
        if (!box) return
        seen.crashed += 1
        browsers.get(box)?.end()
        box.end(12)
      } else if (meanwhile === 'a person takes it') {
        const { screens } = joined
        const taken = await screens.botScreenTake(id, 'me')
        if (!('ok' in taken) || !taken.ok) return
        const fake = browserOf(id)
        seen.taken += 1
        if (fake) held.add(fake)
        const did = fake?.did.length ?? 0
        await screens.botScreenInput(id, 'me', taken.takeoverId, [...clickAt(60, 105), ...typed('me')] as never) // prettier-ignore
        // The agent goes on meanwhile, and has to wait.
        const waits = agents.call(run[who], 'browser_read').catch(() => undefined)
        for (let i = 0; i < 8; i++) await realWait(1)
        if (fake) {
          // What the person did isn't the agent's.
          for (const one of fake.did.slice(did)) persons.add(one)
          seen.person += fake.did.length - did
          held.delete(fake)
        }
        await screens.botScreenHandBack(id, 'me', taken.takeoverId)
        await waits
      }
    }
    if (meanwhile === 'Score dies') {
      for (let i = 0; i < after; i++) {
        each()
        await clock.pass(50)
        await realWait(1)
      }
      dead = true
      seen.died += 1
      server.die()
      // Its lines end with it. The boxes don't, not by themselves.
      for (const fake of browsers.values()) fake.end()
    } else await pump(Promise.all([ends, happens()]), each)

    // At most the one thing that was asked for, and only with a permission for this site.
    for (const [box, fake] of browsers) {
      const did = fake.did.slice(before.get(fake) ?? 0).filter((one) => !persons.has(one))
      if (did.length === 0) continue
      expect([who, 'shared']).toContain(box.desk)
      const at = box.desk === 'shared' ? 'shared' : 'own'
      expect(name).toBe('browser_act')
      expect(did.filter((one) => one.do === 'click').length).toBeLessThanOrEqual(1)
      expect(did.filter((one) => one.do === 'type').length).toBeLessThanOrEqual(1)
      for (const one of did) {
        const kind = `${who} act ${at} ${hostKeyOf(one.url)}`
        expect(once === kind || allowed.has(kind), `${kind}: ${one.do}`).toBe(true)
        seen.did += 1
      }
    }
    expect(agents.cards().length - cards).toBeLessThanOrEqual(1)
    if ('open' in what && browserOf(id)?.url === url(what.open)) uses[who] = desk
    if (desk === 'shared' && 'open' in what) seen.shared += 1
    if (dead) {
      const last = server
      server = start(copyOf(server.made.db))
      // Only its timers are left of it.
      await pump(last.joined.screens.close())
      // What the last server left is ended before anything starts.
      await pump(server.joined.keeper.cleanUp())
      expect(running()).toEqual([])
      uses.builder = uses.reviewer = 'own'
    }
  }
  await pump(server.joined.close())
  expect(running()).toEqual([])
  expect(rows.open()).toEqual([])
  expect(wrong).toEqual([])
  expect(server.errors).toEqual([])
  expect(server.agents.errors).toEqual([])
  await closeAll()
}

test('no action twice, none without a permission, one driver, and no box is left', async () => {
  await fc.assert(fc.asyncProperty(fc.array(call, { minLength: 3, maxLength: 9 }), story), {
    numRuns: 25,
    endOnFailure: true,
  })
  for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(2)
}, 120_000)
