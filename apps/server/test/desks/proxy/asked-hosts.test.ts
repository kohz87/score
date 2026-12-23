import { expect, test } from 'vitest'
import { createAskedHosts } from '../../../src/desks/proxy/asked-hosts.ts'
import { desk, go } from '../browser/helpers.ts'
import { createBrowser } from '../../../src/desks/browser/page.ts'
import { createFakeBrowser } from '../../../src/desks/browser/fake-browser.ts'
import { createWire } from '../../../src/desks/browser/wire.ts'
import { SHORT } from '../browser/helpers.ts'

// The proxy of a desk asks here whether a page asked for a place (R6-4e); the browser client tells it.

const SHOP = 'https://shop.example:443'
const ADS = 'https://ads.example:443'

test('what a page asked for counts for its desk, for a minute', async () => {
  let now = 1000
  const hosts = createAskedHosts(() => now, 5)
  hosts.note('builder', SHOP)
  expect(await hosts.asked('builder', SHOP)).toBe(true)
  expect(await hosts.asked('reviewer', SHOP)).toBe(false)
  expect(await hosts.asked('builder', ADS)).toBe(false)
  now += 60_000
  expect(await hosts.asked('builder', SHOP)).toBe(false)
})

test('a request that comes before the word of it waits, and no longer than told', async () => {
  const hosts = createAskedHosts(() => 0, 40)
  const early = hosts.asked('builder', SHOP)
  const other = hosts.asked('builder', ADS)
  hosts.note('builder', SHOP)
  expect(await early).toBe(true)
  expect(await other).toBe(false)
})

test('a desk that goes off is forgotten, and whoever waits gets a no', async () => {
  const hosts = createAskedHosts(() => 0, 10_000)
  const waits = hosts.asked('builder', SHOP)
  hosts.forget('builder')
  expect(await waits).toBe(false)
  hosts.note('builder', SHOP)
  hosts.forget('builder')
  const again = hosts.asked('builder', SHOP)
  hosts.forget('builder')
  expect(await again).toBe(false)
})

test('a page can’t make the list grow without an end', async () => {
  const hosts = createAskedHosts(() => 0, 1)
  for (let i = 0; i < 1500; i++) hosts.note('builder', `https://a${i}.example:443`)
  expect(await hosts.asked('builder', 'https://a1.example:443')).toBe(false)
  expect(await hosts.asked('builder', 'https://a1499.example:443')).toBe(true)
})

test('the browser client tells of the page and of its parts, and of nothing Chrome asks by itself', async () => {
  const fake = createFakeBrowser({
    pages: {
      'https://shop.example/': () => ({
        title: 'Shop',
        children: [],
        loads: ['https://ads.example/a.js', 'data:text/plain,x'],
      }),
    },
  })
  const wire = createWire(fake.socket)
  const told: string[] = []
  const browser = createBrowser(wire, {
    ...{ onLeave: async () => false, onClosed: () => {}, waits: SHORT },
    onRequest: (site) => void told.push(site),
  })
  await browser.open('https://shop.example/', go())
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect([...new Set(told)].sort()).toEqual([ADS, SHOP])
  wire.close()
  // Without a listener nothing breaks.
  await desk().browser.open('https://shop.example/', go())
})
