import { expect, test, type Locator, type Page } from '@playwright/test'
import { approval } from './bold-needs-you-helpers.ts'
import { openBoldRoomWith } from './bold-room-fixtures.ts'
import { pair } from './pair.ts'

// RT.U1-9 second round: what the lead saw in the pictures, measured (docs/bugs/v2.md).
test.use({ reducedMotion: 'reduce' })

const heights = (rows: Locator) =>
  rows.evaluateAll((tiles) => tiles.map((tile) => Math.round(tile.getBoundingClientRect().height)))

async function openAgent(page: Page) {
  await page.goto('/b/agents/builder')
  await expect(page.getByRole('button', { name: 'Change where it works' })).toBeVisible()
  await expect(page.getByText(/^(Loading|Reading)/)).toHaveCount(0, { timeout: 15_000 })
}

for (const scheme of ['dark', 'light'] as const)
  test.describe(scheme, () => {
    test.use({ colorScheme: scheme })

    test('the agent page: every control on a tile has a surface of its own, on the edge of the words above it', async ({
      page,
    }) => {
      await pair(page)
      await page.setViewportSize({ width: 1440, height: 1000 })
      await openAgent(page)
      const found = await page.evaluate(() =>
        [...document.querySelectorAll('.bold-agent-tile')].flatMap((tile) =>
          [...tile.querySelectorAll(':scope > .btn, .field, form .btn')].map((control) => ({
            name: control.textContent || control.id,
            same:
              getComputedStyle(control).backgroundColor === getComputedStyle(tile).backgroundColor,
            clear: getComputedStyle(control).backgroundColor === 'rgba(0, 0, 0, 0)',
            off: control.matches('form .btn')
              ? 0
              : Math.abs(
                  control.getBoundingClientRect().left -
                    tile.querySelector('h3')!.getBoundingClientRect().left,
                ),
          })),
        ),
      )
      expect(found.length).toBeGreaterThanOrEqual(6)
      for (const { name, same, clear, off } of found) {
        expect(same || clear, `${name} has a surface`).toBe(false)
        expect(off, `${name} starts at the words' edge`).toBeLessThanOrEqual(1)
      }
    })
  })

test('the agent page: the tiles of a row are equally high, and the two Tools columns end together', async ({
  page,
}) => {
  await pair(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await openAgent(page)
  const safety = await heights(page.locator('#agent-safety .bold-agent-tile'))
  expect(safety).toHaveLength(4)
  expect(safety[0]).toBe(safety[1])
  expect(safety[2]).toBe(safety[3])
  for (const row of ['#agent-memory-skills .bold-agent-tile', '#agent-work .bold-agent-tile'])
    expect(new Set(await heights(page.locator(row))).size, row).toBe(1)
  expect(new Set(await heights(page.locator('.bold-agent-tools > *'))).size).toBe(1)
})

test('Start a job: one left edge for every heading, text and control', async ({ page }) => {
  await pair(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/b/tasks?start=job')
  const dialog = page.getByRole('dialog', { name: 'Start a job' })
  await expect(dialog.getByText('Agents allowed')).toBeVisible()
  await expect(dialog.getByLabel('Advisor')).toBeVisible()
  const found = await dialog.evaluate((box) => {
    const left = box.querySelector('h2')!.getBoundingClientRect().left
    const parts = [
      ...box.querySelectorAll(
        'legend, summary, .lab, .start-pick-note, .start-lead > :first-child',
      ),
    ].filter((part) => part.getBoundingClientRect().width > 0)
    const top = (text: string) =>
      Math.round(
        parts.find((part) => part.textContent!.trim() === text)!.getBoundingClientRect().top,
      )
    return {
      // The second and third column of a row begin elsewhere; everything in the first third begins on the edge.
      off: parts
        .map((part) => ({
          text: part.textContent!.slice(0, 30),
          x: part.getBoundingClientRect().left - left,
        }))
        .filter(({ x }) => Math.abs(x) > 1 && x < 100),
      count: parts.length,
      tops: ['When', 'Ask me before', 'Advisor'].map(top),
    }
  })
  expect(found.count).toBeGreaterThanOrEqual(8)
  expect(found.off).toEqual([])
  expect(Math.max(...found.tops) - Math.min(...found.tops)).toBeLessThanOrEqual(1)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the Customizer, the workflow editor and the replay give a finger 44px', async ({
    page,
  }) => {
    await pair(page)
    for (const [path, controls] of [
      ['/b/settings/look/customize', '.cz-seg-option'],
      ['/b/workflows/new', '.wf-inputs-editor button'],
      ['/b/screen/builder', '.bold-screen-more'],
    ] as const) {
      await page.goto(path)
      if (path.endsWith('/new')) await page.locator('.rl-card[data-kind="start"]').click()
      await expect(page.locator(controls).first()).toBeVisible({ timeout: 20_000 })
      for (const height of await heights(page.locator(controls).filter({ visible: true })))
        expect(height, controls).toBeGreaterThanOrEqual(44)
    }
    // The dot is 12px; what a finger hits is the box round it, on a track as high.
    const reach = await page
      .locator('.watch-marker')
      .first()
      .evaluate((mark) => {
        const area = getComputedStyle(mark, '::after')
        return {
          w: parseFloat(area.width),
          h: parseFloat(area.height),
          track: mark.parentElement!.offsetHeight,
        }
      })
    expect(reach.w).toBeGreaterThanOrEqual(44)
    expect(reach.h).toBeGreaterThanOrEqual(44)
    expect(reach.track).toBeGreaterThanOrEqual(44)
  })

  test('the agent page’s head: name and Edit on one line, the state over the width that is left', async ({
    page,
  }) => {
    await pair(page)
    await openAgent(page)
    const head = page.locator('.bold-agent-head')
    const middle = (part: Locator) =>
      part.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return r.top + r.height / 2
      })
    const name = await middle(head.getByRole('heading', { level: 1 }))
    const edit = await middle(head.getByRole('button', { name: 'Change name, role and look' }))
    expect(Math.abs(name - edit)).toBeLessThanOrEqual(3)
    // Beside the look, to the page's edge; a link in the sentence is a word of it, so it starts no line of its own.
    expect((await head.locator('.bold-agent-who').boundingBox())!.width).toBeGreaterThanOrEqual(290)
    for (const link of await head.locator('.bold-agent-state a').all())
      expect(await link.evaluate((el) => getComputedStyle(el).display)).toBe('inline')
  })
})

// The + menu's spec found it: with four cards waiting, an empty room on a phone drew its message box under the tab bar,
// and on a desktop below the window.
for (const size of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
])
  test(`${size.width}px: many waiting cards in an empty room leave the message box in view`, async ({
    page,
  }) => {
    await page.setViewportSize(size)
    await openBoldRoomWith(page, {
      jobs: [],
      exchanges: [],
      approvals: [1, 2, 3, 4].map((n) => approval(`approval-${n}`, `May I do step ${n}?`)),
      handle: (request) =>
        request.path === '/api/rooms/team-room/messages'
          ? { body: { asOfSeq: 12, items: [], nextCursor: null, jobId: null } }
          : undefined,
    })
    await expect(page.getByRole('article', { name: /May I do step 4/ })).toBeAttached()
    const box = page.locator('.chat-composer-box--room')
    await expect(box).toBeInViewport({ ratio: 1 })
    if (size.width === 390) {
      const tabs = (await page.locator('.bold-tabbar').boundingBox())!
      const own = (await box.boundingBox())!
      expect(own.y + own.height).toBeLessThanOrEqual(tabs.y)
    }
    // Every card can still be reached and answered: the last one scrolls into view, whole and on top.
    const allow = page
      .getByRole('article', { name: /May I do step 4/ })
      .getByRole('button', { name: 'Allow', exact: true })
    await allow.scrollIntoViewIfNeeded()
    await expect(allow).toBeInViewport({ ratio: 1 })
    await allow.click({ trial: true })
    await expect(box).toBeInViewport({ ratio: 1 })
  })

test('390px: the focus ring of a chat’s title stays off the line above it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openBoldRoomWith(page, {})
  const title = page.locator('.bold-room-head h1.roomtitle')
  await expect(title).toBeFocused()
  const ring = await title.evaluate((el) => {
    const style = getComputedStyle(el)
    const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
    const above = document.querySelector('.bold-room-kicker')!.getBoundingClientRect()
    return {
      drawn: el.matches(':focus-visible') && style.outlineStyle !== 'none',
      gap: el.getBoundingClientRect().top - reach - above.bottom,
    }
  })
  expect(ring.drawn).toBe(true)
  expect(ring.gap).toBeGreaterThanOrEqual(0)
})
