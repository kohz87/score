import { expect, test, type Page } from '@playwright/test'
import { makeDirectChat } from './bold-chat-helpers.ts'
import { pair } from './pair.ts'

// 3.7.0: the bold shell on tablets. Every tablet width has the desktop shell (the rail, RT.U1-1); portrait ones
// (744-834) have the side panel as a sheet (RT.U1-4) and must use the width. Touch screens have no hover, so nothing may
// be reachable only by hovering.
test.use({ reducedMotion: 'reduce' })

const sizes = [
  { name: '768x1024', width: 768, height: 1024 },
  { name: '820x1180', width: 820, height: 1180 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1180x820', width: 1180, height: 820 },
] as const

type Ready = (page: Page) => Promise<void>

const visible =
  (selector: string): Ready =>
  async (page) => {
    await expect(page.locator(selector).first()).toBeVisible({ timeout: 20_000 })
  }

const roomReady: Ready = async (page) => {
  await visible('.bold-room-composer')(page)
  await visible('.bold-topic-divider, .bold-empty-room, .bold-message')(page)
}

const usageReady: Ready = async (page) => {
  await visible('.usage-stats, [aria-label="Usage in numbers"]')(page)
  await expect(page.getByRole('status').filter({ hasText: /loading/i })).toHaveCount(0, {
    timeout: 15_000,
  })
}

const libraryReady: Ready = async (page) => {
  await visible('.bold-library-nav')(page)
  await visible('.bold-knowledge-row, .bold-library-empty-list')(page)
  await expect(page.getByText(/^Opening note/)).toHaveCount(0, { timeout: 15_000 })
}

const screenReady: Ready = async (page) => {
  await visible('.bold-screen-replay')(page)
  // The group of the front window has no box of its own: its window stands on the desktop.
  const shown = page.locator(
    '.bold-live-screen-img, .bold-desk-front .bold-desk-win, .bold-desk-line',
  )
  await expect(shown.filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 })
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const img = document.querySelector<HTMLImageElement>('.bold-live-screen-img')
          return img ? img.complete && img.naturalWidth > 0 : true
        }),
      { timeout: 15_000 },
    )
    .toBe(true)
}

const recipesReady: Ready = async (page) => {
  await visible('.bold-wfs')(page)
  await expect(page.locator('.bold-wfs-row').first()).toBeVisible({ timeout: 20_000 })
}

// 3.24.0: a portrait tablet opens a chat in its conversation; the job list screen (`?jobs=1`) is retired.
const roomPath = () => '/b?open=1'

const pages: { name: string; path: string; ready: Ready }[] = [
  { name: 'room', path: '/b?open=1', ready: roomReady },
  { name: 'chat', path: '/b?open=1', ready: visible('.bold-room-composer') },
  { name: 'dm', path: '/b?with=builder', ready: visible('.bold-room-composer.bold-dm-composer') },
  { name: 'team', path: '/b/agents', ready: visible('.bold-agentcard') },
  { name: 'agent', path: '/b/agents/builder', ready: visible('.bold-agent') },
  { name: 'recipes', path: '/b/recipes', ready: recipesReady },
  { name: 'settings', path: '/b/settings', ready: visible('.bold-settings-page') },
  { name: 'usage', path: '/b/reports', ready: usageReady },
  { name: 'screen', path: '/b/screen/builder', ready: screenReady },
  { name: 'library', path: '/b/knowledge', ready: libraryReady },
]

/** Other specs on the shared server can leave something that opens the phone's side sheet (a waiting question):
 * close it, so the room underneath is what gets measured. */
async function closeSheet(page: Page) {
  const toggle = page.getByRole('button', { name: 'Results', exact: true })
  // Beside the chat the head has no panel button: there is no sheet to close.
  if (page.viewportSize()!.width > 900 && !(await toggle.isVisible())) return
  if ((await toggle.getAttribute('aria-expanded')) === 'true') await page.keyboard.press('Escape')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
}

async function open(page: Page, path: string, ready: Ready) {
  await page.goto(path)
  await ready(page)
  await expect(page.getByText(/^Loading/).filter({ visible: true })).toHaveCount(0, {
    timeout: 15_000,
  })
  await page.evaluate(() => document.fonts.ready)
}

for (const size of sizes) {
  test.describe(`tablet ${size.name}`, () => {
    test.use({
      viewport: { width: size.width, height: size.height },
      hasTouch: true,
      isMobile: false,
    })

    test('touch: message actions are visible and targets are 44px', async ({ page }) => {
      await pair(page)
      await open(page, '/b?with=builder', visible('.bold-room-composer.bold-dm-composer'))
      expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true)
      await expect(
        page.locator('#bold-room-stream').getByRole('button', { name: 'Copy' }).first(),
      ).toBeVisible()
      await open(page, roomPath(), roomReady)
      // Landscape shows the room's messages: their actions must be there (no hover) to be measured.
      if (size.width >= 861)
        await expect(
          page.locator('.bold-acts .bold-act').filter({ visible: true }).first(),
        ).toBeVisible()
      for (const control of [
        page
          .locator('.bold-room-head, .bold-rail')
          .locator('.btn.sm, .icon-btn.sm, .chip, .bold-rail-item')
          .filter({ visible: true }),
        // The room's message actions (always shown without hover) are fingers' targets too.
        page.locator('.bold-acts .bold-act').filter({ visible: true }),
      ]) {
        for (const box of await control.evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect()
            return { label: el.textContent || el.getAttribute('aria-label'), h: r.height }
          }),
        ))
          if (box.h > 0) expect(box.h, String(box.label)).toBeGreaterThanOrEqual(43.5)
      }
    })

    test('layout uses the width', async ({ page }) => {
      await pair(page)
      const portrait = size.width <= 900
      await open(page, roomPath(), roomReady)
      // RT.U1-1: every tablet width has the rail; the bottom bar starts at 600px.
      await expect(page.locator('.bold-rail')).toBeVisible()
      await expect(page.locator('.bold-tabbar')).toHaveCount(0)
      if (portrait) {
        // The chat head's title, the conversation's first topic divider and the composer share a left edge; the head's tools, the
        // divider and the composer share a right edge.
        await closeSheet(page)
        await expect(page.locator('.bold-room-head')).toBeVisible()
        await expect(page.locator('.bold-topic-divider').first()).toBeVisible()
        await expect(page.locator('.bold-room-composer .chat-composer-box--room')).toBeVisible()
        const edges = await page.evaluate(() => {
          const rect = (sel: string) => document.querySelector(sel)!.getBoundingClientRect()
          const first = rect('#bold-room-stream .bold-topic-divider')
          const composer = rect('.bold-room-composer .chat-composer-box--room')
          return {
            headLeft: rect('.bold-room-head-main').left,
            cardLeft: first.left,
            composerLeft: composer.left,
            cardRight: first.right,
            composerRight: composer.right,
            toolsRight: rect('.bold-room-head > :last-child').right,
          }
        })
        expect(Math.abs(edges.headLeft - edges.cardLeft), 'title vs divider').toBeLessThanOrEqual(2)
        expect(
          Math.abs(edges.composerLeft - edges.cardLeft),
          'composer vs divider',
        ).toBeLessThanOrEqual(2)
        expect(
          Math.abs(edges.toolsRight - edges.cardRight),
          'tools vs divider',
        ).toBeLessThanOrEqual(2)
        expect(
          Math.abs(edges.composerRight - edges.cardRight),
          'composer right',
        ).toBeLessThanOrEqual(2)
        expect(edges.cardRight).toBeGreaterThanOrEqual(size.width - 24)

        // The one-to-one's messages and composer fill the sheet: the agent's glyph and the composer share a left edge,
        // the person's bubble, the composer and the header tools a right edge.
        // Own chat with a message of mine: the builder's "latest chat" is whatever other specs made last (maybe empty).
        const chat = await makeDirectChat(
          page,
          'builder',
          `Tablet layout ${size.name}`,
          'How wide is this tablet?',
        )
        await open(
          page,
          `/b?with=builder&chat=${chat.id}`,
          visible('.bold-room-composer.bold-dm-composer'),
        )
        await expect(page.locator('#bold-room-stream .chat-message--you').first()).toBeVisible()
        await expect(page.locator('#bold-room-stream .agent-glyph').first()).toBeVisible({
          timeout: 30_000,
        })
        const dm = await page.evaluate(() => {
          const rect = (el: Element | null) => el!.getBoundingClientRect()
          const you = document.querySelector(
            '#bold-room-stream .chat-message--you .chat-bubble, #bold-room-stream .chat-message--you',
          )
          return {
            glyphLeft: rect(document.querySelector('#bold-room-stream .agent-glyph')).left,
            composerLeft: rect(document.querySelector('.bold-dm-composer .chat-composer-box--room'))
              .left,
            composerRight: rect(
              document.querySelector('.bold-dm-composer .chat-composer-box--room'),
            ).right,
            bubbleRight: rect(you).right,
            toolsRight: rect(document.querySelector('.bold-room-head > :last-child')).right,
          }
        })
        expect(Math.abs(dm.glyphLeft - dm.composerLeft), 'glyph vs composer').toBeLessThanOrEqual(2)
        expect(
          Math.abs(dm.bubbleRight - dm.composerRight),
          'bubble vs composer',
        ).toBeLessThanOrEqual(2)
        expect(
          Math.abs(dm.toolsRight - dm.composerRight),
          'header tools vs composer',
        ).toBeLessThanOrEqual(2)

        // Usage numbers sit two to a row.
        await open(page, '/b/reports', usageReady)
        const cards = await page
          .locator('.usage-stats > *')
          .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
        expect(new Set(cards).size, 'two cards per row').toBe(Math.ceil(cards.length / 2))
      }
    })

    test('no page scrolls sideways; screenshots', async ({ page }, testInfo) => {
      await pair(page)
      for (const where of pages) {
        await open(page, where.name === 'room' ? roomPath() : where.path, where.ready)
        const extra = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        )
        expect(extra, `${where.name} at ${size.name}`).toBeLessThanOrEqual(1)
        await page.screenshot({ path: testInfo.outputPath(`${size.name}-${where.name}.png`) })
      }
    })
  })
}

// A long team name and a big team (the full test run adds a dozen agents) used to squeeze the room title on a portrait
// tablet. The head (RT.U1-4) keeps its title (a long name clips inside it), its chips (they wrap) and its tools, and the
// page never scrolls sideways.
test('a big team and a long name never push the chat head past the screen on a portrait tablet', async ({
  page,
}) => {
  await pair(page)
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.route(/\/api\/team-room(\?.*)?$/, async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { room: { name: string } }
    await route.fulfill({
      response,
      json: {
        ...body,
        room: { ...body.room, name: 'The platform and release engineering team room' },
      },
    })
  })
  await page.route(/\/api\/agents(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const body = (await response.json()) as { items: { id: string; name: string }[] }
    const extra = Array.from({ length: 12 }, (_, i) => ({
      ...body.items[0]!,
      id: `extra-${i}`,
      name: `extra-${i}`,
    }))
    await route.fulfill({ response, json: { ...body, items: [...body.items, ...extra] } })
  })
  await open(page, roomPath(), roomReady)
  await closeSheet(page)
  await expect(page.locator('.bold-room-head')).toBeVisible()
  await expect(page.locator('[data-phone-chat-title]')).toContainText('The platform')
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0)
  const info = await page.getByRole('button', { name: 'Results', exact: true }).boundingBox()
  expect(info!.x + info!.width).toBeLessThanOrEqual(768)
  const head = (await page.locator('.bold-room-head').boundingBox())!
  const title = await page.locator('[data-phone-chat-title]').boundingBox()
  expect(title!.x).toBeGreaterThanOrEqual(head.x)
  expect(title!.x + title!.width).toBeLessThanOrEqual(head.x + head.width)
  // Neither box lies on the other.
  const apart =
    title!.x + title!.width <= info!.x ||
    info!.x + info!.width <= title!.x ||
    title!.y + title!.height <= info!.y ||
    info!.y + info!.height <= title!.y
  expect(apart).toBe(true)
})
