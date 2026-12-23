import { expect, test } from '@playwright/test'
import { openBoldRoomWith } from './bold-room-fixtures.ts'
import { boldThemeIds, wearBuiltin } from './themes-bold-fixtures.ts'

// RT.U1-34: what a theme's protection gives the shell's own controls doesn't make them look like something else.
test.use({ reducedMotion: 'reduce' })

for (const id of boldThemeIds)
  for (const mode of ['light', 'dark'] as const)
    test(`under “${id}”, ${mode}: only the open page looks chosen in the bars, and the chat picker has its arrow`, async ({
      page,
    }) => {
      await page.addInitScript((value) => localStorage.setItem('score.theme', value), mode)
      for (const [width, bar] of [
        [1440, '.bold-rail'],
        [390, '.bold-tabbar'],
      ] as const) {
        await page.setViewportSize({ width, height: 844 })
        if (width === 1440)
          await openBoldRoomWith(
            page,
            {},
            async (frame) => void (await wearBuiltin(frame, id, mode)),
          )
        await expect(page.locator(`${bar} [aria-current="page"]`)).toBeVisible()
        await expect
          .poll(() =>
            page.locator(bar).evaluate((one) => {
              const clear = 'rgba(0, 0, 0, 0)'
              const ground = getComputedStyle(one).backgroundColor
              return [...one.querySelectorAll('button:not([aria-current], .word)')]
                .map((button) => [button.textContent, getComputedStyle(button).backgroundColor])
                .filter(([, fill]) => fill !== clear && fill !== ground)
            }),
          )
          .toEqual([])
      }
      // A select that draws no arrow of its own has the browser's.
      const picker = page.locator('.bold-chat-select')
      await expect(picker).toBeVisible()
      expect(
        await picker.evaluate((one) => {
          const { appearance, backgroundImage } = getComputedStyle(one)
          return appearance !== 'none' || backgroundImage !== 'none'
        }),
      ).toBe(true)
    })
