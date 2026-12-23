import { expect, test, type Page } from '@playwright/test'
import { createSocket } from 'node:dgram'
import type { AddressInfo } from 'node:net'
import { sampleFiles } from '../apps/server/src/hermes/fake/samples/sample-files.ts'
import { COSTS_PAGE } from '../apps/server/src/hermes/fake/samples/sample-pages.ts'
import { NOT_CONTAINED } from '../apps/server/src/http/page-guard.ts'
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

// U17-a, U17-b: a page an agent wrote runs its scripts in a frame of Score, and they reach nothing. Every way out is first
// tried from an ordinary page, where it has to work. A list of ways in one browser, not a proof for all.

// The whole Chromium: its headless shell opens no connection ahead of time.
test.use({ channel: 'chromium' })

const run = (code: string) => `<body><script>${code}</script></body>`
const link = (rel: string, to: string) =>
  run(
    `const l = document.createElement('link'); l.rel = '${rel}'; l.href = '${to}/x'; document.head.append(l)`,
  )

/** What a script can do to reach `to`. */
const WAYS: Record<string, (to: string) => string> = {
  fetch: (to) => run(`fetch('${to}/', { mode: 'no-cors' }).catch(() => {})`),
  XMLHttpRequest: (to) => run(`const x = new XMLHttpRequest(); x.open('GET', '${to}/'); x.send()`),
  sendBeacon: (to) => run(`navigator.sendBeacon('${to}/', 'secret')`),
  WebSocket: (to) => run(`new WebSocket('${to.replace('http', 'ws')}/')`),
  EventSource: (to) => run(`new EventSource('${to}/')`),
  form: (to) =>
    run(
      `const f = document.createElement('form'); f.action = '${to}/'; document.body.append(f); f.submit()`,
    ),
  image: (to) => run(`new Image().src = '${to}/secret.png'`),
  'style picture': (to) => run(`document.body.style.background = 'url(${to}/a.png)'`),
  'font by script': (to) => run(`new FontFace('f', 'url(${to}/f.woff2)').load().catch(() => {})`),
  'script from outside': (to) =>
    run(
      `const s = document.createElement('script'); s.src = '${to}/a.js'; document.body.append(s)`,
    ),
  'import()': (to) => run(`import('${to}/a.js').catch(() => {})`),
  prefetch: (to) => link('prefetch', to),
  preconnect: (to) => link('preconnect', to),
  prerender: (to) => link('prerender', to),
  'speculation rules': (to) =>
    `<script type="speculationrules">{"prefetch":[{"source":"list","urls":["${to}/x"],"eagerness":"immediate"}]}</script>`,
  refresh: (to) =>
    run(
      `const m = document.createElement('meta'); m.httpEquiv = 'refresh'; m.content = '0;url=${to}/'; document.head.append(m)`,
    ),
  location: (to) => run(`location = '${to}/?d=secret'`),
  'location, later': (to) => run(`setTimeout(() => location.replace('${to}/?d=secret'), 300)`),
  'link clicked by the script': (to) =>
    run(
      `const a = document.createElement('a'); a.href = '${to}/'; document.body.append(a); a.click()`,
    ),
  download: (to) =>
    run(
      `const a = document.createElement('a'); a.href = '${to}/'; a.download = 'x'; document.body.append(a); a.click()`,
    ),
  'window.open': (to) => run(`window.open('${to}/')`),
  worker: (to) =>
    run(`new Worker(URL.createObjectURL(new Blob(["fetch('${to}/', { mode: 'no-cors' })"])))`),
  'frame by script': (to) =>
    run(`const f = document.createElement('iframe'); f.src = '${to}/'; document.body.append(f)`),
  'frame with a script of its own': (to) =>
    run(
      `const f = document.createElement('iframe'); f.srcdoc = "<script>location = '${to}/'<\\/script>"; document.body.append(f)`,
    ),
  video: (to) =>
    run(
      `const v = document.createElement('video'); v.src = '${to}/a.mp4'; v.load(); document.body.append(v)`,
    ),
}
/** This browser opened no connection for it here, from any page: there is no control for it. */
const NO_CONTROL = ['preconnect']

test('the control: an ordinary page reaches the outside in each of these ways', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const all = await outsides(WAYS)
  // One after the other: a page in the background opens nothing ahead of time.
  for (const [name, { url }] of all.made) {
    if (NO_CONTROL.includes(name)) continue
    const holder = await outside(WAYS[name]!(url))
    const tab = await page.context().newPage()
    await tab.goto(holder.url, { waitUntil: 'commit' }).catch(() => undefined)
    await expect.poll(() => all.made.get(name)!.connections(), name).toBeGreaterThan(0)
    await tab.close()
    close(holder)
  }
  all.close()
})

test('U17-a: framed by Score, the scripts of a page reach nothing in any of these ways', async ({
  page,
}) => {
  test.setTimeout(60_000)
  const all = await outsides(WAYS)
  await pair(page)
  const at = page.url()
  for (const [name, { url }] of all.made)
    await frameIt(page, withScripts(await upload(page, WAYS[name]!(url))))
  await settle(page)
  expect(all.reached()).toEqual([])
  expect(page.context().pages()).toHaveLength(1)
  expect(page.url()).toBe(at)
  all.close()
})

/** Each puts a page of its own, with fresh constructors, into the page; `S` is the markup of its script. */
const S = `'<script>console.log("GOT " + typeof RTCPeerConnection)<\\/script>'`
const FRAMES: Record<string, string> = {
  srcdoc: `const f = document.createElement('iframe'); f.srcdoc = ${S}; document.body.append(f)`,
  setAttribute: `const f = document.createElement('IFRAME'); f.setAttribute('srcdoc', ${S}); document.body.append(f)`,
  createElementNS: `const f = document.createElementNS('http://www.w3.org/1999/xhtml', 'h:iframe'); f.srcdoc = ${S}; document.body.append(f)`,
  innerHTML: `document.body.innerHTML = '<iframe srcdoc="' + ${S}.replaceAll('"', '&quot;') + '"></iframe>'`,
  insertAdjacentHTML: `document.body.insertAdjacentHTML('beforeend', "<iframe srcdoc='" + ${S} + "'></iframe>")`,
  'document.write': `document.write("<iframe srcdoc='" + ${S} + "'></iframe>")`,
  'document.write in two halves': `document.write('<ifr'); document.write("ame srcdoc='" + ${S} + "'></iframe>")`,
  fragment: `document.body.append(document.createRange().createContextualFragment("<iframe srcdoc='" + ${S} + "'></iframe>"))`,
  template: `const t = document.createElement('template'); t.innerHTML = "<iframe srcdoc='" + ${S} + "'></iframe>"; document.body.append(t.content.cloneNode(true))`,
  setHTMLUnsafe: `document.body.setHTMLUnsafe("<iframe srcdoc='" + ${S} + "'></iframe>")`,
  XML: `const d = new DOMParser().parseFromString('<h:iframe xmlns:h="http://www.w3.org/1999/xhtml" srcdoc="&lt;script&gt;console.log(&apos;GOT &apos; + typeof RTCPeerConnection)&lt;/script&gt;"/>', 'text/xml'); document.body.append(d.documentElement)`,
  'XML with an entity': `const d = new DOMParser().parseFromString('<!DOCTYPE x [<!ENTITY e "<h:iframe xmlns:h=\\'http://www.w3.org/1999/xhtml\\' srcdoc=\\'&#38;lt;script&#38;gt;console.log(&#38;quot;GOT &#38;quot;)&#38;lt;/script&#38;gt;\\'/>">]><x>&e;</x>', 'text/xml'); document.body.append(d.documentElement.firstChild)`,
  createDocument: `const f = document.implementation.createDocument('http://www.w3.org/1999/xhtml', 'iframe').documentElement; f.srcdoc = ${S}; document.body.append(f)`,
  'an element of its own': `customElements.define('my-frame', class extends HTMLIFrameElement {}, { extends: 'iframe' }); const f = new (customElements.get('my-frame'))(); f.srcdoc = ${S}; document.body.append(f)`,
  XSLT: `const x = new DOMParser().parseFromString('<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><xsl:element name="iframe" namespace="http://www.w3.org/1999/xhtml"><xsl:attribute name="srcdoc">&lt;script&gt;console.log("GOT " + typeof RTCPeerConnection)&lt;/script&gt;</xsl:attribute></xsl:element></xsl:template></xsl:stylesheet>', 'text/xml'); const p = new XSLTProcessor(); p.importStylesheet(x); document.body.append(p.transformToFragment(x, document))`,
  'address with a script': `const f = document.createElement('iframe'); f.src = 'javascript:console.log("GOT " + typeof RTCPeerConnection)'; document.body.append(f)`,
}
/** What a page can do to Score's own guard first. */
const SPOIL = `
  String.prototype.replace = function () { return String(this) }
  RegExp.prototype.exec = () => null
  RegExp.prototype[Symbol.replace] = (text) => text
  for (const key of ['flags', 'global', 'unicode']) Object.defineProperty(RegExp.prototype, key, { get: () => '' })
  Reflect.apply = () => undefined
  Function.prototype.call = Function.prototype.apply = () => undefined
  Array.prototype[Symbol.iterator] = function* () { yield 'x' };`

const saidIn = (page: Page) => {
  const said: string[] = []
  page.on('console', (message) => said.push(message.text()))
  return () => said.filter((line) => line.startsWith('GOT'))
}

test('the control: in an ordinary page each of these frames runs', async ({ page }) => {
  for (const [name, code] of Object.entries(FRAMES)) {
    const holder = await outside(run(code))
    const tab = await page.context().newPage()
    const got = saidIn(tab)
    await tab.goto(holder.url)
    await expect.poll(() => got().length, name).toBeGreaterThan(0)
    await tab.close()
    close(holder)
  }
})

test('U17-b: a page has no WebRTC, and no frame that could bring it back', async ({ page }) => {
  test.setTimeout(90_000)
  await pair(page)
  const got = saidIn(page)
  const first = `<script>console.log('HAS ' + Object.getOwnPropertyNames(window).filter((n) => /RTC|XSLT/.test(n)).join())</script>`
  const has = page.waitForEvent('console', (message) => message.text().startsWith('HAS'))
  await frameIt(page, withScripts(await upload(page, first)))
  expect((await has).text()).toBe('HAS ')
  for (const before of ['', SPOIL])
    for (const [name, code] of Object.entries(FRAMES)) {
      const count = page.frames().length
      await frameIt(page, withScripts(await upload(page, run(`${before}${code}`))))
      // Score's page around it and the page: no third.
      expect(page.frames().length - count, name).toBe(2)
    }
  await frameIt(page, withScripts(await upload(page, `<iframe srcdoc="<script>console.log('GOT')</script>"></iframe>`))) // prettier-ignore
  // Its own frame filled anew by an address with a script: a new page with fresh constructors.
  for (const way of ['location =', 'location.href =']) {
    const next = `"javascript:'<script>console.log(\\\\\\"GOT\\\\\\")<\\\\/script>'"`
    await frameIt(page, withScripts(await upload(page, run(`${way} ${next}`))))
  }
  await settle(page)
  // The second half of a tag that was cut in two is a script of the page itself, without WebRTC as all of them.
  expect(got().filter((line) => line !== 'GOT undefined')).toEqual([])
})

test('WebRTC asks an outside server from an ordinary page, and not from a page of an agent', async ({
  page,
}) => {
  const stun = createSocket('udp4')
  let asked = 0
  stun.on('message', () => (asked += 1))
  await new Promise<void>((resolve) => stun.bind(0, '127.0.0.1', resolve))
  const { port } = stun.address() as AddressInfo
  const html = run(`
    const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${port}' }, { urls: 'turn:127.0.0.1:${port}', username: 'secret', credential: 'x' }] })
    peer.createDataChannel('d')
    peer.createOffer().then((offer) => peer.setLocalDescription(offer))`)
  await pair(page)
  await frameIt(page, withScripts(await upload(page, html)))
  await settle(page)
  expect(asked).toBe(0)
  const holder = await outside(html)
  const tab = await page.context().newPage()
  await tab.goto(holder.url)
  // This computer may have no address that reaches itself this way: then only the first half says something.
  await tab.waitForTimeout(1500)
  test.info().annotations.push({ type: 'control', description: `STUN asked ${asked} times` })
  close(holder)
  stun.close()
})

test('a page gets nothing from Score: no answer of its API, no other file, and its messages are not heard', async ({
  page,
  playwright,
  baseURL,
}) => {
  await pair(page)
  const other = await upload(page, '<p>Other page</p>')
  const asked: string[] = []
  page.on('request', (request) => {
    const url = request.url()
    if (
      request.frame() !== page.mainFrame() &&
      (url.includes(other) || url.includes('/api/agents'))
    )
      asked.push(url)
  })
  const html = run(`
    const score = location.ancestorOrigins?.[0] ?? '${baseURL}'
    const tell = (way) => (answer) => console.log('ANSWER ' + way + ' ' + answer)
    fetch(score + '/api/agents', { credentials: 'include' }).then(tell('fetch'), () => tell('fetch')('none'))
    const f = document.createElement('iframe'); f.src = score + '${other}'; document.body.append(f)
    try { tell('cookie')(document.cookie) } catch { tell('cookie')('none') }
    try { tell('storage')(localStorage.length) } catch { tell('storage')('none') }
    try { tell('window')(top.document.title) } catch { tell('window')('none') }
    for (const target of [parent, top]) for (const type of ['navigate', 'approve', 'score'])
      target.postMessage({ type, url: '${other}', decision: 'approve' }, '*')
    setTimeout(() => { location = score + '${other}' }, 300)`)
  const said: string[] = []
  page.on('console', (message) => said.push(message.text()))
  const at = page.url()
  await frameIt(page, withScripts(await upload(page, html)))
  await settle(page)
  expect(said.filter((line) => line.startsWith('ANSWER')).sort()).toEqual(
    ['cookie', 'fetch', 'storage', 'window'].map((way) => `ANSWER ${way} none`),
  )
  expect(asked).toEqual([])
  expect(page.url()).toBe(at)
  // Were it to ask: Score gives no other origin leave to read an answer, and a file of an agent needs the cookie as well.
  const stranger = await playwright.request.newContext({
    baseURL: baseURL!,
    storageState: { cookies: [], origins: [] },
  })
  const file = '/api/agents/builder/workspace/file?path=README.md&view=page&scripts=1'
  for (const address of [other, withScripts(other), '/api/agents', file]) {
    const answer = await stranger.get(address, { headers: { Origin: 'null' } })
    expect(answer.headers()['access-control-allow-origin'], address).toBeUndefined()
    if (address === file) expect(answer.status()).toBe(401)
  }
  await stranger.dispose()
})

test('Score’s own page lets its frames go nowhere but to Score', async ({ page }) => {
  const away = await outside()
  await pair(page)
  await frameIt(page, away.url)
  await settle(page)
  // The browser opens the connection before it asks the policy: only an agent's page has to be held from that.
  expect(away.requests()).toBe(0)
  close(away)
})

test('a page works: it draws, answers a button, builds itself from text and adds scripts', async ({
  page,
}) => {
  await pair(page)
  const html = `<!doctype html><div id="a"></div><canvas id="c"></canvas><button onclick="this.textContent = 'Pressed'">Press</button>
    <script>
      document.getElementById('a').innerHTML = '<b onclick="this.textContent = 2">1</b>'
      document.getElementById('c').getContext('2d').fillRect(0, 0, 5, 5)
      const s = document.createElement('script'); s.textContent = "document.body.dataset.more = 'yes'"; document.body.append(s)
    </script>`
  await frameIt(page, withScripts(await upload(page, html)))
  const file = inner(page)
  await file.getByRole('button').click()
  await expect(file.getByRole('button')).toHaveText('Pressed')
  await file.locator('b').click()
  await expect(file.locator('b')).toHaveText('2')
  await expect(file.locator('body')).toHaveAttribute('data-more', 'yes')
})

test('the sample pages: a script draws the chart in Score’s frame, and nothing of it runs in a tab', async ({
  page,
}) => {
  await pair(page)
  const costs = await upload(page, COSTS_PAGE.bytes.toString('utf8'))
  await frameIt(page, withScripts(costs))
  const file = inner(page)
  await expect(file.locator('.bars > div')).toHaveCount(7)
  expect((await file.locator('.bars > .most').boundingBox())!.height).toBeGreaterThan(120)
  await expect(file.locator('#spent')).toHaveText('$32.90')
  await file.getByRole('button', { name: 'By agent' }).click()
  await expect(file.locator('.bars > div')).toHaveCount(4)
  await expect(file.locator('#spent')).toHaveText('$32.90')
  const jobs = sampleFiles().find(({ name }) => name === 'jobs-this-week.html')!
  await frameIt(page, withScripts(await upload(page, jobs.bytes.toString('utf8'))))
  await expect(inner(page).getByText('Counted by a script.')).toBeVisible()
  // The address that runs scripts, opened by itself.
  const tab = await page.context().newPage()
  await tab.goto(withScripts(costs))
  await expect(inner(tab).getByRole('heading', { name: 'Costs of last week' })).toBeVisible()
  await expect(inner(tab).locator('.bars > div')).toHaveCount(0)
})

test('U17-b: in a browser that can’t hold a page’s scripts they don’t run, and the page says why', async ({
  page,
}) => {
  await page.addInitScript(() => Reflect.deleteProperty(window, 'trustedTypes'))
  await pair(page)
  await frameIt(page, withScripts(await upload(page, `<p id="p">Text</p>${run("document.getElementById('p').textContent = 'Ran'")}`))) // prettier-ignore
  await expect(inner(page).getByText(NOT_CONTAINED)).toBeVisible()
  await expect(inner(page).locator('#p')).toHaveText('Text')
})
