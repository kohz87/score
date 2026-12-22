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

/** The chat column inside its side room (`--col-x` at both edges), as it is on screen. */
const column = (page: Page) =>
  page.locator('.roomcol').evaluate((room) => {
    const side = parseFloat(getComputedStyle(room).getPropertyValue('--col-x'))
    return room.getBoundingClientRect().width - 2 * side
  })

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

/** A long conversation with one waiting approval near its end, and twelve steps for the Activity count. */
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
        : [
            { kind: 'text', text: `Update ${index}. ${'More words to take room. '.repeat(5)}` },
            ...(index < 12
              ? [{ kind: 'tool', tool: 'bash', args: 'pnpm test', result: null, status: 'ok' }]
              : []),
          ],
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
      [1100, false],
    ] as const) {
      test(`${wide}px: drag, keys and double-click set a width that is kept; full screen covers and ends`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: wide, height: 900 })
        await openRoom(page)
        const chats = page.getByRole('complementary', { name: 'Chats', exact: true })
        await expect(chats).toHaveCount(list ? 1 : 0)
        // The default, or the widest that leaves the chat column its 640px.
        const most = Number(await separator(page).getAttribute('aria-valuemax'))
        const usual = Math.min(460, most)
        expect(await width(page)).toBe(usual)

        await dragTo(page, 320)
        await expect.poll(() => width(page)).toBe(320)
        await page.reload()
        await expect.poll(() => width(page)).toBe(320)
        await separator(page).dblclick()
        await expect.poll(() => width(page)).toBe(usual)
        await separator(page).focus()
        await page.keyboard.press('ArrowRight')
        await expect.poll(() => width(page)).toBe(usual - 16)
        await page.keyboard.press('Home')
        await expect.poll(() => width(page)).toBe(300)
        // The narrowest panel still has each tab on one line.
        const activity = panel(page).getByRole('tab', { name: 'Activity 12' })
        expect(
          await activity.evaluate((tab) => {
            const words = document.createRange()
            words.selectNodeContents(tab)
            const bottoms = [...words.getClientRects()].map((r) => r.bottom)
            return Math.max(...bottoms) - Math.min(...bottoms)
          }),
        ).toBeLessThan(8)
        await page.keyboard.press('End')
        await expect.poll(() => width(page)).toBe(most)
        // The room never gets narrower than its own minimum, by key or by drag.
        expect(await column(page)).toBeGreaterThanOrEqual(639.5)
        await dragTo(page, wide)
        expect(await column(page)).toBeGreaterThanOrEqual(639.5)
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

        // So does Chats itself, though it goes to the address the person is on: the waiting card is there to answer.
        await expect(page.getByRole('article', { name: /May I install a package/ })).toBeAttached()
        await full(page).click()
        await expect(page.locator('.roomcol')).toBeHidden()
        const address = page.url()
        await rail.getByRole('button', { name: /^Chats/ }).click()
        await expect(page.locator('.roomcol')).toBeVisible()
        expect(page.url()).toBe(address)
        expect(await card(page)).toEqual(before)
      })
    }

    test('the chat column is never under 640px: without room for both, the panel opens over it', async ({
      page,
    }) => {
      await openRoom(page)
      for (const wide of [901, 1000, 1069, 1070, 1180, 1181, 1300, 1393, 1394, 2300]) {
        await page.setViewportSize({ width: wide, height: 800 })
        const opener = page.getByRole('button', { name: 'Results', exact: true })
        // One or the other, never neither: the separator beside the chat, or the head's button for the sheet.
        await expect(separator(page).or(opener)).toHaveCount(1)
        const beside = (wide >= 1070 && wide <= 1180) || wide >= 1394
        await expect(beside ? separator(page) : opener).toBeVisible()
        expect(await column(page), `${wide}px`).toBeGreaterThanOrEqual(639.5)
        if (!(await opener.isVisible())) continue
        await opener.click()
        await expect(panel(page)).toHaveAttribute('aria-modal', 'true')
        await expect(page.locator('.roomcol')).toHaveAttribute('inert', '')
        await page.keyboard.press('Escape')
        await expect(panel(page)).toBeHidden()
        await expect(opener).toBeFocused()
      }
    })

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

test('1440px: every tab shows its whole name, and Info’s headings start where their text does', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openRoom(page)
  const tabs = panel(page).getByRole('tablist')
  await expect(panel(page).getByRole('tab', { name: 'Activity 12' })).toBeVisible()
  expect(await tabs.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await panel(page).getByRole('tab', { name: 'Info' }).click()
  const left = (selector: string) =>
    panel(page)
      .locator(selector)
      .first()
      .evaluate((el) => {
        const words = document.createRange()
        words.selectNodeContents(el)
        return Math.round(words.getBoundingClientRect().left)
      })
  const text = await left('.bold-topic-info .bold-topic-title')
  expect(await left('.bold-topic-info .bold-info-toggle > span:not(.bold-info-caret)')).toBe(text)
  expect(await left('.bold-chat-knowledge')).toBe(text)
})

// Every width, in parts that run side by side: the sizes come from the real page, not from a model of it.
for (const [from, to] of [
  [901, 1315],
  [1316, 1730],
  [1731, 2145],
  [2146, 2560],
] as const)
  test(`${from} to ${to}px: at every width the chat column is at least 640px, however wide the panel was`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await page.addInitScript(() => localStorage.setItem('score.panel.width', '3000'))
    await page.setViewportSize({ width: from, height: 800 })
    await openRoom(page)
    const narrow: string[] = []
    for (let wide = from; wide <= to; wide++) {
      await page.setViewportSize({ width: wide, height: 800 })
      const found = await page.evaluate(
        () =>
          new Promise<number>((done) =>
            // Two frames: the first measures the new width, the second has it drawn.
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const room = document.querySelector('.roomcol')!
                const side = parseFloat(getComputedStyle(room).getPropertyValue('--col-x'))
                done(room.getBoundingClientRect().width - 2 * side)
              }),
            ),
          ),
      )
      if (found < 639.5) narrow.push(`${wide}px: ${found}`)
    }
    expect(narrow).toEqual([])
  })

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

for (const wide of [800, 1000])
  test(`${wide}px: a file opens over the Results sheet, and closing it goes back to its row`, async ({
    page,
  }) => {
    await pair(page)
    await page.setViewportSize({ width: wide, height: 900 })
    const team = (await (await page.request.get('/api/team-room')).json()) as {
      jobs: { id: string; title: string }[]
    }
    const job = team.jobs.find((item) => item.title === 'Activity feed')!
    await page.goto(`/b?job=${job.id}`)
    await page.getByRole('button', { name: 'Results', exact: true }).click()
    const row = panel(page).locator('[data-files-row="code:api/events.py"]')
    await row.click()
    const viewer = page.getByRole('dialog', { name: 'Workbench viewer' })
    const close = viewer.getByRole('button', { name: 'Close the viewer' })
    await expect(close).toBeFocused()
    // Nothing lies over it: a real click lands.
    await close.click()
    await expect(viewer).toHaveCount(0)
    await expect(row).toBeFocused()
  })

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 1440, height: 900 } })

  test('the separator takes a finger over 44px and covers no control of the chat or the panel', async ({
    page,
  }) => {
    await openRoom(page)
    await card(page)
    const box = (await separator(page).boundingBox())!
    const found = await page.evaluate(
      ({ x, y }) => {
        const handle = document.querySelector('.bold-panel-resizer')!
        const at = (px: number, py: number) => document.elementFromPoint(px, py) === handle
        const reach = Array.from({ length: 80 }, (_, i) => x - 40 + i).filter((px) => at(px, y))
        const covered = [
          ...document.querySelectorAll(
            '.roomcol :is(a, button, input, textarea, select), #bold-side-panel :is(a, button)',
          ),
        ].filter((control) => {
          const r = control.getBoundingClientRect()
          if (!r.width || r.top < 0 || r.bottom > innerHeight) return false
          const middle = r.top + r.height / 2
          return at(r.left + 1, middle) || at(r.right - 1, middle)
        })
        return { reach: reach.length, covered: covered.map((el) => el.outerHTML.slice(0, 120)) }
      },
      { x: box.x, y: box.y + box.height / 2 },
    )
    expect(found.reach).toBeGreaterThanOrEqual(44)
    expect(found.covered).toEqual([])
  })
})
