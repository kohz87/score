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

test('after a press in it the page works as any other', async ({ page }) => {
  await page.goto('/')
  await frameIt(page, withScripts(await upload(page, `${PAGE}<button id="b" onclick="i.focus()">Write</button><script>document.body.prepend(b)</script>`))) // prettier-ignore
  await inner(page).locator('#b').click()
  await page.keyboard.type('abc')
  await expect(inner(page).locator('#i')).toHaveValue('abc')
})
