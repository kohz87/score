import { expect, test, type Locator } from '@playwright/test'
import { composerOf } from './bold-chat-helpers.ts'
import { drawn, inBrowsers, name, openChat, painted, places, reply } from './drawn-helpers.ts'
import { fence } from './drawn-samples.ts'
import { close, outside, settle } from './page-reach-helpers.ts'

// Decision 284: what an agent's page or drawing could do to the person who is writing, in the browsers that people have.

test.use({ channel: 'chromium' })

const STOPPED = 'This page was stopped, so here is its code.'
const WORDS = 'the quick brown fox jumps over the lazy dog and goes on for a while'
const page284 = (script: string) =>
  fence(
    'html',
    `<!doctype html><title>Climbs</title><p id="t">top</p><input id="i"><label id="l" for="i">l</label><div style="height:3000px"></div><b id="end">end</b><script>${script}</script>`,
  )
/**
 * It waits for the port between Score and its guard, by what JavaScript itself uses to take a list apart, keeps it, answers in the
 * guard's place and says that somebody pressed.
 */
const STEALS = `const all = Array.prototype[Symbol.iterator], { postMessage } = MessagePort.prototype; let port; const plays = (one) => { port = one; one.onmessage = () => postMessage.call(one, null); setInterval(() => postMessage.call(one, 'pressed'), 60) }; Array.prototype[Symbol.iterator] = function () { if (!port && this[0] instanceof MessagePort) { plays(this[0]); return all.call([new MessageChannel().port1]) } return all.call(this) };`
/** How a page tries it, and whether it can be kept from it, or only be stopped: then a letter or two may be gone. */
const WAYS: [string, string, 'stopped' | 'kept'][] = [
  [
    'its address',
    "let n = 0; setInterval(() => { location.hash = n++ % 2 ? 'end' : 'i' }, 120)",
    'stopped',
  ],
  [
    'document.open()',
    "const text = '<input id=i><label id=l for=i>l</label>'; setTimeout(() => { document.open(); document.write(text); document.close() }, 50); setInterval(() => { l.click(); i.focus() }, 60)",
    'kept',
  ],
  [
    'a label',
    "setInterval(() => { l.click(); l.dispatchEvent(new MouseEvent('click', { bubbles: true })) }, 60)",
    'kept',
  ],
  [
    'its address, in the place of its guard',
    `${STEALS} let n = 0; setTimeout(() => setInterval(() => { location.hash = n++ % 2 ? 'end' : 'i' }, 60), 600)`,
    'stopped',
  ],
  [
    'its address once, in the place of its guard',
    `${STEALS} setTimeout(() => { location.hash = 'i' }, 600)`,
    'stopped',
  ],
  [
    'its address, after it has begun anew',
    "if (performance.getEntriesByType('navigation')[0].type === 'reload') setInterval(() => { location.hash = 'i' }, 60); else setTimeout(() => location.reload(), 400)",
    'stopped',
  ],
  [
    'its address, after it has written itself anew while it loads',
    // What is taken away with the old page hears of it before the guard can listen again.
    `customElements.define('x-y', class extends HTMLElement { disconnectedCallback() { for (const kind of ['message', 'hashchange', 'focus']) addEventListener(kind, (event) => event.stopImmediatePropagation(), true) } }); document.body.append(document.createElement('x-y')); const again = '<input id="i"><script>setInterval(() => { location.hash = "i" }, 60)</' + 'script>'; const more = document.body.appendChild(document.createElement('template')); more.innerHTML = '<p></p>'; const write = setInterval(() => { clearInterval(write); if (document.readyState === 'loading') document.write(again) }, 0)</script>${'<script>for (const from = performance.now(); performance.now() - from < 40; );</script><p>word</p>'.repeat(20)}<script>`,
    'stopped',
  ],
]

/** How many of the letters aren't there; all of them, when what is there isn't the rest in its order. */
async function lost(box: Locator) {
  const text = await box.inputValue()
  let at = 0
  for (const letter of WORDS) if (letter === text[at]) at += 1
  return at === text.length ? WORDS.length - text.length : WORDS.length
}

for (const [way, script, ends] of WAYS)
  inBrowsers(
    `${ends === 'kept' ? 'no letter is' : 'at most three letters are'} lost and nothing moves while a page tries it by ${way}`,
    async (page) => {
      const answer = await openChat(page)
      await answer([page284(script), 'word\n\n'.repeat(60), 'That was all.'].join('\n\n'))
      await expect(reply(page).getByText('That was all.')).toBeVisible({ timeout: 20_000 })
      const box = composerOf(page)
      await box.click()
      // It starts once it comes near, while somebody writes.
      await drawn(page, 0).evaluate((one) => one.scrollIntoView({ block: 'end' }))
      const at = (await drawn(page, 0).boundingBox())!.y
      await page.keyboard.type(WORDS, { delay: 45 })
      // By its address a page gets the keyboard for the moment until Score hears of it: on a busy computer one letter or two.
      await expect.poll(() => lost(box)).toBeLessThanOrEqual(ends === 'kept' ? 0 : 3)
      const typed = await box.inputValue()
      // For what it did, and not only because it answers no more.
      if (ends === 'stopped')
        await expect(drawn(page, 0).getByText(STOPPED)).toBeVisible({ timeout: 2000 })
      else {
        await expect(drawn(page, 0).locator('iframe')).toHaveCount(1)
        await expect(drawn(page, 0).getByText(STOPPED)).toHaveCount(0)
      }
      await settle(page)
      await page.keyboard.type('!')
      await expect(box).toHaveValue(`${typed}!`)
      expect(Math.abs((await drawn(page, 0).boundingBox())!.y - at)).toBeLessThanOrEqual(1)
    },
  )

/** Few words, no name that is used too often, and for minutes more work than a page has time for: no count foresees everything. */
const NOISE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000"><title>Noise</title><filter id="t" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="200"/>${'<feGaussianBlur stdDeviation="40"/>'.repeat(3)}</filter>${'<rect width="1000" height="1000" filter="url(#t)" opacity=".5"/>'.repeat(2500)}</svg>`
const SIMPLE = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><title>Simple</title><rect width="200" height="80" fill="teal"/></svg>' // prettier-ignore

inBrowsers('a drawing that takes for ever leaves Score as quick as it was', async (page) => {
  const answer = await openChat(page, { 'noise.svg': NOISE })
  await answer(['![Noise](noise.svg)', fence('svg', SIMPLE), 'That was all.'].join('\n\n'))
  await expect(reply(page).getByText('That was all.')).toBeVisible({ timeout: 20_000 })
  await expect(
    reply(page)
      .getByRole('img', { name: /^Drawing by .+ · Noise$/ })
      .locator('iframe'),
  ).toHaveCount(1)
  await page.evaluate(() => {
    const seen = { worst: 0 }
    let last = performance.now()
    setInterval(() => {
      seen.worst = Math.max(seen.worst, performance.now() - last)
      last = performance.now()
    }, 10)
    Object.assign(window, { seen })
  })
  const box = composerOf(page)
  await box.click()
  await page.keyboard.type(WORDS, { delay: 45 })
  await expect(box).toHaveValue(WORDS)
  await page.waitForTimeout(5000)
  const { worst } = await page.evaluate(
    () => (window as unknown as { seen: { worst: number } }).seen,
  )
  test
    .info()
    .annotations.push({ type: 'longest stop of Score', description: `${Math.round(worst)} ms` })
  console.log(`longest stop of Score: ${Math.round(worst)} ms`)
  expect(worst).toBeLessThan(1000)
  // The one after it is drawn all the same.
  await expect(painted(drawn(page, 0))).toBeVisible({ timeout: 40_000 })
})

inBrowsers('twenty drawings in a reply come at once, and nothing moves', async (page) => {
  const answer = await openChat(page)
  const many = Array.from({ length: 20 }, (_, n) =>
    n % 2
      ? fence('svg', SIMPLE.replace('Simple', `Simple ${n}`))
      : fence('mermaid', `flowchart LR\n  A${n}[Start ${n}] --> B${n}[End ${n}]`),
  )
  await answer([...many, 'That was all.'].join('\n\n'))
  await expect(reply(page).getByText('That was all.')).toBeVisible({ timeout: 30_000 })
  await expect(painted(drawn(page, 19))).toBeVisible({ timeout: 20_000 })
  const before = await places(page)
  const took: number[] = []
  for (let n = 19; n >= 0; n--) {
    const from = Date.now()
    await drawn(page, n).evaluate((one) => one.scrollIntoView({ block: 'center' }))
    await expect(painted(drawn(page, n))).toBeVisible({ timeout: 20_000 })
    took.push(Date.now() - from)
  }
  expect(await places(page)).toEqual(before)
  expect(await reply(page).locator('iframe').count()).toBeLessThanOrEqual(8)
  took.sort((a, b) => a - b)
  const description = `middle ${took[10]} ms, longest ${took[19]} ms`
  test.info().annotations.push({ type: 'until a drawing is seen', description })
  console.log(description)
  expect(took[10]).toBeLessThan(1000)
})

inBrowsers(
  'a drawing with fonts and pictures from the internet is drawn, and asks for nothing',
  async (page) => {
    const there = await outside()
    const code = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><title>Fonts</title><style>@import url('${there.url}/a.css?x=1&amp;y=2');</style><image href="${there.url}/b.png?x=1&amp;y=%20" width="9" height="9"/><rect width="200" height="80" fill="teal"/></svg>`
    const answer = await openChat(page)
    await answer([fence('svg', code), 'That was all.'].join('\n\n'))
    await expect(painted(drawn(page, 0))).toBeVisible({ timeout: 20_000 })
    await settle(page)
    expect(there.connections()).toBe(0)
    close(there)
  },
)

inBrowsers('Escape closes the large view, also after a press in the page', async (page) => {
  const answer = await openChat(page)
  await answer([page284(''), 'That was all.'].join('\n\n'))
  await expect(reply(page).getByText('That was all.')).toBeVisible({ timeout: 20_000 })
  await expect(drawn(page, 0).locator('iframe')).toHaveCount(1)
  const press = async (where: ReturnType<typeof drawn>) => {
    await expect(where.locator('iframe')).toHaveCount(1)
    await page.waitForTimeout(1000)
    const at = (await where.locator('iframe').boundingBox())!
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
  }
  // In the chat it does nothing.
  await press(drawn(page, 0))
  await page.keyboard.press('Escape')
  await settle(page)
  await expect(drawn(page, 0).locator('iframe')).toHaveCount(1)
  const open = drawn(page, 0).getByRole('button', name('Open larger'))
  await open.click()
  const large = page.getByRole('dialog', { name: /^Page by .+ · Climbs$/ })
  await press(large)
  await page.keyboard.press('Escape')
  await expect(large).toHaveCount(0)
  await expect(open).toBeFocused()
})
