import { expect, test } from '@playwright/test'
import { pair } from './pair.ts'

// U1-35: on a page that fits the window the frame itself never scrolls. Labels for screen readers deep in a long list lie below it
// and made it scrollable; a focus or a jump to a line then moved the whole of Score up, and nothing brought it back.

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  test(`the frame stays where it is, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await pair(page)
    for (const path of ['/b', '/b/workflows', '/b/boards', '/b/code']) {
      await page.goto(path)
      const shell = page.locator('.bold-shell')
      await expect(shell).toBeVisible()
      await page.waitForTimeout(1000)
      const moved = await shell.evaluate(async (frame) => {
        if (getComputedStyle(frame).overflowY === 'visible') return 'the page scrolls'
        const deep = document.createElement('button')
        deep.style.cssText = 'position:absolute;top:2500px;width:1px;height:1px'
        frame.append(deep)
        deep.focus()
        deep.scrollIntoView()
        frame.scrollTop = 200
        for (let n = 0; n < 3; n += 1) await new Promise((done) => requestAnimationFrame(done))
        const at = [frame.scrollTop, Math.round(frame.getBoundingClientRect().top)]
        deep.remove()
        return at.join()
      })
      // On a phone some of them scroll as a page, as they should.
      if (width > 600 || moved !== 'the page scrolls') expect(moved, path).toBe('0,0')
    }
  })
