import { expect, test, type Page } from '@playwright/test'
import { makeDirectChat, makeRoom, say } from './bold-chat-helpers.ts'
import { pair } from './pair.ts'

// RT.U1-4: the chat list, the room head and the one 820px column, at the prototype's widths, dark and light.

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
  expect(box.width).toBeLessThanOrEqual(820.5)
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
  for (let i = 0; i < 40; i += 1) {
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

    test('1440px: a 236px list, and the messages and message box share both edges', async ({
      page,
    }) => {
      const room = await chatWithMessages(page)
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/b?room=${room.id}`)
      const list = page.getByRole('complementary', { name: 'Chats', exact: true })
      expect((await list.boundingBox())!.width).toBe(236)
      await expect(page.getByRole('combobox', { name: 'Chat', exact: true })).toHaveCount(0)
      await expectOneColumn(page)
      await expectReadableOwnMessage(page)
      // With room to spare the column stops at 820px, and stays one column.
      await page.setViewportSize({ width: 1920, height: 1000 })
      expect(Math.round(await expectOneColumn(page))).toBe(820)
      // Your own message is a right-aligned block no wider than 560px.
      const own = (await page
        .locator('.chat-message--you .chat-message-body')
        .first()
        .boundingBox())!
      expect(own.width).toBeLessThanOrEqual(560.5)
      const { box } = await edges(page)
      expect(Math.abs(own.x + own.width - box.right)).toBeLessThanOrEqual(1)
      await noSideScroll(page)
      await page.getByRole('searchbox', { name: 'Search chats' }).focus()
      await tabTo(page, 'New room')
      await tabTo(page, 'Chat info')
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

      // Arrow keys on the closed picker open the neighbouring chat, and the focus stays on it, through a switch between
      // a room and a direct chat too. (Other tests add chats meanwhile, so walk by kind, not by position.)
      await picker.focus()
      await expect(picker).toBeFocused()
      const walkTo = async (key: 'ArrowDown' | 'ArrowUp', kind: 'direct' | 'group') => {
        for (let i = 0; i < 60 && !(await picker.inputValue()).startsWith(`${kind}:`); i += 1) {
          const before = await picker.inputValue()
          await page.keyboard.press(key)
          await expect(picker).not.toHaveValue(before)
          await expect(picker).toBeFocused()
        }
        await expect(picker).toHaveValue(new RegExp(`^${kind}:`))
      }
      await walkTo('ArrowDown', 'direct')
      await expect(page).toHaveURL(/with=/)
      await walkTo('ArrowUp', 'group')
      await noSideScroll(page)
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
      await tabTo(page, 'Chat info')
      await page.keyboard.press('Enter')
      await expect(page.getByRole('complementary', { name: 'Side panel' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('button', { name: 'Chat info' })).toBeFocused()
    })
  })
}
