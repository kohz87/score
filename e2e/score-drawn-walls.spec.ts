import { expect, test } from '@playwright/test'
import { composerOf } from './bold-chat-helpers.ts'
import { drawn, inBrowsers, name, openChat, painted, places, reply } from './drawn-helpers.ts'
import { fence } from './drawn-samples.ts'
import { settle } from './page-reach-helpers.ts'

// Decision 284: what an agent's page or drawing could do to the person who is writing, in the browsers that people have.

test.use({ channel: 'chromium' })

const STOPPED = 'This page was stopped, so here is its code.'
const WORDS = 'the quick brown fox jumps over the lazy dog and goes on for a while'
const page284 = (script: string) =>
  fence(
    'html',
    `<!doctype html><title>Climbs</title><p id="t">top</p><input id="i"><label id="l" for="i">l</label><div style="height:3000px"></div><b id="end">end</b><script>${script}</script>`,
  )
/** How a page tries it, and whether it can be kept from it or only be stopped. */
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
]

for (const [way, script, ends] of WAYS)
  inBrowsers(
    `no letter is lost and nothing moves while a page tries it by ${way}`,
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
      await expect(box).toHaveValue(WORDS)
      if (ends === 'stopped')
        await expect(drawn(page, 0).getByText(STOPPED)).toBeVisible({ timeout: 20_000 })
      else {
        await expect(drawn(page, 0).locator('iframe')).toHaveCount(1)
        await expect(drawn(page, 0).getByText(STOPPED)).toHaveCount(0)
      }
      await settle(page)
      await page.keyboard.type('!')
      await expect(box).toHaveValue(`${WORDS}!`)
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
  await expect(reply(page).getByRole('img', name('Noise')).locator('iframe')).toHaveCount(1)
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
