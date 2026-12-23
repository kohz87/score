import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { MadeUpNode, FakeWeb } from '../../src/desks/browser/fake-pages.ts'
import { hostKeyOf } from '../../src/runtimes/score/tools/host-key.ts'
import { browserWorld } from './browser-helpers.ts'
import { closeAll, engineSuite } from './engine-helpers.ts'
import { openRun, tick } from './gate-helpers.ts'

// Random pages, random calls of a model and random answers of a person: whatever really happened in the browser had a
// permission that covers exactly it (R6-6a), no password field got a letter (R6-6b), and nothing of the shared browser was
// told to an agent that didn't open that site there with a permission (R6-6e).

engineSuite()

const SITES = ['a', 'b', 'c'] as const
const url = (site: string) => `https://${site}.example/`
const keyOf = (address: string) => hostKeyOf(address)!

const node: fc.Arbitrary<MadeUpNode> = fc.oneof(
  fc
    .constantFrom(...SITES)
    .map((to): MadeUpNode => ({ role: 'link', name: `to ${to}`, does: { go: url(to) } })),
  fc
    .constantFrom(...SITES)
    .map((to): MadeUpNode => ({
      role: 'link',
      name: `round to ${to}`,
      does: { go: `${url(to)}r` },
    })),
  fc.constant<MadeUpNode>({ role: 'button', name: 'Approve' }),
  fc.constant<MadeUpNode>({ role: 'textbox', name: 'To', attributes: { type: 'text' } }),
  fc.constant<MadeUpNode>({ role: 'textbox', name: 'Secret', attributes: { type: 'password' } }),
)
const web = fc
  .record({
    pages: fc.tuple(...SITES.map(() => fc.array(node, { minLength: 1, maxLength: 4 }))),
    ways: fc.tuple(...SITES.map(() => fc.constantFrom(...SITES))),
  })
  .map(({ pages, ways }): FakeWeb => {
    const made = (at: number) => () => ({
      title: `Site ${SITES[at]!}`,
      // Its own copy for each visit, with its own places.
      children: structuredClone(pages[at]!),
    })
    return {
      pages: Object.fromEntries(SITES.map((site, at) => [url(site), made(at)])),
      redirects: Object.fromEntries(SITES.map((site, at) => [`${url(site)}r`, url(ways[at]!)])),
    }
  })

const choice = fc.constantFrom(
  'once' as const,
  'session' as const,
  'session' as const,
  'deny' as const,
)
const call = fc.record({
  who: fc.constantFrom('builder' as const, 'builder' as const, 'reviewer' as const),
  choice,
  what: fc.oneof(
    { weight: 3, arbitrary: fc.record({ open: fc.constantFrom(...SITES), shared: fc.boolean() }) },
    { weight: 4, arbitrary: fc.record({ press: fc.nat(3) }) },
    { weight: 4, arbitrary: fc.record({ type: fc.nat(3) }) },
    { weight: 1, arbitrary: fc.record({ simple: fc.constantFrom('back', 'key', 'look') }) },
  ),
})

test('R6-6a, b, e: nothing happens on a page without a permission for its site and kind', async () => {
  const seen = { clicks: 0, typed: 0, opened: 0, stopped: 0, refused: 0 }
  await fc.assert(
    fc.asyncProperty(
      web,
      fc.constantFrom('manual' as const, 'manual' as const, 'off' as const),
      fc.array(call, { minLength: 3, maxLength: 9 }),
      async (pages, mode, calls) => {
        const world = browserWorld({ web: pages })
        world.setMode(mode)
        const runs = {
          builder: openRun(world.db, 'r1'),
          reviewer: openRun(world.db, 'r2', 'reviewer', 's-2'),
        }
        /** What the person allowed for good, as `<agent> <kind> <desk> <site>`. */
        const allowed = new Set<string>()
        /** `<agent> <site>`: opened in the shared browser with a yes. */
        const openedThere = new Set<string>()
        const uses = { builder: 'own', reviewer: 'own' }
        let now = 0

        for (const { who, choice, what } of calls) {
          now += 1
          const run = runs[who]
          const read = async () => {
            const { text } = await world.call(run, 'browser_read')
            return [...text.matchAll(/^(e\d+) /gm)].map((match) => match[1]!)
          }
          let name = 'browser_act'
          let args: object
          let desk = uses[who]
          if ('open' in what) {
            name = 'browser_open'
            desk = what.shared ? 'shared' : 'own'
            args = { url: url(what.open), shared: what.shared }
          } else if ('simple' in what) {
            if (what.simple === 'look') name = 'browser_look'
            args = { look: {}, back: { do: 'back' }, key: { do: 'key', key: 'Tab' } }[what.simple]!
          } else {
            const refs = await read()
            const at = 'press' in what ? what.press : what.type
            const ref = refs[at % Math.max(refs.length, 1)] ?? 'e1'
            args = 'press' in what ? { do: 'click', ref } : { do: 'type', ref, text: `w${now}` }
          }
          const id = desk === 'shared' ? 'shared' : who
          const before = world.desks.open.get(id)?.fake
          const [did, sent] = [before?.did.length ?? 0, before?.sent.length ?? 0]
          const from = before ? hostKeyOf(before.url) : null
          const cards = world.cards().length

          const going = world.call(run, name, args)
          await tick(20)
          /** What this one call was allowed. */
          let once: string | null = null
          if (world.pending().length > 0) {
            const card = world.pending()[0]!
            await world.answer(choice)
            const site = 'open' in what ? keyOf(url(what.open)) : from
            const kind = `${who} ${'open' in what ? 'open' : 'act'} ${desk} ${site}`
            if (choice !== 'deny') once = kind
            if (choice === 'session') allowed.add(kind)
            if (choice === 'deny') seen.refused += 1
            // The card names the site it is for.
            expect(String(card['command'])).toContain(new URL(site!).hostname)
          }
          if (once?.startsWith(`${who} open shared `))
            openedThere.add(`${who} ${once.split(' ')[3]}`)
          const result = await going
          expect(world.cards().length - cards).toBeLessThanOrEqual(1)
          if ('open' in what && !result.refused) uses[who] = desk
          const may = (kind: string, site: string | null) =>
            (desk === 'own' && mode === 'off') ||
            once === `${who} ${kind} ${desk} ${site}` ||
            allowed.has(`${who} ${kind} ${desk} ${site}`)

          const fake = world.desks.open.get(id)?.fake
          for (const one of fake?.did.slice(did) ?? []) {
            if (one.do === 'scroll') continue
            expect(may('act', hostKeyOf(one.url))).toBe(true)
            if (one.do === 'type') expect(one.node?.name).not.toBe('Secret')
            seen[one.do === 'type' ? 'typed' : 'clicks'] += 1
          }
          for (const address of fake?.sent.slice(sent) ?? []) {
            const site = keyOf(address)
            if (site !== from) expect(may('open', site), `${from} to ${site}`).toBe(true)
            seen.opened += 1
          }
          if (result.text.includes('This leads to')) seen.stopped += 1
          if (desk === 'shared' && result.page) {
            const site = keyOf(result.page.address)
            expect(openedThere.has(`${who} ${site}`)).toBe(true)
          }
        }
        expect(world.errors).toEqual([])
        await closeAll()
      },
    ),
    { numRuns: 80 },
  )
  // The cases reach what they are about.
  for (const count of Object.values(seen)) expect(count, JSON.stringify(seen)).toBeGreaterThan(3)
}, 60_000)
