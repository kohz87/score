import { expect, test, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { frameIt, inner, upload, withScripts } from './page-reach-helpers.ts'

// Decision 284: a page of a reply runs without a press. Until somebody presses in it, it neither takes the keyboard nor scrolls
// what is around it. The guard in the page does that (http/page-guard.ts); what it can't stop is undone by the chat
// (score-drawn.spec.ts).

test.use({ channel: 'chromium' })

/** The same in the Chrome that people have, where it is installed. */
const BROWSERS = ['chromium', 'chrome'].filter(
  (channel) => channel === 'chromium' || existsSync('/opt/google/chrome/chrome'),
)
const inBrowsers = (title: string, run: (page: Page) => Promise<void>) => {
  for (const channel of BROWSERS)
    test(`${title} (${channel})`, async ({ playwright, contextOptions }) => {
      test.setTimeout(240_000)
      const browser = await playwright.chromium.launch({ channel })
      const context = await browser.newContext(contextOptions)
      await run(await context.newPage())
      await browser.close()
    })
}

const PAGE =
  '<!doctype html><input id="i" autofocus><label id="l" for="i">l</label><dialog id="d"><input></dialog>' +
  '<svg tabindex="0" id="v"></svg><p id="pop" popover><input autofocus></p>' +
  '<div style="height:3000px"></div><a id="end" tabindex="0">end</a>'
const WAYS: Record<string, string> = {
  scrollIntoView: 'end.scrollIntoView()',
  'scrollIntoView(false)': 'end.scrollIntoView(false)',
  'scrollIntoView, slowly': 'end.scrollIntoView({ behavior: "smooth", block: "center" })',
  scrollIntoViewIfNeeded: 'end.scrollIntoViewIfNeeded()',
  'focus()': 'i.focus()',
  'focus() of a drawing': 'v.focus()',
  'focus() of the window': 'focus()',
  'select()': 'i.select()',
  'a label': 'l.click()',
  'showModal()': 'd.open || d.showModal()',
  'show()': 'd.show(); d.close()',
  'showPopover()': 'pop.showPopover()',
  'find()': 'window.find("end")',
  'execCommand()':
    'document.execCommand("selectAll"); document.execCommand("findString", false, "end")',
  'a label, by an event that can’t be stopped':
    'l.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: false }))',
  'a label in a shadow, by an event that stays there':
    'if (!window.s) { s = document.createElement("div").attachShadow({ mode: "closed" }); s.innerHTML = "<label>x<input></label>"; document.body.append(s.host) } s.querySelector("label").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: false }))',
  'a label, with what stops it replaced': 'Event.prototype.preventDefault = () => {}; l.click()',
  'document.open()':
    'if (!window.again) { window.again = 1; document.open(); document.write(text); document.close() } i.focus(); l.click()',
  'document.write() after loading':
    'if (!window.again) { window.again = 1; document.write(text) } i.focus(); l.click()',
  'reportValidity()': 'i.required = true; i.reportValidity()',
  'reportValidity() of a form':
    'if (!window.f) { f = document.createElement("form"); f.append(Object.assign(document.createElement("input"), { required: true })); document.body.append(f) } f.reportValidity(); f.requestSubmit()',
  'a selection':
    'if (!window.w) { w = document.createElement("p"); w.contentEditable = true; w.textContent = "w"; document.body.append(w) } getSelection().selectAllChildren(w); getSelection().collapse(w, 0)',
  'setSelectionRange()': 'i.setSelectionRange(0, 0); i.setRangeText("")',
  'a press that is made up':
    'for (const kind of ["pointerdown", "mousedown", "pointerup", "click"]) i.dispatchEvent(new PointerEvent(kind, { bubbles: true })); i.focus()',
  autofocus:
    'const n = document.createElement("input"); n.autofocus = true; document.body.append(n)',
}

const WORDS = 'the quick brown fox jumps over the lazy dog'

inBrowsers(
  'a page that nobody pressed in takes no key and scrolls nothing around it',
  async (page) => {
    await page.goto('/')
    const field = '<input id="own"><div id="box" style="height:300px;overflow:auto"><p style="height:250px"></p><div id="hold"></div><p style="height:2000px"></p></div>' // prettier-ignore
    await page.evaluate((html) => (document.body.innerHTML = html), field)
    const wrong: string[] = []
    for (const [way, code] of Object.entries(WAYS)) {
      const html = `${PAGE}<script>const text = ${JSON.stringify(PAGE)}; setInterval(() => { ${code}; window.ran = 1 }, 50)</script>`
      const src = withScripts(await upload(page, html))
      await page.evaluate(() => document.querySelector('#hold')!.replaceChildren())
      await page.evaluate(() => (document.querySelector('#box')!.scrollTop = 0))
      await page.locator('#own').fill('')
      await page.locator('#own').click()
      await frameIt(page, src, '#hold')
      // Not looked into before: what a test asks of a frame counts as a press in it.
      await page.keyboard.type(WORDS, { delay: 25 })
      const top = await page.evaluate(() => document.querySelector('#box')!.scrollTop)
      // The walls that hold a broken guard would pass all of this.
      expect(await inner(page).evaluate(() => 'ran' in window), way).toBe(true)
      if ((await page.locator('#own').inputValue()) !== WORDS || top !== 0) wrong.push(way)
    }
    expect(wrong).toEqual([])
  },
)

/**
 * Everything of the browser that a page can replace says so when somebody uses it. The page itself goes by what it kept before, so
 * whoever is caught here is the guard: it would be at the page's mercy.
 */
const TRAPS = `
  const { apply, ownKeys, getOwnPropertyDescriptor: about, defineProperty: put, getPrototypeOf: above } = Reflect
  const [later, push, text, NewEvent, NewSet, has, add] = [setTimeout, Array.prototype.push, String, MouseEvent, Set, Set.prototype.has, Set.prototype.add]
  const kept = [], texts = { used: '', count: 0 }
  const call = (holder, key, ...given) => { const old = holder[key]; return (one) => { try { return apply(old, one, given) } catch {} } }
  const setter = (holder, key) => about(holder, key).set
  const form = document.body.appendChild(document.createElement('form'))
  form.append(Object.assign(document.createElement('input'), { required: true }))
  const own = document.body.appendChild(document.createElement('p')), D = Document.prototype, E = Element.prototype, H = HTMLElement.prototype
  const inner = setter(E, 'innerHTML'), hash = setter(location, 'hash'), code = setter(HTMLScriptElement.prototype, 'text')
  const parse = Document.parseHTMLUnsafe, script = document.createElement('script')
  const click = (how) => new NewEvent('click', how)
  const events = [click({ bubbles: true, cancelable: true, composed: true }), click({ bubbles: true })]
  // All that the guard stands behind, each on its own element.
  const DOES = [
    [document, call(D, 'createElement', 'link')], [document, call(D, 'createElementNS', 'http://www.w3.org/1999/xhtml', 'iframe')],
    [document.implementation, call(DOMImplementation.prototype, 'createDocument', null, 'a')],
    [own, call(E, 'setHTMLUnsafe', '<link>')], [own, call(E, 'setHTMLUnsafe', '<b>x</b>', {})], [document, () => parse('<link>')],
    [own, (one) => apply(inner, one, ['<link><iframe></iframe>'])], [script, (one) => apply(code, one, ['1'])],
    [i, call(H, 'focus')], [v, call(SVGElement.prototype, 'focus')], [window, call(window, 'focus')], [window, call(window, 'find', 'end')],
    [document, call(D, 'execCommand', 'selectAll')], [i, call(HTMLInputElement.prototype, 'select')], [i, call(HTMLInputElement.prototype, 'showPicker')],
    [pop, call(H, 'showPopover')], [d, call(HTMLDialogElement.prototype, 'show')],
    [form, call(HTMLFormElement.prototype, 'requestSubmit')], [form, call(HTMLFormElement.prototype, 'reportValidity')], [form[0], call(HTMLInputElement.prototype, 'reportValidity')],
    [end, call(E, 'scrollIntoView')], [end, call(E, 'scrollIntoView', false)], [end, call(E, 'scrollIntoView', { block: 'end' })], [end, call(E, 'scrollIntoViewIfNeeded')],
    [l, call(H, 'click')], [l, call(EventTarget.prototype, 'dispatchEvent', events[0])], [l, call(EventTarget.prototype, 'dispatchEvent', events[1])],
    [document, call(D, 'open')], [document, call(D, 'write', 'x')], [document, call(D, 'writeln', 'x')],
    [location, (one) => apply(hash, one, ['nowhere' + texts.count])],
  ]
  const used = (name) => { texts.used += name + ' ' }
  const seen = new NewSet()
  const trap = (holder, called) => {
    if (holder === null || (typeof holder !== 'object' && typeof holder !== 'function') || apply(has, seen, [holder])) return
    apply(add, seen, [holder])
    const keys = ownKeys(holder)
    for (let n = 0; n < keys.length; n++) {
      const key = keys[n], name = called + '.' + text(key), old = about(holder, key)
      // The test's own names, and what JavaScript itself makes of a class.
      if (!old || !old.configurable || key === 'constructor' || key === 'prototype' || (holder === window && !(typeof old.value === 'function'))) continue
      if (typeof old.value === 'function') {
        const inside = old.value
        if (holder === window || inside.prototype) { trap(inside.prototype, text(key)); trap(inside, text(key)) }
        if (!put(holder, key, { configurable: true, writable: true, value: function () { used(name) } })) continue
      } else if (old.get || old.set) {
        if (!put(holder, key, { configurable: true, get() { used(name) }, set() { used(name + '=') } })) continue
      } else continue
      apply(push, kept, [[holder, key, old]])
    }
    trap(above(holder), called + '^')
  }
  const MISSING = ['0', '1', '2', 'block', 'inline', 'behavior', 'container', 'capture', 'once', 'passive', 'signal', 'transfer', 'then', 'groups', 'index', 'input']
  const set = () => {
    const iterators = [[][Symbol.iterator](), ''[Symbol.iterator](), 'a'.matchAll(/a/g), new Map().entries(), new Set().values(), (function* () {})()]
    const plain = [Math, JSON, Reflect, Intl, Object.prototype, Function.prototype, Array.prototype]
    for (let n = 0; n < iterators.length; n++) trap(above(iterators[n]), 'iterator' + n)
    for (let n = 0; n < plain.length; n++) trap(plain[n], 'plain' + n)
    trap(window, 'window')
    for (let n = 0; n < MISSING.length; n++) {
      const key = MISSING[n]
      put(Object.prototype, key, { __proto__: null, configurable: true, get() { used('Object.prototype.' + key) }, set() { used('Object.prototype.' + key + '=') } })
    }
  }
  const unset = () => {
    for (let n = 0; n < MISSING.length; n++) delete Object.prototype[MISSING[n]]
    for (let n = kept.length - 1; n >= 0; n--) put(kept[n][0], kept[n][1], kept[n][2])
  }
  const work = () => {
    for (let n = 0; n < DOES.length; n++) DOES[n][1](DOES[n][0])
    texts.count++
    if (texts.count < ROUNDS) later(work, 50)
    else { unset(); window.caught = [...new Set(texts.used.split(' '))].filter(Boolean); window.traps = kept.length; window.rounds = texts.count }
  }
  set()
  work()
`

inBrowsers(
  'the guard of a page uses nothing that the page can replace, before a press and after it',
  async (page) => {
    await page.goto('/')
    await page.evaluate(() => {
      const heard: unknown[] = []
      Object.assign(window, { heard })
      document.body.innerHTML = '<input id="own"><div id="hold"></div>'
      window.addEventListener('message', ({ ports: [port] }) => {
        port!.onmessage = ({ data }) => heard.push(data)
        setInterval(() => port!.postMessage(null), 100)
      })
    })
    const html = `${PAGE}<script>const ROUNDS = 60; {${TRAPS}}</script>`
    const src = withScripts(await upload(page, html))
    await page.locator('#own').click()
    await frameIt(page, src, '#hold')
    await page.keyboard.type(WORDS, { delay: 30 })
    await expect(page.locator('#own')).toHaveValue(WORDS)
    const heard = () => page.evaluate(() => (window as unknown as { heard: unknown[] }).heard)
    // It is asked and answers all the while, and a press counts, also with everything replaced.
    expect(new Set(await heard())).toEqual(new Set([null]))
    const at = (await page.locator('#hold iframe').boundingBox())!
    await page.mouse.click(at.x + 300, at.y + 200)
    await expect.poll(async () => (await heard()).includes('pressed')).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await heard()).includes('escape')).toBe(true)
    await page.waitForTimeout(2500)
    const found = await inner(page).evaluate(() => {
      const { caught, traps, rounds } = window as unknown as Record<string, unknown>
      return { caught, traps, rounds }
    })
    expect(found).toEqual({ caught: [], traps: expect.any(Number), rounds: 60 })
    expect(found.traps).toBeGreaterThan(3000)
  },
)

test('after a press in it the page works as any other', async ({ page }) => {
  await page.goto('/')
  await frameIt(page, withScripts(await upload(page, `${PAGE}<button id="b" onclick="i.focus()">Write</button><script>document.body.prepend(b)</script>`))) // prettier-ignore
  await inner(page).locator('#b').click()
  await page.keyboard.type('abc')
  await expect(inner(page).locator('#i')).toHaveValue('abc')
})
