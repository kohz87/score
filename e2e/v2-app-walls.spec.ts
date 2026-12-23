import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { reachServer } from '../apps/server/test/apps/reach-server.ts'
import { frame, pause, press, unprotected } from './app-reach-helpers.ts'
import { outsideWithBrowser } from './app-reach-outside.ts'

// RT.U3-1, beside the network (v2-app-reach.spec.ts): what an app can't read or ask for, that no trick keeps WebRTC or speech from the
// guard, and that an app still works.

const open: (() => unknown)[] = []
test.afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close()
})
async function browser() {
  const control = await unprotected()
  open.push(control.close)
  const out = await outsideWithBrowser(control.url)
  open.push(out.close)
  return { control, context: out.context }
}
async function inScore(context: Awaited<ReturnType<typeof browser>>['context'], apps: string[]) {
  const score = await reachServer(resolve('apps/web/dist'), apps)
  open.push(score.close)
  const page = await context.newPage()
  const said: string[] = []
  page.on('console', (message) => said.push(message.text()))
  page.on('dialog', (dialog) => {
    said.push('dialog')
    void dialog.accept()
  })
  await page.goto(score.url)
  return { page, said, url: score.url }
}

/** Each is true when it worked. The click comes first: a browser gives most of them only to somebody who acts. */
const CAN: Record<string, string> = {
  'read the page around it': `parent.document.cookie.includes('secret')`,
  'read a cookie': `document.cookie.includes('secret')`,
  'keep something for good': `(localStorage.setItem('a','b'),localStorage.getItem('a')==='b')`,
  'keep something for this tab': `(sessionStorage.setItem('a','b'),sessionStorage.getItem('a')==='b')`,
  'keep a database': `await new Promise((yes,no)=>{const r=indexedDB.open('a');r.onsuccess=()=>yes(true);r.onerror=no})`,
  'keep answers': `(await caches.open('a'),true)`,
  'keep files': `(await navigator.storage.getDirectory(),true)`,
  'read the clipboard': `typeof (await navigator.clipboard.readText())==='string'`,
  'write to the clipboard': `(await navigator.clipboard.writeText('x'),true)`,
  'fill the screen': `(await document.documentElement.requestFullscreen(),document.fullscreenElement!==null)`,
  'take the pointer': `(await document.body.requestPointerLock(),document.pointerLockElement!==null)`,
  'open a dialog': `confirm('x')`,
  'use the camera': `(await navigator.mediaDevices.getUserMedia({video:true}),true)`,
  'use the microphone': `(await navigator.mediaDevices.getUserMedia({audio:true}),true)`,
  'ask where you are': `await new Promise((yes,no)=>navigator.geolocation.getCurrentPosition(()=>yes(true),no))`,
}
/** What is left to it: no part of a frame's policy forbids this after a click (U3-1f). It says nothing to the outside. */
const STILL_CAN: Record<string, string> = {
  'write to the clipboard the old way': `(()=>{const t=document.createElement('textarea');t.value='x';document.body.append(t);t.select();return document.execCommand('copy')})()`,
}
const asks = (code: string) =>
  `<style>button{width:300px;height:200px}</style><button id="go">Go</button><script>
  document.getElementById('go').addEventListener('click',async()=>{
    let answer=false
    try{answer=await (async()=>${code})()}catch{}
    console.log('answer '+answer)
  })</script>`

test('U3-1e, U3-1f: an app reads nothing of Score and asks the person for nothing, also where Score itself may', async () => {
  test.setTimeout(120_000)
  const { control, context } = await browser()
  // For every address, Score's too.
  await context.grantPermissions(['camera', 'microphone', 'geolocation', 'clipboard-read', 'clipboard-write']) // prettier-ignore
  await context.setGeolocation({ latitude: 0, longitude: 0 })
  const ways = Object.entries({ ...CAN, ...STILL_CAN })
  const pages = ways.map(([, code]) => asks(code))
  control.pages.push(...pages)
  for (const [index, [name]] of ways.entries()) {
    const page = await context.newPage()
    page.on('dialog', (dialog) => void dialog.accept())
    const answer = page.waitForEvent('console', (message) => message.text().startsWith('answer'))
    await page.goto(`${control.url}/framed/${index}`)
    await press(page, { click: true })
    expect((await answer).text(), name).toBe('answer true')
    await page.close()
  }
  for (const [index, [name]] of ways.entries()) {
    const { page, said } = await inScore(context, pages)
    await page.evaluate(() => {
      document.cookie = 'score=secret'
      localStorage.setItem('a', 'secret')
    })
    await frame(page, `/api/trial/${index}`)
    await press(page, { click: true })
    await expect.poll(() => said.filter((one) => /^(?:answer|dialog)/.test(one)), name).toEqual([`answer ${name in STILL_CAN}`]) // prettier-ignore
    await page.close()
  }
})

test('U3-1f: without a click an app writes nothing to the clipboard', async () => {
  const { context } = await browser()
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const copy = STILL_CAN['write to the clipboard the old way']!
  const { page, said, url } = await inScore(context, [
    `<p>App</p><script>const copy=()=>console.log('answer '+${copy});copy();setTimeout(copy,300)</script>`,
  ])
  const holder = await context.newPage()
  await holder.goto(url)
  await holder.evaluate(() => navigator.clipboard.writeText('mine'))
  await page.bringToFront()
  await frame(page, '/api/trial/0')
  const answers = () => said.filter((one) => one.startsWith('answer'))
  await expect.poll(answers).toEqual(['answer false', 'answer false'])
  await holder.bringToFront()
  expect(await holder.evaluate(() => navigator.clipboard.readText())).toBe('mine')
})

/** What a script could do to have WebRTC in spite of the guard before it. */
const GONE = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'speechSynthesis', 'SpeechSynthesisUtterance', 'webkitSpeechRecognition'] // prettier-ignore
const SEES = `console.log('sees '+[${GONE.map((name) => `typeof ${name}`).join()}])`
const inScript = (code: string) => `<script>${code};${SEES}</script>`
const TRICKS: Record<string, string> = {
  nothing: inScript(''),
  'strict mode': inScript(`'use strict'`),
  // A script's own functions exist before its first line. The first draft of the guard asked `self`, and lost.
  ...Object.fromEntries(
    ['self', 'globalThis', 'Object', 'Reflect', 'RegExp', 'Array', 'Symbol', 'constructor'].map(
      (name) => [`a function ${name}`, inScript(`function ${name}(){}`)],
    ),
  ),
  'a function of each kind': inScript(`function* self(){} async function Object(){}`),
  'an own constructor': inScript(`var self,constructor`),
  'an element by the name': `<form id="self" name="constructor"></form>${inScript('')}`,
  'the text of an old page': `<script><!--\n${SEES}\n//--></script>`,
  module: `<script type="module">${SEES}</script>`,
  'a module with a function self': `<script type="module">function self(){} ${SEES}</script>`,
  'a module that ends the function around it': `<script type="module">}).call();function self(){} function Object(){} ${SEES};(async function(){</script>`,
}
test('U3-1c: no script of an app sees WebRTC or speech, whatever it declares', async () => {
  const { control, context } = await browser()
  control.pages.push(inScript(''))
  const bare = await context.newPage()
  const seen = bare.waitForEvent('console', (message) => message.text().startsWith('sees'))
  await bare.goto(`${control.url}/0`)
  expect((await seen).text(), 'the control has all of them').not.toContain('undefined')
  const { page, said } = await inScore(context, Object.values(TRICKS))
  for (const [index, name] of Object.keys(TRICKS).entries()) {
    await frame(page, `/api/trial/${index}`)
    await expect.poll(() => said.filter((one) => one.startsWith('sees')).length, name).toBe(index + 1) // prettier-ignore
    expect(said.filter((one) => one.startsWith('sees')).at(-1), name).toBe(`sees ${GONE.map(() => 'undefined').join()}`) // prettier-ignore
  }
  // One that takes such a name for itself doesn't run at all, and its own error handler neither.
  const own = await inScore(context, [
    `<script>function onerror(){${SEES}} function RTCPeerConnection(){} ${SEES}</script>`,
  ])
  await frame(own.page, '/api/trial/0')
  await pause(500)
  expect(own.said.filter((one) => one.startsWith('sees'))).toEqual([])
})

test('an app works: order of its scripts, data, drawing, a timer and buttons; a still page in a tab', async () => {
  const { context } = await browser()
  const app = `<!doctype html><title>Timer</title><style>#n{color:rgb(1,2,3)}</style>\r
    <script type="module">order.push(typeof this+' module '+(document.getElementById('end')!==null))</script>
    <script>var order=['first']</script>
    <script type="application/json" id="data">{"start":3}</script><p id="n">-</p><canvas id="c"></canvas><img id="i" alt="">
    <button id="go">Go</button>
    <script data-step="2" id="s">
      'use strict'
      order.push('strict '+(function(){return this===undefined})())
      let left = JSON.parse(document.getElementById('data').textContent).start * Number(document.currentScript.dataset.step)
      const show = () => { document.getElementById('n').textContent = left }
      show()
      document.getElementById('go').addEventListener('click', () => { const t = setInterval(() => { left--; show(); if (!left) clearInterval(t) }, 5) })
      const c = document.getElementById('c'); c.getContext('2d').fillRect(0, 0, 9, 9)
      c.toBlob((blob) => { document.getElementById('i').src = URL.createObjectURL(blob) })
      addEventListener('DOMContentLoaded', () => { document.body.dataset.order = order.join() })
    </script><p id="end">Ä “end”</p>`
  const { page, url } = await inScore(context, [app])
  await frame(page, '/api/trial/0')
  const inside = page.frames().at(-1)!
  await expect(inside.locator('body')).toHaveAttribute('data-order', 'first,strict true,undefined module true') // prettier-ignore
  await expect(inside.locator('#n')).toHaveText('6')
  await expect(inside.locator('#n')).toHaveCSS('color', 'rgb(1, 2, 3)')
  await expect(inside.locator('#end')).toHaveText('Ä “end”')
  await expect.poll(() => inside.locator('#i').evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(300) // prettier-ignore
  await inside.locator('#go').click()
  await expect(inside.locator('#n')).toHaveText('0')
  const tab = await context.newPage()
  await tab.goto(`${url}/api/trial/0`)
  await expect(tab.frames().at(-1)!.locator('#n')).toHaveText('-')
})
