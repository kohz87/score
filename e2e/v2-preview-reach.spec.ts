import { expect, test } from '@playwright/test'
import { sampleFiles } from '../apps/server/src/hermes/fake/samples/sample-files.ts'
import {
  close,
  frameIt,
  inner,
  outside,
  outsides,
  settle,
  upload,
  withScripts,
} from './page-reach-helpers.ts'
import { pair } from './pair.ts'

// U11-d, U17-a: the page an agent wrote reaches nothing outside: framed as the panel does it, where its scripts run, or in a
// tab of its own, where they don't. Each page has an address of its own on this computer, which stands for the outside and
// counts every connection. The scripts' own ways and the walls behind the policy: v2-page-scripts.spec.ts.

// The whole Chromium, not its headless shell: only that one opens a connection for a place it won't go to.
test.use({ channel: 'chromium' })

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
  for (const [name, { url }] of all.made)
    await frameIt(page, withScripts(await upload(page, ALONE[name]!(url))))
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
      await (how === 'framed' ? frameIt(tab, withScripts(address)) : tab.goto(address))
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
