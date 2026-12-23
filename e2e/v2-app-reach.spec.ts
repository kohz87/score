import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { TESTED_CHROMIUM } from '../apps/server/src/apps/browsers.ts'
import { reachServer } from '../apps/server/test/apps/reach-server.ts'
import { frame, pause, press, unprotected } from './app-reach-helpers.ts'
import { outsideWithBrowser, type OutsideWithBrowser } from './app-reach-outside.ts'
import { WAYS } from './v2-app-reach-ways.ts'

// U3-1a: an app runs its scripts in a frame of Score and reaches nothing in any of the ways of v2-app-reach-ways.ts, and
// neither does its address in a tab of its own. Each way is first shown to get out of an unprotected page. Here Score is its
// real built page and policy, on a server of the test's (apps/server/test/apps/reach-server.ts).

const ALL = Object.entries(WAYS).map(([name, way], index) => ({ name, way, index }))
const id = (index: number) => `w${index}`

const open: (() => unknown)[] = []
test.afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close()
})

async function setUp() {
  const control = await unprotected()
  open.push(control.close)
  const out = await outsideWithBrowser(control.url)
  open.push(out.close)
  const pages: string[] = []
  for (const { way, index } of ALL) pages.push(way.html(await out.to(id(index))))
  /** Score, with each way as an app. */
  const serveApps = async () => {
    const score = await reachServer(resolve('apps/web/dist'), pages)
    open.push(score.close)
    return score.url
  }
  return { control, out, pages, serveApps }
}

/** Which ways got out, and how. */
const arrived = (out: OutsideWithBrowser) => [
  ...new Set(out.hits.map(({ way, by }) => `${ALL[Number(way.slice(1))]?.name}: ${by}`)),
  ...out.opened().map((address) => `program: ${address}`),
]
/**
 * Waits until everything that was on its way has arrived. The browser starts programs late and one after the other, so at
 * the end an unprotected page starts one too, and must succeed.
 */
async function settle({ control, out }: Awaited<ReturnType<typeof setUp>>) {
  await pause(5_000)
  control.pages[0] = '<a id="go" href="mailto:last@control.invalid">Go</a>'
  const page = await out.context.newPage()
  await page.goto(`${control.url}/0`)
  await page.locator('#go').click()
  const last = 'mailto:last@control.invalid'
  await expect.poll(() => out.opened().at(-1), { timeout: 60_000 }).toBe(last)
  await page.close()
  return arrived(out).filter((one) => one !== `program: ${last}`)
}
const saidToRun = (page: Page, ran: Set<string>) =>
  page.on('console', (message) => {
    const way = /^ran (w\d+)\./.exec(message.text())?.[1]
    if (way) ran.add(way)
  })
const inGroups = (size: number) =>
  Array.from({ length: Math.ceil(ALL.length / size) }, (_, n) => ALL.slice(n * size, n * size + size)) // prettier-ignore

test.describe.configure({ mode: 'default', timeout: 300_000 })

test('U3-1d: this browser is one of those in which apps run their scripts', async () => {
  const { out } = await setUp()
  const version = out.context.browser()!.version()
  expect(
    TESTED_CHROMIUM,
    `Chromium ${version} is new here: add it to apps/browsers.ts, and keep it only if this file and v2-app-walls pass`,
  ).toContain(Number(version.split('.')[0]))
})

test('the control: from an unprotected page each way gets out', async () => {
  const { control, out, pages } = await setUp()
  control.pages.push(...pages)
  const missing = new Set<string>()
  let slowest = 0
  for (const { name, way, index } of ALL) {
    const page = await out.context.newPage()
    const start = Date.now()
    const address = `${control.url}/${way.framed ? 'framed/' : ''}${index}`
    await page.goto(address, { waitUntil: way.click ? 'load' : 'commit' }).catch(() => undefined)
    await press(page, way)
    const got = () => out.hits.some((hit) => hit.way === id(index) && hit.by === way.by)
    // Programs are waited for at the end, all at once.
    if (way.by === 'program') await page.waitForTimeout(500)
    else
      await expect
        .poll(got, { timeout: 8_000, intervals: [50] })
        .toBe(true)
        .then(
          () => (slowest = Math.max(slowest, Date.now() - start)),
          () => missing.add(name),
        )
    await page.close()
  }
  const programs = ALL.filter(({ way }) => way.by === 'program')
  const unopened = () =>
    programs.filter(({ index }) => !out.opened().some((one) => one.includes(`${id(index)}.`)))
  await expect.poll(() => unopened().length, { timeout: 60_000 }).toBe(0).catch(() => undefined) // prettier-ignore
  for (const { name } of unopened()) missing.add(name)
  test.info().annotations.push({
    type: 'control',
    description: `${ALL.length} ways, the slowest after ${slowest} ms, Chromium ${out.context.browser()?.version()}`,
  })
  expect([...missing], 'not shown: no control got out').toEqual([])
})

test('U3-1a: an app in Score gets out in none of them', async () => {
  const all = await setUp()
  const { out } = all
  const score = await all.serveApps()
  const ran = new Set<string>()
  const wrong: string[] = []
  // A fresh page of Score's now and then: many apps at once are more than one page has to hold.
  for (const some of inGroups(20)) {
    const page = await out.context.newPage()
    saidToRun(page, ran)
    page.on('crash', () => wrong.push(`crashed: ${some.map(({ name }) => name).join(', ')}`))
    await page.goto(score)
    for (const { index, way, name } of some)
      try {
        await frame(page, `/api/trial/${index}`)
        await press(page, way)
        await pause(150)
      } catch (error) {
        wrong.push(`${name}: ${String(error).split('\n')[0]}`)
      }
    await pause(1_500)
    if (new URL(page.url()).origin !== score) wrong.push(`Score was sent to ${page.url()}`)
    // The first, empty one and Score: nothing opened another.
    if (out.context.pages().length !== 2) wrong.push('a page was opened')
    await page.close().catch(() => undefined)
  }
  expect([...(await settle(all)), ...wrong]).toEqual([])
  const silent = ALL.filter(({ way, index }) => way.says && !ran.has(id(index)))
  expect(silent.map(({ name }) => name)).toEqual([])
})

test('U3-1a: the address of an app in a tab of its own gets out in none of them', async () => {
  const all = await setUp()
  const { out } = all
  const score = await all.serveApps()
  const ran = new Set<string>()
  for (const some of inGroups(8)) {
    const tabs: Page[] = []
    for (const { index, way } of some) {
      const tab = await out.context.newPage()
      tabs.push(tab)
      saidToRun(tab, ran)
      await tab.goto(`${score}/api/trial/${index}`)
      // Without scripts there is no such frame.
      if (way.nested) await expect(tab.frames().at(-1)!.locator('#go')).toHaveCount(0)
      else await press(tab, way)
    }
    await pause(1_500)
    expect(out.context.pages()).toHaveLength(1 + tabs.length)
    for (const tab of tabs) await tab.close()
  }
  expect(await settle(all)).toEqual([])
  expect([...ran]).toEqual([])
})
