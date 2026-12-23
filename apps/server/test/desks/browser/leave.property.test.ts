import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeWeb } from '../../../src/desks/browser/fake-pages.ts'
import { hostKeyOf } from '../../../src/runtimes/score/tools/host-key.ts'
import { click, desk, expects, go, named, SITE, URL_, web } from './helpers.ts'

// R6-5b: the page is on another site only after `onLeave` said yes, whichever way it tries to get there.

const A = 'https://a.example/'
const B = 'https://b.example/'
const C = 'https://c.example/'
const key = (url: string) => hostKeyOf(url)!
const empty = (title: string) => () => ({ title, children: [] })
const three: FakeWeb = {
  pages: { [A]: empty('A'), [`${A}2`]: empty('A2'), [B]: empty('B'), [C]: empty('C') },
  redirects: { [`${A}to-b`]: B, [`${B}to-c`]: C, [`${A}to-c`]: `${B}to-c`, [`${B}to-a`]: A },
}
const leads = (site: string) => `This leads to ${site}. Call browser_open with it if you need it.`

const step = fc.oneof(
  fc.record({
    kind: fc.constant('script' as const),
    to: fc.constantFrom(
      A,
      `${A}2`,
      B,
      C,
      `${A}to-b`,
      `${A}to-c`,
      `${B}to-c`,
      `${B}to-a`,
      'blob:https://b.example/1',
      'data:text/html,x',
      'chrome://settings',
    ),
  }),
  fc.record({
    kind: fc.constant('window' as const),
    to: fc.constantFrom(`${A}2`, B, `${B}to-c`, 'about:blank', ''),
  }),
  fc.record({ kind: fc.constant('kept page' as const), to: fc.constant('') }),
  fc.record({ kind: fc.constant('back' as const), to: fc.constant('') }),
  fc.record({ kind: fc.constant('open' as const), to: fc.constantFrom(A, B, `${A}to-b`) }),
)

test('random ways out and random answers: no page and no request without a yes', async () => {
  let went = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 1, maxLength: 6 }),
      fc.array(fc.constantFrom('yes', 'no', 'silence', 'error'), { minLength: 1, maxLength: 6 }),
      async (steps, answers) => {
        const may = new Set<string>([key(A)])
        let n = 0
        const made = desk(three, (_, to) => {
          const answer = answers[n++ % answers.length]!
          if (answer === 'yes') may.add(to)
          if (answer === 'error') throw new Error('gate')
          return answer === 'silence' ? new Promise<boolean>(() => {}) : answer === 'yes'
        })
        const { browser, fake, asked } = made
        await browser.open(A, go())
        for (const { kind, to } of steps) {
          asked.length = 0
          if (kind === 'open') may.add(key(to))
          if (kind === 'script') fake.do({ go: to })
          if (kind === 'window') fake.do({ go: to, window: true })
          if (kind === 'kept page') fake.goBack()
          const state =
            kind === 'open'
              ? await browser.open(to, go())
              : kind === 'back'
                ? await browser.back(go()).catch(() => browser.state())
                : await browser.scroll(1, go())
          if (state.site !== null) expect(may).toContain(state.site)
          if (state.site !== key(A)) went++
          for (const url of fake.sent) expect(may).toContain(key(url))
          const reading = await browser.read(go())
          if (reading.state.site !== null) expect(may).toContain(reading.state.site)
          expect(fake.windows).toEqual([])
        }
      },
    ),
    { numRuns: 60 },
  )
  expect(went).toBeGreaterThan(5)
})

test('a link, a new window and a chain of redirects: asked once per new site, stopped on no', async () => {
  for (const effect of [{ go: B }, { go: B, window: true as const }]) {
    const { browser, fake, asked } = desk(web([{ role: 'link', name: 'Out', does: effect }]))
    await browser.open(URL_, go())
    const out = named(await browser.read(go()), 'Out')
    const state = await browser.act(click(out), expects(out), go())
    expect(state).toMatchObject({ site: SITE, loading: false, notes: [leads('https://b.example')] })
    expect(asked).toEqual([[SITE, key(B)]])
    expect(fake.sent).toEqual([URL_])
  }
  const { browser, fake, asked } = desk(three, (_, to) => to === key(B))
  await browser.open(A, go())
  asked.length = 0
  expect(await browser.open(`${A}to-c`, go())).toMatchObject({
    site: key(A),
    notes: [leads('https://c.example')],
  })
  expect(asked.map(([, to]) => to)).toEqual([key(B), key(C)])
  expect(fake.sent).toEqual([A, `${A}to-c`, `${B}to-c`])
})

test('silence is a no after its time; a page that tries for ever is asked about once', async () => {
  const { browser, fake, asked } = desk(three, () => new Promise<boolean>(() => {}))
  await browser.open(A, go())
  for (let i = 0; i < 30; i++) fake.do({ go: B })
  const state = await browser.scroll(1, go())
  expect(state).toMatchObject({ site: key(A), notes: [leads('https://b.example')] })
  expect(asked.length).toBeLessThanOrEqual(2)
  expect(fake.sent).toEqual([A])
})

test('at most 20 new sites are asked about in one action', async () => {
  const { browser, fake, asked } = desk(three)
  await browser.open(A, go())
  asked.length = 0
  const begun = new Promise<void>((resolve) => (fake.onMessage = () => resolve()))
  const scroll = browser.scroll(1, go())
  await begun
  for (let i = 0; i < 40; i++) {
    fake.do({ go: `https://n${i}.example/` })
    await new Promise(setImmediate)
  }
  await scroll
  expect(asked.length).toBe(20)
  expect(fake.url).toBe(A)
})

test('a page kept in memory that comes back without a request isn’t shown', async () => {
  const { browser, fake } = desk(three)
  await browser.open(A, go())
  await browser.open(B, go())
  fake.goBack()
  const { state, elements, text } = await browser.read(go())
  expect({ site: state.site, elements, text }).toEqual({ site: null, elements: [], text: '' })
  expect((await browser.scroll(1, go()).catch(() => null)) ?? state).toMatchObject({ site: null })
  expect(fake.url).toBe('about:blank')
})

test('back asks for another site, and goes there on a yes', async () => {
  for (const yes of [false, true]) {
    const { browser, asked } = desk(three, () => yes)
    await browser.open(A, go())
    await expect(browser.back(go())).rejects.toThrow('no page before')
    await browser.open(B, go())
    asked.length = 0
    expect(await browser.back(go())).toMatchObject({ site: key(yes ? A : B) })
    expect(asked).toEqual([[key(B), key(A)]])
  }
})

test('only web addresses are opened', async () => {
  const { browser, fake } = desk(three)
  for (const url of [
    'javascript:alert(1)',
    'data:text/html,x',
    'file:///etc/passwd',
    'chrome://settings',
    'x',
  ])
    await expect(browser.open(url, go())).rejects.toThrow('This isn’t the address of a web page.')
  expect(fake.sent).toEqual([])
  expect(await browser.open('https://nowhere.example/', go())).toMatchObject({
    site: null,
    notes: ['The page couldn’t be opened (ERR_NAME_NOT_RESOLVED).'],
  })
})
