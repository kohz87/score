import { expect, test, type Page } from '@playwright/test'
import { agentOf, testCard, TestBoard } from '../apps/web/src/bold/boards/board-test-server.ts'
import { releasePlan, serveBoards } from './boards-app.ts'
import { pair } from './pair.ts'

// RT.U3-15: how the bar of a board lies over it, on scripted boards: the ground without dots, no card covered for good, how it
// folds, and the finger.

test.use({ serviceWorkers: 'block' })

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const bar = (page: Page) => page.getByRole('region', { name: 'Ask an agent to draw' })
const field = (page: Page) => page.getByRole('textbox', { name: 'What to draw' })
const canvas = (page: Page) => page.locator('.board-canvas')
const shot = async (page: Page, name: string) => {
  if (process.env.BOARD_SHOTS)
    await page.screenshot({ path: `${process.env.BOARD_SHOTS}/${name}.png` })
}
async function open(page: Page, board: TestBoard, drawers = ['designer', 'builder']) {
  await pair(page)
  await serveBoards(page, [board], drawers)
  await page.goto('/b/boards')
  await expect(field(page)).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}
/** One card in the lower right corner of all that can be scrolled to. */
function farPlan() {
  const board = releasePlan()
  board.act({ type: 'add', item: testCard({ x: 1_300, y: 1_500, text: 'Last' }) }, agentOf('lead'))
  return board
}

for (const scheme of ['dark', 'light'] as const)
  for (const [width, height] of [
    [390, 844],
    [1000, 800],
    [1440, 900],
    [1920, 1080],
  ] as const)
    test.describe(`${scheme} ${width}px`, () => {
      const phone = width <= 600
      test.use({ viewport: { width, height }, colorScheme: scheme, hasTouch: phone })

      test('the bar covers no card for good, grows to six lines, and folds to one', async ({
        page,
      }) => {
        await open(page, farPlan())
        await shot(page, `full-${scheme}-${width}`)
        const ground = await canvas(page).evaluate((one) => getComputedStyle(one).backgroundImage)
        expect(ground).toBe('none')
        await canvas(page).evaluate((one) => one.scrollTo(one.scrollWidth, one.scrollHeight))
        const last = page.locator('[data-board-item]').filter({ hasText: 'Last' })
        const [card, over] = [(await last.boundingBox())!, (await bar(page).boundingBox())!]
        expect(card.y + card.height).toBeLessThan(over.y)
        // What the keyboard reaches comes into sight above the bar.
        await canvas(page).evaluate((one) => one.scrollTo(0, 0))
        await canvas(page).focus()
        await expect(async () => {
          await page.keyboard.press('Tab')
          await expect(last.and(page.locator('[data-selected]'))).toHaveCount(1, { timeout: 50 })
        }).toPass()
        const reached = (await last.boundingBox())!
        expect(reached.y + reached.height).toBeLessThan(over.y)
        await page.keyboard.press('Escape')

        const high = async () => (await field(page).boundingBox())!.height
        const one = await high()
        await field(page).fill('Two\nlines')
        const two = await high()
        expect(two).toBeGreaterThan(one + 15)
        await field(page).fill(Array.from({ length: 12 }, (_, at) => `Line ${at}`).join('\n'))
        expect(await high()).toBeLessThanOrEqual(one + 5 * (two - one) + 1)
        await shot(page, `typed-${scheme}-${width}`)
        const box = (await bar(page).boundingBox())!
        const stage = (await canvas(page).boundingBox())!
        expect(box.y).toBeGreaterThan(stage.y)

        if (phone)
          for (const each of await bar(page).locator('button').all()) {
            const size = (await each.boundingBox())!
            expect(size.height, (await each.getAttribute('aria-label')) ?? '').toBe(44)
            expect(size.width).toBeGreaterThanOrEqual(44)
          }
        // What opens from it stays inside the stage.
        for (const [name, menu, file] of [
          [/^Agent: /, page.locator('.board-bar-list'), 'agents'],
          [/on this board/, page.locator('.bold-me-menu'), 'models'],
        ] as const) {
          await button(page, name).click()
          await expect(menu).toBeVisible()
          await shot(page, `${file}-${scheme}-${width}`)
          const opened = (await menu.boundingBox())!
          expect(opened.y).toBeGreaterThanOrEqual(stage.y - 1)
          expect(opened.x).toBeGreaterThanOrEqual(stage.x)
          expect(opened.x + opened.width).toBeLessThanOrEqual(stage.x + stage.width)
          await page.keyboard.press('Escape')
          await expect(menu).toHaveCount(0)
        }
        await button(page, 'Fold the bar').click()
        await expect(field(page)).toHaveCount(0)
        expect((await bar(page).boundingBox())!.height).toBeLessThanOrEqual(46)
        await shot(page, `folded-${scheme}-${width}`)
        // Folded or not, the page is one screen.
        expect(
          await page.evaluate(() => {
            const { scrollHeight, clientHeight } = document.documentElement
            return scrollHeight - clientHeight
          }),
        ).toBe(0)
      })

      test('an empty board: its words and a new card lie above the bar', async ({ page }) => {
        await open(page, new TestBoard('empty', 'New plan'))
        await shot(page, `empty-${scheme}-${width}`)
        const over = (await bar(page).boundingBox())!
        const words = page.locator('.board-empty')
        const range = await words.evaluate((one) => {
          const text = document.createRange()
          text.selectNodeContents(one)
          const { bottom, left, right } = text.getBoundingClientRect()
          return { bottom, middle: (left + right) / 2 }
        })
        expect(range.bottom).toBeLessThan(over.y)
        // In the middle, as the bar (bug U3-15c).
        expect(range.middle).toBeCloseTo(over.x + over.width / 2, -1)
        await button(page, '+ Frame').click()
        await button(page, '+ Sticky').click()
        const note = (await page.locator('[data-board-item]').last().boundingBox())!
        expect(note.y + note.height).toBeLessThan(over.y + 1)
        await shot(page, `chosen-${scheme}-${width}`)
      })
    })

test('frames and arrows can be told from the plain ground in every theme', async ({ page }) => {
  test.setTimeout(120_000)
  const look = { active: 'score', mode: 'dark' }
  await page.route(/\/api\/themes$/, async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ json: { ...((await answer.json()) as object), ...look } })
  })
  await open(page, releasePlan())
  for (const active of ['score', 'paper', 'night', 'dense', 'harbour', 'ledger', 'studio'])
    for (const mode of ['dark', 'light'] as const) {
      Object.assign(look, { active, mode })
      await page.emulateMedia({ colorScheme: mode })
      await page.reload()
      await expect(field(page)).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await shot(page, `theme-${active}-${mode}`)
      const seen = await page.evaluate(() => {
        const paint = document.createElement('canvas').getContext('2d')!
        const bright = (colour: string) => {
          paint.fillStyle = colour
          paint.fillRect(0, 0, 1, 1)
          const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map((part) => {
            const at = part / 255
            return at <= 0.04045 ? at / 12.92 : ((at + 0.055) / 1.055) ** 2.4
          })
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
        }
        const of = (selector: string) => getComputedStyle(document.querySelector(selector)!)
        const against = (one: string, other: string) => {
          const [a, b] = [bright(one), bright(other)]
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        }
        const ground = of('.board-canvas').backgroundColor
        return {
          frame: against(of('.board-item[data-kind=frame]').borderTopColor, ground),
          arrow: against(of('.board-lines line').stroke, ground),
          image: of('.board-canvas').backgroundImage,
        }
      })
      const at = `${active}, ${mode}: ${JSON.stringify(seen)}`
      expect(seen.frame, at).toBeGreaterThan(3)
      expect(seen.arrow, at).toBeGreaterThan(3)
      expect(seen.image, at).toBe('none')
    }
})

test.describe('by finger', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('Enter makes a new line, the button asks, and the keyboard of a phone doesn’t cover the bar', async ({
    page,
  }) => {
    // The page has no keyboard of its own here: this is what a phone tells while one is up.
    await page.addInitScript(() => {
      const view = window.visualViewport!
      let covered = 0
      const height = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height')!
      Object.defineProperty(view, 'height', { get: () => height.get!.call(view) - covered })
      Object.assign(window, {
        keyboard(high: number) {
          covered = high
          view.dispatchEvent(new Event('resize'))
        },
      })
    })
    await open(page, releasePlan())
    await page.route(/\/api\/boards\/[^/]+\/chats$/, (route) =>
      route.fulfill({ status: 400, json: { error: { code: 'validation', message: 'Not now.' } } }),
    )
    await field(page).tap()
    await page.evaluate(() => (window as unknown as { keyboard(h: number): void }).keyboard(336))
    await expect
      .poll(async () => {
        const box = (await bar(page).boundingBox())!
        return box.y + box.height
      })
      .toBeLessThanOrEqual(844 - 336)
    await shot(page, 'keyboard-390')
    await field(page).press('a')
    await field(page).press('Enter')
    await field(page).press('b')
    await expect(field(page)).toHaveValue('a\nb')
    await button(page, /^Ask (designer|builder)$/).tap()
    await expect(page.getByRole('alert')).toHaveText('Not now.')
    await expect(field(page)).toHaveValue('a\nb')
    await page.evaluate(() => (window as unknown as { keyboard(h: number): void }).keyboard(0))
    await expect(page.locator('.bold-tabbar')).toBeVisible()
    const [box, pages] = [
      (await bar(page).boundingBox())!,
      (await page.locator('.bold-tabbar').boundingBox())!,
    ]
    expect(box.y + box.height).toBeLessThanOrEqual(pages.y)
  })
})
