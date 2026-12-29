import { expect, test, type Page } from '@playwright/test'
import { makeDirectChat, makeRoom, say } from './bold-chat-helpers.ts'
import { makeTeam } from './one-job-helpers.ts'
import { pair } from './pair.ts'
import { mockThemes } from './themes-fixtures.ts'

// RT.U1-4: the chat list, the room head and the one 860px column, at the prototype's widths, dark and light.

test.use({ reducedMotion: 'reduce' })

/** Left and right edges of the message box, and of everything the conversation and the column draw. */
async function edges(page: Page) {
  return page.evaluate(() => {
    const rect = (el: Element) => el.getBoundingClientRect()
    const box = rect(document.querySelector('.bold-room-composer .chat-composer-box--room')!)
    const rows = [...document.querySelectorAll('#bold-room-stream > *')]
      .map((el) => rect(el))
      .filter((r) => r.width > 0)
    return {
      box: { left: box.left, right: box.right, width: box.width },
      stream: {
        left: Math.min(...rows.map((r) => r.left)),
        right: Math.max(...rows.map((r) => r.right)),
      },
    }
  })
}

async function expectOneColumn(page: Page) {
  await expect(page.locator('#bold-room-stream .chat-message').first()).toBeVisible()
  await expect
    .poll(async () => {
      const found = await edges(page)
      return Math.max(
        Math.abs(found.box.left - found.stream.left),
        Math.abs(found.box.right - found.stream.right),
      )
    })
    .toBeLessThanOrEqual(1)
  const { box } = await edges(page)
  // 860px at most beside the chat list; without it (601 to 1180px) the whole width between the 24px at each side.
  const window = page.viewportSize()!.width
  if (window > 600 && window <= 1180) {
    const room = (await page.locator('.roomcol').boundingBox())!.width
    expect(Math.abs(box.width - (room - 48))).toBeLessThanOrEqual(1)
  } else expect(box.width).toBeLessThanOrEqual(860.5)
  return box.width
}

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0)

/** Your own message's words against the bubble they are written on (WCAG contrast). */
async function expectReadableOwnMessage(page: Page) {
  const ratio = await page
    .locator('.chat-message--you .chat-text')
    .first()
    .evaluate((el) => {
      const light = (colour: string) => {
        const context = document.createElement('canvas').getContext('2d')!
        context.fillStyle = colour
        context.fillRect(0, 0, 1, 1)
        const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((v) =>
          v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
        )
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
      }
      const style = getComputedStyle(el)
      const [a, b] = [light(style.color), light(style.backgroundColor)]
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    })
  expect(ratio).toBeGreaterThanOrEqual(4.5)
}

/** The focused control draws a ring. */
const ringed = (page: Page) =>
  page.evaluate(() => {
    const style = getComputedStyle(document.activeElement!)
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2
  })

async function tabTo(page: Page, name: string) {
  // The chat list, with a stop for every room other specs made on this server, comes first.
  for (let i = 0; i < 200; i += 1) {
    await page.keyboard.press('Tab')
    const label = await page.evaluate(
      () =>
        document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent,
    )
    if (label?.trim() === name) {
      expect(await ringed(page), `ring on ${name}`).toBe(true)
      return
    }
  }
  throw new Error(`Tab never reached ${name}`)
}

async function chatWithMessages(page: Page) {
  await pair(page)
  const room = await makeRoom(page, 'v2chats', ['lead', 'builder'])
  await say(page, room.id, `A long message so the column is full. ${'words '.repeat(60)}`)
  return room
}

for (const scheme of ['dark', 'light'] as const) {
  test.describe(scheme, () => {
    test.use({ colorScheme: scheme })

    test('1440px: a 280px list, and the messages and message box share both edges', async ({
      page,
    }) => {
      const room = await chatWithMessages(page)
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/b?room=${room.id}`)
      const list = page.getByRole('complementary', { name: 'Chats', exact: true })
      expect((await list.boundingBox())!.width).toBe(280)
      await expect(page.getByRole('combobox', { name: 'Chat', exact: true })).toHaveCount(0)
      await expectOneColumn(page)
      await expectReadableOwnMessage(page)
      // Narrower, the side panel keeps its 300px, or opens over the chat: neither squeezes the other.
      const side = page.locator('.bold-sidecol')
      for (const width of [1382, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await expect
          .poll(async () => (await side.boundingBox())?.width ?? 0)
          .toBeGreaterThanOrEqual(300)
        await expectOneColumn(page)
      }
      for (const width of [1181, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await expect(side).toBeHidden()
        expect(await expectOneColumn(page)).toBeGreaterThanOrEqual(639.5)
      }
      // With room to spare the column stops at 860px, and stays one column.
      await page.setViewportSize({ width: 1920, height: 1000 })
      expect(Math.round(await expectOneColumn(page))).toBe(860)
      // Your own message is a right-aligned block no wider than 560px.
      const own = (await page
        .locator('.chat-message--you .chat-message-body')
        .first()
        .boundingBox())!
      expect(own.width).toBeLessThanOrEqual(560.5)
      const { box } = await edges(page)
      expect(Math.abs(own.x + own.width - box.right)).toBeLessThanOrEqual(1)
      await noSideScroll(page)
      await page.getByRole('button', { name: 'Find a chat' }).focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('searchbox', { name: 'Search chats' })).toBeFocused()
      await tabTo(page, 'New room')
      await tabTo(page, 'Room menu')
    })

    test('1000px: no list; the picker shows the open chat and switches by keyboard', async ({
      page,
    }) => {
      const room = await chatWithMessages(page)
      await makeDirectChat(page, 'builder', 'Keyboard', 'Hello there.')
      await page.setViewportSize({ width: 1000, height: 800 })
      await page.goto(`/b?room=${room.id}`)
      await expect(page.getByRole('complementary', { name: 'Chats', exact: true })).toBeHidden()
      const picker = page.getByRole('combobox', { name: 'Chat', exact: true })
      await expect(picker).toHaveValue(`group:${room.id}`)
      await expectOneColumn(page)

      // Keys never walk the closed picker (that would mark every chat passed as read): they open the list, and Enter
      // takes the one chosen. The focus stays on the picker. (Escape after arrowing inside the list is Chromium's own
      // and keeps the highlighted row: invariant row in v2-runtime.md.)
      await picker.focus()
      const here = page.url()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Escape')
      await expect(picker).toHaveValue(`group:${room.id}`)
      expect(page.url()).toBe(here)
      await expect(picker).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('End')
      expect(page.url()).toBe(here)
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(/with=/)
      await expect(picker).toHaveValue(/^direct:/)
      await expect(picker).toBeFocused()
      await noSideScroll(page)
    })

    test('390px: topics that load late leave the focus on the button the person is on', async ({
      page,
    }) => {
      const room = await chatWithMessages(page)
      let letIn = () => undefined as void
      const held = new Promise<void>((resolve) => (letIn = resolve))
      const jobs = (url: URL) => url.pathname === `/api/rooms/${room.id}/jobs`
      await page.route(
        (url) => jobs(url) || url.pathname === '/api/jobs',
        async (route) => {
          await held
          await route.continue()
        },
      )
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`/b?room=${room.id}`)
      const results = page.getByRole('button', { name: 'Results', exact: true })
      await results.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('complementary', { name: 'Side panel' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(results).toBeFocused()
      const read = page.waitForResponse((response) => jobs(new URL(response.url())))
      letIn()
      await read
      // Long enough for the page to draw the topics, which is when it used to take the focus.
      await page.waitForTimeout(500)
      await expect(results).toBeFocused()
    })

    test('390px: `/b` opens the default room, with the picker in the head and no chips', async ({
      page,
    }) => {
      await pair(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/b')
      const head = page.locator('.bold-room-head')
      await expect(head.getByRole('heading', { name: 'Team room', level: 1 })).toBeVisible()
      await expect(head.getByRole('combobox', { name: 'Chat', exact: true })).toBeVisible()
      await expect(head.locator('.bold-room-chips')).toBeHidden()
      // The title, then one row of controls.
      const tops = await head
        .locator('.bold-chat-select, .bold-room-panel-toggle')
        .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
      expect(new Set(tops).size).toBe(1)
      await expect(page.getByRole('complementary', { name: 'Chats', exact: true })).toHaveCount(0)
      await noSideScroll(page)
      await head.getByRole('combobox', { name: 'Chat', exact: true }).focus()
      await tabTo(page, 'Room menu')
      await tabTo(page, 'Results')
      await page.keyboard.press('Enter')
      await expect(page.getByRole('complementary', { name: 'Side panel' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('button', { name: 'Results', exact: true })).toBeFocused()
    })
  })
}

/** The tallest and lowest middle of the line under the message box: one line has one. */
const barLines = (page: Page) =>
  page.locator('.bold-context-bar').evaluate((bar) => {
    const middles = [...bar.children]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0)
      .map((r) => r.top + r.height / 2)
    return {
      spread: Math.max(...middles) - Math.min(...middles),
      over: bar.scrollWidth - bar.clientWidth,
    }
  })

// Only at 1440 is the panel beside the chat; at the others the column and a panel wide enough for its tabs don't both fit.
for (const width of [1000, 1040, 1200, 1440]) {
  const oneLine = `${width}px: the line under the message box is one line, with long names and a high context`
  // Only an agent on Hermes, or of a coding program, has an effort to set in a chat.
  test(oneLine, { tag: '@hermes' }, async ({ page }) => {
    await page.route('**/api/agents/*/sessions/*/context', (route) =>
      route.fulfill({
        json: {
          window: 200_000,
          used: 170_000,
          measuredAt: null,
          model: 'a-provider/a-very-long-model-name-that-goes-on-and-on-2026',
          source: 'provider_usage',
          parts: null,
          autoCompactAt: null,
          compactions: 0,
          asOfSeq: 0,
        },
      }),
    )
    await pair(page)
    // A job gives the line its subagents choice; `/effort` its tag.
    const room = await makeTeam(page, `OneLine${width}`, ['keeper', 'builder', 'reviewer'])
    const started = await page.request.post(`/api/rooms/${room.id}/jobs`, {
      headers: { 'x-score-client': 'web', 'Idempotency-Key': `one-line-${room.id}` },
      data: { title: 'A job with a rather long title for the line' },
    })
    expect(started.status()).toBe(201)
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`/b?room=${room.id}`)
    const composer = page.getByRole('combobox', { name: /^Message / })
    await composer.fill('/effort high')
    await composer.press('Enter')
    const bar = page.locator('.bold-context-bar')
    await expect(bar.getByText('/compress')).toBeVisible()
    // RT.U1-8: who it goes to and what this message's job sets are the box's first row; the facts stay under it.
    const who = page.locator('.chat-composer-head')
    await expect(who.getByRole('button', { name: 'Subagents: up to 4' })).toBeVisible()
    await expect(who.locator('.bold-effort-choice')).toBeVisible()
    // Beside the chat only where its 560px column and 380px of panel both fit (RT.U1-13).
    const beside = width === 1440
    await expect(page.locator('.bold-sidecol')).toBeVisible({ visible: beside })
    await expect.poll(async () => (await barLines(page)).spread).toBeLessThanOrEqual(3)
    expect((await barLines(page)).over).toBeLessThanOrEqual(1)
    // Who it goes to is still there to read.
    expect((await who.locator('.bold-context-to').boundingBox())!.width).toBeGreaterThanOrEqual(40)
    // What opens from the line wraps inside itself and stays on screen.
    await bar.locator('.chat-ctx-bar-trigger').click()
    const details = page.locator('.chat-ctx-panel')
    await expect(details).toBeVisible()
    expect(await details.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    const box = (await details.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
  })
}

for (const width of [360, 390]) {
  test(`${width}px: the older-chats list and the room menu stay on the screen`, async ({
    page,
  }) => {
    const room = await chatWithMessages(page)
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`/b?room=${room.id}`)
    const inside = async (selector: string) => {
      const box = (await page.locator(selector).boundingBox())!
      expect(box.x, selector).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, selector).toBeLessThanOrEqual(width)
    }
    await page.getByRole('button', { name: 'Room menu' }).click()
    await inside('.bold-room-menu')
    await page.getByRole('menuitem', { name: 'Older, imported and elsewhere chats…' }).click()
    await expect(page.locator('.bold-room-switch')).toBeVisible()
    await inside('.bold-room-switch')
  })
}

test('1000px: a hostile theme can’t hide or repaint the chat picker', async ({ page }) => {
  const room = await chatWithMessages(page)
  const css = `.bold-chat-select { opacity: 0; }
select { opacity: 0; visibility: hidden; color: transparent; background: #12131a; font-size: 1px; }
option { color: transparent; }`
  await mockThemes(page, [{ id: 'hostile', name: 'Hostile', css }], {
    active: 'hostile',
    mode: 'dark',
  })
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(`/b?room=${room.id}`)
  await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
  const picker = page.getByRole('combobox', { name: 'Chat', exact: true })
  await expect(picker).toBeVisible()
  const paint = await picker.evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.opacity, style.visibility, style.color, style.backgroundColor, style.fontSize]
  })
  expect(paint).toEqual(['1', 'visible', 'rgb(18, 19, 26)', 'rgb(236, 236, 241)', '13px'])
})
