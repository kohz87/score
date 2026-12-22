import { expect, test, type Page } from '@playwright/test'
import { at, roomJobs } from './bold-needs-you-helpers.ts'
import { openBoldRoomWith, type RoomRequest } from './bold-room-fixtures.ts'

// docs/bugs/v2.md: the shell's agent colours follow the shell's look, also when Search switched it away from the device's.

/** The lowest contrast of each palette agent's text on its tint and on the shell's grounds, as the browser resolves it. */
const worst = (page: Page) =>
  page.locator('.bold-shell').evaluate((shell) => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const luminance = (name: string) => {
      const value = getComputedStyle(shell).getPropertyValue(name).trim()
      if (!value) throw new Error(`${name} is not set`)
      canvas.fillStyle = value
      canvas.fillRect(0, 0, 1, 1)
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((channel) => {
        const c = channel / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    let lowest = 21
    for (const agent of ['violet', 'jade', 'saffron', 'coral'])
      for (const ground of [`--agent-${agent}-tint`, '--bg', '--panel', '--deep']) {
        const [low, high] = [luminance(`--agent-${agent}-text`), luminance(ground)].sort(
          (a, b) => a - b,
        )
        lowest = Math.min(lowest, (high! + 0.05) / (low! + 0.05))
      }
    return lowest
  })

/** Named, as a person would: the unfiltered list still grows and moves while the chats load. */
async function switchLook(page: Page, look: 'light' | 'dark') {
  await page.keyboard.press('Control+k')
  const search = page.getByRole('dialog', { name: 'Search and commands' })
  await search.getByRole('combobox', { name: 'Search or run a command' }).fill(`Switch to ${look}`)
  await search.getByRole('option', { name: `Switch to ${look}` }).click()
}

for (const scheme of ['light', 'dark'] as const)
  test.describe(`a ${scheme} device`, () => {
    test.use({ colorScheme: scheme })

    test('agent text reads at 4.5:1 or more before and after switching the look', async ({
      page,
    }) => {
      await page.goto('/b')
      const shell = page.locator('.bold-shell')
      await expect(shell).toHaveAttribute('data-look', scheme)
      expect(await worst(page)).toBeGreaterThanOrEqual(4.5)
      const other = scheme === 'light' ? 'dark' : 'light'
      await switchLook(page, other)
      await expect(shell).toHaveAttribute('data-look', other)
      expect(await worst(page)).toBeGreaterThanOrEqual(4.5)
    })
  })

// What the bug named: the author's name and the steps head of a real reply.
const reply = {
  id: 'reply',
  roomId: 'team-room',
  jobId: 'job-activity',
  author: { kind: 'agent', agentId: 'builder' },
  to: [],
  parts: [{ kind: 'tool', tool: 'terminal', args: 'pnpm lint', result: 'ok', status: 'ok' }],
  createdAt: at(10),
  streaming: false,
  refs: [],
}

/** The text's contrast against the shell's ground, from the colours the browser computed. */
const onGround = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const canvas = document
        .createElement('canvas')
        .getContext('2d', { willReadFrequently: true })!
      const luminance = (value: string) => {
        canvas.fillStyle = value
        canvas.fillRect(0, 0, 1, 1)
        const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((channel) => {
          const c = channel / 255
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
      }
      const ground = getComputedStyle(element.closest('.bold-shell')!).getPropertyValue('--bg')
      const [low, high] = [luminance(getComputedStyle(element).color), luminance(ground)].sort(
        (a, b) => a - b,
      )
      return (high! + 0.05) / (low! + 0.05)
    })

for (const scheme of ['light', 'dark'] as const)
  test.describe(`a ${scheme} device`, () => {
    test.use({ colorScheme: scheme })

    test('a reply’s author and steps head stay readable after switching the look', async ({
      page,
    }) => {
      await openBoldRoomWith(page, {
        jobs: roomJobs(),
        exchanges: [],
        approvals: [],
        handle: (request: RoomRequest) =>
          request.path === '/api/rooms/team-room/messages'
            ? { body: { asOfSeq: 12, items: [reply], nextCursor: null, jobId: null } }
            : undefined,
      })
      const texts = ['.chat-message-meta strong', '.chat-step-head b']
      for (const text of texts) expect(await onGround(page, text)).toBeGreaterThanOrEqual(4.5)
      const other = scheme === 'light' ? 'dark' : 'light'
      await switchLook(page, other)
      await expect(page.locator('.bold-shell')).toHaveAttribute('data-look', other)
      for (const text of texts) expect(await onGround(page, text)).toBeGreaterThanOrEqual(4.5)
    })
  })
