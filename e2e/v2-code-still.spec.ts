import { expect, test } from '@playwright/test'
import { sampleCode } from '../apps/web/src/bold/code/code-test-server.ts'
import { serveCode } from './code-app.ts'
import { pair } from './pair.ts'

// U4-11k: under the bell the buttons of a question stay under somebody who scrolled to them, though cards above it load later.

test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  test(`"Refuse" stays where it is when cards above it come in late, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await page.clock.install({ time: '2026-12-23T08:00:00.000Z' })
    await pair(page)
    const { code, score } = sampleCode()
    await serveCode(page, code)
    const commits = Array.from({ length: 30 }, (_, at) => ({ id: `${at}`.padStart(40, 'b'), subject: 'x' })) // prettier-ignore
    code.asks.open(score, 'push', {
      ...{ address: 'https://git.example/team/score.git', addressIsNew: true, branch: 'main' },
      ...{ commits, files: 2, keys: [], searchedAll: true, largeFiles: false },
    })
    let free = () => {}
    const held = new Promise<void>((done) => (free = done))
    let late = 0
    await page.route(/\/api\/(?:approvals|questions|tasks)\b/, async (route) => {
      late += 1
      await held
      await route.fallback()
    })
    await page.goto('/b/needs-you')
    const refuse = page.locator('.code-ask').getByRole('button', { name: 'Refuse' })
    const list = page.locator('.bold-needs-list')
    const tall = () => list.evaluate((one) => one.firstElementChild!.getBoundingClientRect().height)
    /** Until two looks 300 ms apart find the same height; `each` runs at every look. */
    const settled = async (each = async () => {}) => {
      for (let last = -1, now = await tall(); last !== now; now = await tall()) {
        last = now
        await page.waitForTimeout(300)
        await each()
      }
    }
    await expect(refuse).toBeVisible()
    // The last of the cards that aren't held may come after a pause: until then there may be nothing to scroll.
    await expect
      .poll(() =>
        page.locator('.bold-needs-scroll').evaluate((one) => one.scrollHeight - one.clientHeight),
      )
      .toBeGreaterThan(100)
    await settled()
    await refuse.scrollIntoViewIfNeeded()
    // At the very top nothing is held: there a new card shows itself.
    expect(await page.locator('.bold-needs-scroll').evaluate((one) => one.scrollTop)).toBeGreaterThan(0) // prettier-ignore
    await expect(refuse).toBeInViewport({ ratio: 1 })
    // Whoever looks at it has had a frame to do so.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))) // prettier-ignore
    const heightBefore = await list.evaluate((one) => one.scrollHeight)
    const before = (await refuse.boundingBox())!.y
    free()
    await expect
      .poll(() => list.evaluate((one) => one.scrollHeight), { timeout: 15_000 })
      .toBeGreaterThan(heightBefore + 50)
    // More than one of them can come in, one after the other.
    await settled(async () =>
      expect(Math.abs((await refuse.boundingBox())!.y - before)).toBeLessThan(2),
    )
    expect(late).toBeGreaterThan(0)
    await expect(refuse).toBeInViewport({ ratio: 1 })
  })
