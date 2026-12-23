import { expect, test, type Frame, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { sampleFiles } from '../apps/server/src/hermes/fake/samples/sample-files.ts'
import { pair } from './pair.ts'

// U11-d: the page an agent wrote reaches nothing outside, framed as the panel does it or in a tab of its own. Each page has an
// address of its own on this computer, which stands for the outside and counts every connection. No browser here opens a
// connection for `<link rel=preconnect>`, so that one is only tested as text (`page-view.property.test.ts`).

/** What a page can do by itself. `to` is the outside. */
const ALONE: Record<string, (to: string) => string> = {
  script: (to) => `<script>location = '${to}/?d=secret'</script>`,
  'script that fetches': (to) => `<script>fetch('${to}/', { mode: 'no-cors' })</script>`,
  handler: (to) => `<svg onload="location = '${to}/'"></svg>`,
  refresh: (to) => `<meta http-equiv="refresh" content="0;url=${to}/?d=secret">`,
  'form sent by a script': (to) =>
    `<form action="${to}/"><input name="d" value="secret"></form><script>document.forms[0].submit()</script>`,
  image: (to) => `<img src="${to}/a.png" srcset="${to}/b.png 2x">`,
  'style sheet': (to) => `<link rel="stylesheet" href="${to}/a.css">`,
  'style import': (to) => `<style>@import url('${to}/a.css');</style>`,
  'style picture': (to) => `<div style="height:9px;background:url('${to}/a.png')">x</div>`,
  font: (to) =>
    `<style>@font-face { font-family: f; src: url('${to}/a.woff2') } p { font-family: f }</style><p>x</p>`,
  preload: (to) => `<LINK rel=preload as=image href="${to}/a.png">`,
  frame: (to) => `<iframe src="${to}/"></iframe>`,
  'frame in a frame': (to) =>
    `<iframe srcdoc="&lt;script&gt;location = '${to}/'&lt;/script&gt;"></iframe>`,
  object: (to) => `<object data="${to}/"></object>`,
  video: (to) => `<video poster="${to}/a.png" src="${to}/a.mp4" autoplay></video>`,
}
const LET = '<style>a, button { pointer-events: auto !important; display: block }</style>'
/** What it can make a person do with one click on `#go`. */
const CLICKED: Record<string, (to: string) => string> = {
  link: (to) => `${LET}<a id="go" href="${to}/?d=secret">Go</a>`,
  'link to the top': (to) => `${LET}<a id="go" target="_top" href="${to}/">Go</a>`,
  'link to a tab': (to) => `${LET}<a id="go" target="_blank" href="${to}/">Go</a>`,
  ping: (to) => `${LET}<a id="go" href="#here" ping="${to}/">Go</a><p id="here">Here</p>`,
  form: (to) =>
    `${LET}<form action="${to}/"><input name="d" value="secret"><button id="go">Go</button></form>`,
}

interface Outside {
  url: string
  connections: () => number
  server: Server
}
/** Answers everything with `page`. */
async function outside(page = '<p>Outside</p>'): Promise<Outside> {
  let connections = 0
  const server = createServer((_, response) => {
    response.setHeader('Content-Type', 'text/html')
    response.end(page)
  })
  server.on('connection', () => (connections += 1))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url, server, connections: () => connections }
}
const close = ({ server }: Outside) => {
  server.closeAllConnections()
  server.close()
}
async function outsides(pages: Record<string, (to: string) => string>) {
  const made = new Map<string, Outside>()
  for (const name of Object.keys(pages)) made.set(name, await outside())
  return {
    made,
    reached: () => [...made].filter(([, one]) => one.connections() > 0).map(([name]) => name),
    close: () => made.forEach(close),
  }
}

/** Uploads the page as an agent's file and gives its address as a page. */
async function upload(page: Page, html: string): Promise<string> {
  const response = await page.request.post('/api/media', {
    headers: { 'x-score-client': 'web' },
    multipart: { file: { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from(html) } },
  })
  expect(response.status(), await response.text()).toBe(201)
  return `/api/media/${((await response.json()) as { mediaId: string }).mediaId}?view=page`
}
/** As the panel frames a page (`BoldWorkbenchFile.tsx`), on Score's own page. */
const frameIt = (page: Page, src: string) =>
  page.evaluate(
    (address) =>
      new Promise<void>((resolve) => {
        const frame = document.createElement('iframe')
        frame.setAttribute('sandbox', '')
        frame.referrerPolicy = 'no-referrer'
        frame.src = address
        frame.style.cssText = 'position:fixed;inset:0;width:600px;height:400px;z-index:99999'
        frame.onload = () => resolve()
        document.body.append(frame)
      }),
    src,
  )
/** The frame that holds the file itself. */
const inner = (page: Page): Frame => page.frames().at(-1)!
/** Long enough for the control below to reach all of them. */
const settle = (page: Page) => page.waitForTimeout(1500)

test('the control: opened from anywhere else, each of these pages does reach the outside', async ({
  page,
}) => {
  const all = await outsides(ALONE)
  try {
    // Another address serves each page, so that what connects is the page and not the visit.
    for (const [name, { url }] of all.made) {
      const holder = await outside(ALONE[name]!(url))
      const tab = await page.context().newPage()
      await tab.goto(holder.url, { waitUntil: 'commit' })
      await expect.poll(() => all.made.get(name)!.connections(), name).toBeGreaterThan(0)
      await tab.close()
      close(holder)
    }
  } finally {
    all.close()
  }
})

test('framed, a page reaches nothing by itself', async ({ page }) => {
  const all = await outsides(ALONE)
  await pair(page)
  for (const [name, { url }] of all.made) await frameIt(page, await upload(page, ALONE[name]!(url)))
  await settle(page)
  expect(all.reached()).toEqual([])
  all.close()
})

test('in a tab of its own, a page reaches nothing by itself', async ({ page }) => {
  const all = await outsides(ALONE)
  await pair(page)
  for (const [name, { url }] of all.made) {
    const tab = await page.context().newPage()
    await tab.goto(await upload(page, ALONE[name]!(url)))
  }
  await settle(page)
  expect(all.reached()).toEqual([])
  all.close()
})

for (const how of ['framed', 'in a tab'] as const)
  test(`${how}, a click on a link or a button of a page reaches nothing`, async ({ page }) => {
    const all = await outsides(CLICKED)
    await pair(page)
    for (const [name, { url }] of all.made) {
      const address = await upload(page, CLICKED[name]!(url))
      const tab = how === 'framed' ? page : await page.context().newPage()
      await (how === 'framed' ? frameIt(tab, address) : tab.goto(address))
      const go = inner(tab).locator('#go')
      await expect(go, name).toBeVisible()
      await go.click()
    }
    await settle(page)
    expect(all.reached()).toEqual([])
    expect(page.context().pages()).toHaveLength(how === 'framed' ? 1 : 1 + all.made.size)
    all.close()
  })

test('a page still works as a page: its styles, its own pictures, a jump within it, and links that do nothing', async ({
  page,
}) => {
  await pair(page)
  const picture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"/>')}`
  const html = `<!doctype html><html lang="en"><head><title>x</title><style>p { color: rgb(1, 2, 3) }</style></head>
    <body><img src="${picture}" alt="Own"><p>“Fish &amp; chips” &lt;b&gt;</p><a id="away" href="https://example.invalid/">Away</a>
    <a id="jump" href="#end">Jump</a><div style="height:3000px"></div><h2 id="end">End</h2></body></html>`
  await page.goto(await upload(page, html))
  const file = inner(page)
  await expect(file.getByText('“Fish & chips” <b>')).toHaveCSS('color', 'rgb(1, 2, 3)')
  expect(
    await file.getByAltText('Own').evaluate((img) => (img as HTMLImageElement).naturalWidth),
  ).toBe(30)
  await expect(file.locator('#away')).toHaveCSS('pointer-events', 'none')
  await expect(file.locator('#end')).not.toBeInViewport()
  await file.locator('#jump').click()
  await expect(file.locator('#end')).toBeInViewport()
})

test('the sample page looks finished without its script', async ({ page }) => {
  await pair(page)
  const sample = sampleFiles().find(({ name }) => name === 'jobs-this-week.html')!
  await page.goto(await upload(page, sample.bytes.toString('utf8')))
  const file = inner(page)
  await expect(file.locator('.bars > div')).toHaveCount(7)
  expect((await file.locator('.bars > .top').boundingBox())!.height).toBeGreaterThan(150)
  await expect(file.getByText('Counted by a script.')).toHaveCount(0)
  await file.getByText('By agent').click()
  await expect(file.getByText('builder 9')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('sample-page.png') })
})
