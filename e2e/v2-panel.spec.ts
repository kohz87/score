import { expect, test, type Page } from '@playwright/test'
import { makeDirectChat, showInfo } from './bold-chat-helpers.ts'
import { approval, at, roomJobs } from './bold-needs-you-helpers.ts'
import { openBoldRoomWith, type RoomRequest } from './bold-room-fixtures.ts'
import { pair } from './pair.ts'
import { mockThemes } from './themes-fixtures.ts'
import { hostile } from './themes-safety-helpers.ts'

// RT.U1-5: the panel's width, full screen that ends by itself, and the sheet on a phone.

test.use({ reducedMotion: 'reduce' })

const separator = (page: Page) => page.getByRole('separator', { name: 'Panel width' })
const panel = (page: Page) => page.getByRole('complementary', { name: 'Side panel' })
const width = async (page: Page) => Math.round((await panel(page).boundingBox())!.width)
const full = (page: Page) => page.getByRole('button', { name: 'Make the panel full screen' })
const back = (page: Page) => page.getByRole('button', { name: 'Back to the chat' })

/** Drags the separator until the pointer is `wide` px from the room's right edge, which is then the panel's width. */
async function dragTo(page: Page, wide: number) {
  const box = (await separator(page).boundingBox())!
  const row = (await page.locator('.roomgrid').boundingBox())!
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 3, y)
  await page.mouse.down()
  await page.mouse.move(row.x + row.width - wide, y, { steps: 5 })
  await page.mouse.up()
}

/** A long conversation with one waiting approval near its end. */
function messages() {
  return Array.from({ length: 30 }, (_, index) => ({
    id: `m-${index}`,
    roomId: 'team-room',
    jobId: 'job-activity',
    author: { kind: 'agent', agentId: 'builder' },
    to: [],
    parts:
      index === 27
        ? [{ kind: 'approval', approvalId: 'approval-package' }]
        : [{ kind: 'text', text: `Update ${index}. ${'More words to take room. '.repeat(5)}` }],
    createdAt: at(index + 1),
    streaming: false,
    refs: [],
  }))
}

async function openRoom(page: Page, safeLook = false) {
  await openBoldRoomWith(
    page,
    {
      jobs: roomJobs(),
      exchanges: [],
      approvals: [approval('approval-package', 'May I install a package?')],
      handle: (request: RoomRequest) =>
        request.method === 'GET' &&
        request.path === '/api/rooms/team-room/messages' &&
        request.search.get('all') === '1'
          ? {
              body: { asOfSeq: 12, items: messages().reverse(), nextCursor: null, jobId: null },
            }
          : undefined,
    },
    async (frame) => {
      if (safeLook) await mockThemes(frame, [hostile], { active: 'hostile', mode: 'dark' })
    },
  )
  await page.goto('/b')
  await expect(page.getByRole('article', { name: /May I install a package/ })).toBeAttached()
}

/** What the person sees of the waiting card: its words, its buttons and whether each button takes a click. */
async function card(page: Page) {
  const article = page.getByRole('article', { name: /May I install a package/ })
  const allow = article.getByRole('button').first()
  await allow.scrollIntoViewIfNeeded()
  await allow.click({ trial: true })
  return {
    text: await article.innerText(),
    buttons: await article.getByRole('button').allInnerTexts(),
  }
}

for (const scheme of ['dark', 'light'] as const) {
  test.describe(scheme, () => {
    test.use({ colorScheme: scheme })

    for (const [wide, list] of [
      [1440, true],
      [1000, false],
    ] as const) {
      test(`${wide}px: drag, keys and double-click set a width that is kept; full screen covers and ends`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: wide, height: 900 })
        await openRoom(page)
        const chats = page.getByRole('complementary', { name: 'Chats', exact: true })
        await expect(chats).toHaveCount(list ? 1 : 0)
        expect(await width(page)).toBe(460)

        await dragTo(page, 400)
        await expect.poll(() => width(page)).toBe(400)
        await page.reload()
        await expect.poll(() => width(page)).toBe(400)
        await separator(page).dblclick()
        await expect.poll(() => width(page)).toBe(460)
        await separator(page).focus()
        await page.keyboard.press('ArrowRight')
        await expect.poll(() => width(page)).toBe(444)
        await page.keyboard.press('Home')
        await expect.poll(() => width(page)).toBe(300)
        await page.keyboard.press('End')
        const most = Number(await separator(page).getAttribute('aria-valuemax'))
        await expect.poll(() => width(page)).toBe(most)
        // The room never gets narrower than its own minimum.
        expect((await page.locator('.roomcol').boundingBox())!.width).toBeGreaterThanOrEqual(319)
        await page.keyboard.press('Enter')

        const composer = page.getByRole('combobox', { name: /^Message/ })
        await composer.fill('half a thought')
        const before = await card(page)
        const stream = page.locator('.stream, #bold-room-stream').first()
        const scroller = () =>
          stream.evaluate((start) => {
            let el: Element | null = start
            while (el && el.scrollHeight <= el.clientHeight + 1) el = el.parentElement
            return el ? Math.round(el.scrollTop) : -1
          })
        await stream.hover()
        await page.mouse.wheel(0, -900)
        await page.waitForTimeout(200)
        const place = await scroller()
        expect(place).toBeGreaterThan(0)

        await full(page).focus()
        await page.keyboard.press('Enter')
        await expect(page.locator('.roomcol')).toBeHidden()
        if (list) await expect(page.locator('.bold-chat-list')).toBeHidden()
        await expect(separator(page)).toBeHidden()
        await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
        const row = (await page.locator('.roomgrid').boundingBox())!
        expect(Math.abs((await width(page)) - row.width)).toBeLessThanOrEqual(2)
        await expect(back(page)).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(page.locator('.roomcol')).toBeVisible()
        await expect(full(page)).toBeFocused()
        await expect(composer).toHaveValue('half a thought')
        await expect.poll(scroller).toBe(place)
        expect(await card(page)).toEqual(before)

        // Another rail item ends it: coming back, the chat is there.
        await full(page).click()
        const rail = page.getByRole('navigation', { name: 'Main' })
        await rail.getByRole('button', { name: /^Tasks/ }).click()
        await expect(page.locator('.roomcol')).toHaveCount(0)
        await rail.getByRole('button', { name: /^Chats/ }).click()
        await expect(page.locator('.roomcol')).toBeVisible()
      })
    }

    test('1440px: picking another chat and browser Back end full screen', async ({ page }) => {
      await pair(page)
      const first = await makeDirectChat(page, 'builder', `Panel one ${scheme}`, 'Hello.')
      const second = await makeDirectChat(page, 'builder', `Panel two ${scheme}`, 'Hello again.')
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/b?with=builder&chat=${first.id}`)
      await showInfo(page)
      await panel(page)
        .getByRole('button', { name: /^.?\s*Chats/ })
        .click()
      await full(page).click()
      await panel(page)
        .getByRole('link', { name: new RegExp(`Panel two ${scheme}`) })
        .click()
      await expect(page).toHaveURL(new RegExp(second.id))
      await expect(page.locator('.roomcol')).toBeVisible()

      await full(page).click()
      await expect(page.locator('.roomcol')).toBeHidden()
      await page.goBack()
      await expect(page.locator('.roomcol')).toBeVisible()
    })

    test('390px: the sheet opens from Results; Escape and Close give focus back', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await openRoom(page)
      const opener = page.getByRole('button', { name: 'Results', exact: true })
      await opener.click()
      await expect(panel(page)).toBeVisible()
      await expect(separator(page)).toHaveCount(0)
      await expect(full(page)).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(panel(page)).toBeHidden()
      await expect(opener).toBeFocused()
      await opener.click()
      await page.getByRole('button', { name: 'Close side panel' }).click()
      await expect(panel(page)).toBeHidden()
      await expect(opener).toBeFocused()
    })
  })
}

test('1440px, under a hostile look: the waiting approval is the same after full screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openRoom(page, true)
  const before = await card(page)
  await full(page).click()
  await expect(page.locator('.roomcol')).toBeHidden()
  await back(page).click()
  await expect(page.locator('.roomcol')).toBeVisible()
  expect(await card(page)).toEqual(before)
})

test('below 900px full screen becomes the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openRoom(page)
  await full(page).click()
  await expect(page.locator('.roomcol')).toBeHidden()
  await page.setViewportSize({ width: 800, height: 900 })
  await expect(panel(page)).toHaveAttribute('aria-modal', 'true')
  await expect(page.locator('.roomcol')).toHaveAttribute('inert', '')
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await expect(page.locator('.roomcol')).toBeVisible()
})
