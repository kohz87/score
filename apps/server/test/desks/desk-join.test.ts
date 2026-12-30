import type { Socket } from 'node:net'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import type { DeskProxyDeps } from '../../src/desks/proxy/desk-proxy.ts'
import { joinDesks, type JoinedDesks } from '../../src/desks/desk-join.ts'
import { createFakeDesks } from '../../src/desks/fake-desks.ts'
import type { DeskUser } from '../../src/runtimes/score/browser-desks.ts'
import { openRun } from '../score/gate-helpers.ts'
import { copyOf, engineSuite, realClock } from '../score/engine-helpers.ts'
import { createAppWays, type OpenAppWays } from '../../src/desks/app-ways.ts'
import type { FakeWeb } from '../../src/desks/browser/fake-pages.ts'
import { click, expects, named, SHORT, web } from './browser/helpers.ts'
import { refusedLine } from './made-up.ts'

// How the parts of a desk are joined (R6-8b): each case is a promise that no part can keep alone.

engineSuite()
const made: JoinedDesks[] = []
afterEach(async () => {
  for (const joined of made.splice(0)) await joined.close()
})
const never = new AbortController().signal
const FORM = 'https://form.example/'
const SITE = 'https://form.example:443'

function world(screen?: () => Socket, apps?: OpenAppWays, webOf?: () => FakeWeb) {
  const { db } = copyOf()
  const fake = createFakeDesks({ sharedOn: () => true, ...(webOf && { webOf }) })
  let way!: Pick<DeskProxyDeps, 'asked' | 'allowPort' | 'apps'>
  const closed: string[] = []
  let looks = Infinity
  let uses = 0
  let inUse: (id: string) => boolean = () => false
  const joined = joinDesks({
    ...{ db, clock: realClock, waits: SHORT, nameOf: (id) => `Agent ${id}` },
    ...{ connect: fake.connect, viewer: { connect: screen ?? fake.screen } },
    ...(apps && { apps }),
    keeper(parts) {
      const keeper = fake.keeper(parts)
      inUse = parts.inUse
      return {
        ...keeper,
        used: () => void (uses += 1),
        pathsOf: (id) => (looks-- > 0 ? keeper.pathsOf(id) : null),
      }
    },
    proxy(parts) {
      way = parts
      return {
        listen: () => Promise.resolve(),
        close: (id) => (closed.push(id), Promise.resolve()),
      }
    },
    onError(error) {
      throw error
    },
  })
  made.push(joined)
  const part = joined.part({ mayLeave: () => Promise.resolve(true), allowPort: () => false }, () => null) // prettier-ignore
  const user = (agentId: string, run: string): DeskUser => openRun(db, run, agentId, `s-${agentId}`)
  const open = (who: DeskUser) =>
    part.act(who.agentId, who, never, ({ browser }) => browser.open(FORM, never))
  const offAfterLooks = (count: number) => void (looks = count)
  return { usesOf: () => uses, inUse: (id: string) => inUse(id), offAfterLooks, db, fake, joined, part, user, open, closed, appsOf: () => way.apps, asked: async (id: string, site = SITE) => way.asked(id, site) } // prettier-ignore
}
const taken = async ({ joined }: ReturnType<typeof world>, id: string) => {
  const result = await joined.screens.botScreenTake(id, 'me')
  if (!result.ok) throw new Error('It wasn’t taken')
  return () => joined.screens.botScreenHandBack(id, 'me', result.takeoverId)
}

test('a desk reaches what its own pages asked for, or what a person looks at, and nothing when it is off', async () => {
  const made = world()
  const { part, user, open, asked, closed } = made
  const [me, other] = [user('builder', 'r1'), user('reviewer', 'r2')]
  await part.open('builder', me, never)
  await part.open('reviewer', other, never)
  expect(await asked('builder')).toBe(false)
  await open(me)
  expect([await asked('builder'), await asked('reviewer')]).toEqual([true, false])
  const back = await taken(made, 'builder')
  expect([await asked('builder', 'https://any.example:443'), await asked('reviewer')]).toEqual([
    true,
    false,
  ])
  await back()
  expect(await asked('builder', 'https://any.example:443')).toBe(false)
  await part.stop('builder')
  expect([await asked('builder'), closed]).toEqual([false, ['builder']])
})

// The gate of the other desks says yes to everything here: for an app it isn't even asked.
test('the desk of an app follows no link away from it, whatever another desk may do', async () => {
  const OUT = 'https://out.example/'
  const page = web([{ role: 'link', name: 'Out', does: { go: OUT } }])
  const both = { pages: { [FORM]: Object.values(page.pages)[0]!, [OUT]: () => ({ title: 'Out', children: [] }) } } // prettier-ignore
  const apps = createAppWays((desk) => desk === 'builder')
  apps.lend('builder', { site: SITE, connect: () => Promise.resolve(null) })
  const { part, user, open } = world(undefined, apps, () => both)
  const leaves = async (id: string) => {
    const me = user(id, `r-${id}`)
    await part.open(id, me, never)
    await open(me)
    const step = await part.act(id, me, never, async ({ browser }) => {
      const out = named(await browser.read(never), 'Out')
      return browser.act(click(out), expects(out, SITE), never)
    })
    return step?.whole ? step.answer.site : null
  }
  expect([await leaves('builder'), await leaves('reviewer')]).toEqual([
    SITE,
    'https://out.example:443',
  ])
})

test('the way out of the desks knows which of them are for apps, whatever their pages asked for', () => {
  const apps = createAppWays((desk) => desk === 'builder')
  const { appsOf } = world(undefined, apps)
  expect([appsOf()?.isFor('builder'), appsOf()?.isFor('reviewer')]).toEqual([true, false])
})

// Else a phone that somebody leaves lying open would keep the browser on for ever (decision 237).
test('looking at a screen, small or full, isn’t a use that keeps it on', async () => {
  const { part, user, open, joined, usesOf, inUse } = world()
  const me = user('builder', 'r1')
  await part.open('builder', me, never)
  await open(me)
  const before = usesOf()
  expect(before).toBeGreaterThan(0)
  for (const size of ['small', 'full', 'small'] as const) {
    const looking = joined.screens.botScreenFrame('builder', undefined, size)
    expect(inUse('builder')).toBe(false)
    expect(await looking).toHaveProperty('png')
  }
  await joined.screens.botScreenStatus('builder')
  expect([usesOf(), inUse('builder')]).toEqual([before, false])
})

test('after a take-over the line is made anew at once, and each session is told once that a person was there', async () => {
  const made = world()
  const { part, user, open } = made
  const me = user('builder', 'r1')
  await part.open('builder', me, never)
  await open(me)
  const personWas = async () => {
    const step = await part.act('builder', me, never, (one) => Promise.resolve(one.personWas))
    return step?.whole ? step.answer : null
  }
  expect(await personWas()).toBe(false)
  const line = part.running('builder')
  const back = await taken(made, 'builder')
  expect([part.running('builder'), part.personDrives('builder'), await personWas()]).toEqual([null, true, null]) // prettier-ignore
  await part.done('builder', never)
  // The agent is done with it, but not while a person drives.
  expect(made.joined.keeper.pathsOf('builder')).not.toBeNull()
  await back()
  await expect.poll(() => part.running('builder')).not.toBeNull()
  expect(part.running('builder')).not.toBe(line)
  expect([await personWas(), await personWas()]).toEqual([true, false])
  await part.done('builder', never)
  expect(made.joined.keeper.pathsOf('builder')).toBeNull()
})

// DT-32
test('a session that was told of a person isn’t told again, but of every one since, in any order', async () => {
  const made = world()
  const { part, user, open } = made
  const me = user('builder', 'r1')
  await part.open('builder', me, never)
  await open(me)
  const step = async () => {
    const done = await part.act('builder', me, never, ({ personWas, told }) =>
      Promise.resolve([personWas, told]),
    )
    return done?.whole ? done.answer : null
  }
  const tell = () => part.told('builder', me)
  const does = {
    person: async () => (await taken(made, 'builder'))(),
    told: () => Promise.resolve(tell()),
    async 'told while a person has it'() {
      const back = await taken(made, 'builder')
      tell()
      await back()
    },
    async 'told while a person waits for the step'() {
      let end!: () => void
      const under = part.act('builder', me, never, () => new Promise<void>((done) => (end = done)))
      const back = taken(made, 'builder')
      await expect.poll(() => part.personDrives('builder')).toBe(true)
      tell()
      end()
      await under
      await (
        await back
      )()
    },
  }
  const what = fc.constantFrom(...(Object.keys(does) as (keyof typeof does)[]))
  await fc.assert(
    fc.asyncProperty(fc.array(what, { maxLength: 5 }), async (all) => {
      await step()
      for (const one of all) await does[one]()
      const was = all.some((one) => one !== 'told')
      expect(await step()).toEqual([was, was && all.at(-1) !== 'person'])
      expect(await step()).toEqual([false, false])
    }),
    { numRuns: 40 },
  )
})

test('the shared browser goes to the next agent when a turn is over or its agent is removed', async () => {
  const { joined, part, user } = world()
  const [first, second, third] = [user('builder', 'r1'), user('reviewer', 'r2'), user('builder', 'r3')] // prettier-ignore
  const got: string[] = []
  const wants = (who: DeskUser) => part.open('shared', who, never).then(() => got.push(who.runId))
  await wants(first)
  const waiting = [wants(second), wants(third)]
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(got).toEqual(['r1'])
  part.runEnded!('r1')
  await waiting[0]
  expect(got).toEqual(['r1', 'r2'])
  joined.agentGone('reviewer')
  await waiting[1]
  expect(got).toEqual(['r1', 'r2', 'r3'])
})

test('closing ends a take-over first, and nothing starts any more', async () => {
  const made = world()
  const { db, joined, part, user, closed } = made
  const me = user('builder', 'r1')
  await part.open('builder', me, never)
  await taken(made, 'builder')
  await joined.close()
  expect(closed).toEqual(['builder'])
  expect(db.sqlite.prepare("SELECT 1 FROM bot_takeovers WHERE state != 'ended'").all()).toEqual([])
  await expect(part.open('builder', me, never)).rejects.toThrow('Score is closing.')
})

// RT.U3-16: the viewer had read where the screen is, and asked for a line to it after Score had switched it off.
test('taking a screen that goes off meanwhile is refused in plain words, and nobody holds it', async () => {
  const refused = { ok: false, code: 'not_running', message: 'The screen isn’t running right now.' }
  let asked = 0
  // `known`: Score switched it off itself. Else it is gone without a word, and only the line says so.
  for (const known of [true, false]) {
    const made = world(() => (asked++, refusedLine()))
    const { db, joined, part, user } = made
    const me = user('builder', 'r1')
    await part.open('builder', me, never)
    // The first look says where it is; from then on it is off.
    if (known) made.offAfterLooks(1)
    expect(await joined.screens.botScreenTake('builder', 'me')).toEqual(refused)
    expect(asked).toBe(known ? 0 : 1)
    expect(part.personDrives('builder')).toBe(false)
    expect(db.sqlite.prepare('SELECT state FROM bot_takeovers').all()).toEqual([])
  }
})
