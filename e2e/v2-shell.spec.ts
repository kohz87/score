import { expect, test, type Page } from '@playwright/test'
import { frameAt } from './alignment-frame.ts'
import { openBoldRoom } from './bold-room-fixtures.ts'
import { pair } from './pair.ts'
import { openSearch, shellNav } from './shell.ts'
import { isOnTop } from './themes-decision.ts'
import { mockThemes } from './themes-fixtures.ts'
import { hostile } from './themes-safety-helpers.ts'

// RT.U1-1: the v2 shell at the prototype's three widths, dark and light: the icon rail, the phone bar with More, the
// page frame, and the keyboard (also with reduced motion).

const sizes = [
  { width: 1440, height: 900 },
  { width: 1000, height: 800 },
  { width: 390, height: 844 },
] as const

const titled = [
  { path: '/b/tasks', title: 'Tasks' },
  { path: '/b/workflows', title: 'Workflows' },
  { path: '/b/agents', title: 'Agents' },
  { path: '/b/screens', title: 'Screens' },
  { path: '/b/reports', title: 'Reports' },
  { path: '/b/connectors', title: 'Connectors' },
] as const

const phoneAt = (width: number) => width <= 600

/** The focused control's name, and whether the focus ring is drawn. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    const style = getComputedStyle(el)
    return {
      text: (el.textContent ?? '').replace(/\d+\+?$|!$/, ''),
      ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2,
    }
  })

async function tabsThrough(page: Page, first: string, names: string[]) {
  await page.locator(first).focus()
  for (const name of names) {
    await page.keyboard.press('Tab')
    expect(await focused(page)).toEqual({ text: name, ring: true })
  }
}

async function noSideScroll(page: Page, label: string) {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(extra, label).toBeLessThanOrEqual(0)
}

async function open(page: Page, path: string, title: string) {
  await page.goto(path)
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

async function geometry(page: Page, width: number) {
  const tops: number[] = []
  let tool = 0
  for (const where of titled) {
    await open(page, where.path, where.title)
    await expect(page.getByRole('banner')).toHaveCount(0)
    await noSideScroll(page, `${where.title} at ${width}`)
    const box = await page.getByRole('heading', { name: where.title, level: 1 }).boundingBox()
    // Workflows is a tool: its title stands in a low bar (owner, 2026-12-23).
    if (where.title === 'Workflows') tool = box!.y + box!.height / 2
    else tops.push(Math.round(box!.y))
  }
  expect(new Set(tops).size, `title tops at ${width}: ${tops.join(', ')}`).toBe(1)
  expect(tops[0]).toBe(frameAt(width).top)
  expect(Math.abs(tool - frameAt(width).tool.middle)).toBeLessThanOrEqual(1)
  if (phoneAt(width)) {
    await expect(page.locator('.bold-rail')).toHaveCount(0)
    const bar = await page.locator('.bold-tabbar').boundingBox()
    expect(Math.round(bar!.y + bar!.height)).toBe(page.viewportSize()!.height)
    for (const button of await page.locator('.bold-tabbar button:visible').all()) {
      const box = await button.boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      expect(box!.width).toBeGreaterThanOrEqual(44)
    }
    return
  }
  await expect(page.locator('.bold-tabbar')).toHaveCount(0)
  const rail = 76
  expect((await page.locator('.bold-rail').boundingBox())!.width).toBe(rail)
  for (const item of await page.locator('.bold-rail-item').all())
    expect((await item.boundingBox())!.width).toBe(rail - 8)
  // The frame grows with the window (alignment-frame.ts), centred in the space beside the rail.
  const frame = await page.locator('main.main').evaluate((main) => {
    const style = getComputedStyle(main)
    const left = parseFloat(style.paddingLeft)
    const right = parseFloat(style.paddingRight)
    return { content: main.clientWidth - left - right, left, right }
  })
  expect(Math.round(frame.content)).toBe(
    Math.round(frameAt(width).page.right - frameAt(width).page.left),
  )
  expect(frame.left).toBe(frame.right)
}

async function keyboard(page: Page, width: number) {
  await open(page, '/b/agents', 'Agents')
  if (!phoneAt(width)) {
    // The bell says its number and no word (RT.U1-30).
    await tabsThrough(page, '.bold-rail .word', [
      '',
      'Home',
      'Chats',
      'Tasks',
      'Workflows',
      'Code',
      'Knowledge',
      'Boards',
      'Apps',
      'Screens',
      'Agents',
      'Reports',
      'Connectors',
      'Settings',
    ])
    await shellNav(page).getByRole('button', { name: 'Tasks' }).focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/b\/tasks$/)
    await expect(shellNav(page).getByRole('button', { name: 'Tasks' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    return
  }
  await tabsThrough(page, '.bold-tabbar button >> nth=0', ['Tasks', '', 'Screens', 'More'])
  const more = shellNav(page).getByRole('button', { name: 'More' })
  const sheet = page.getByRole('dialog', { name: 'Go to' })
  await page.keyboard.press('Enter')
  await expect(sheet).toBeVisible()
  // Every destination is reachable inside the sheet, in reading order, with the ring drawn.
  const names = [
    'Close',
    'Home',
    'Chats',
    'Tasks',
    'Workflows',
    'Code',
    'Knowledge',
    'Boards',
    'Apps',
    'Screens',
    'Agents',
    'Reports',
    'Connectors',
    'Settings',
    'Search',
  ]
  await sheet.getByRole('button', { name: 'Close' }).focus()
  for (const name of names.slice(1)) {
    await page.keyboard.press('Tab')
    expect(await focused(page)).toEqual({ text: name, ring: true })
  }
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(more).toBeFocused()
  // Close and a pick hand focus back too: Search remembers More as where to return.
  await page.keyboard.press('Enter')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(more).toBeFocused()
  await openSearch(page)
  const search = page.getByRole('dialog', { name: 'Search and commands' })
  await expect(search).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)
  await expect(more).toBeFocused()
  await more.press('Enter')
  await sheet.getByRole('button', { name: 'Knowledge' }).press('Enter')
  await expect(page).toHaveURL(/\/b\/knowledge$/)
}

for (const scheme of ['dark', 'light'] as const) {
  for (const size of sizes) {
    test.describe(`${scheme} ${size.width}px`, () => {
      test.use({ viewport: size, colorScheme: scheme })

      test('rail or bar, titles at one height, no sideways scroll', async ({ page }) => {
        await pair(page)
        await geometry(page, size.width)
        await expect(page.locator('[data-ui="bold"]')).toHaveAttribute('data-look', scheme)
      })

      test('the keyboard reaches and opens every destination', async ({ page }) => {
        await pair(page)
        await keyboard(page, size.width)
      })
    })
  }
}

for (const size of sizes) {
  test.describe(`reduced motion ${size.width}px`, () => {
    test.use({ viewport: size, reducedMotion: 'reduce' })

    test('the same keyboard path works and nothing in the shell animates', async ({ page }) => {
      await pair(page)
      await keyboard(page, size.width)
      const running = await page
        .locator('.bold-rail, .bold-tabbar')
        .evaluate((nav) => nav.getAnimations({ subtree: true }).length)
      expect(running).toBe(0)
    })
  })
}

// Asking for the phone's side sheet at a desktop width used to set the flag that makes the rail inert, with no sheet to
// close: every rail item, Settings included, stopped answering until a reload.
for (const width of [1440, 1100] as const) {
  test.describe(`room at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } })

    test('asking for the side panel never leaves the rail dead', async ({ page }) => {
      await openBoldRoom(page)
      const dead = page.locator('.bold-rail[inert]')
      for (const query of ['jobs=1', 'jobs=open']) {
        await page.goto(`/b?${query}`)
        await expect(page).toHaveURL(/\/b$/)
        await expect(page.locator('#chat-info-topics')).toBeVisible()
        await expect(dead).toHaveCount(0)
      }
      // A fresh visit: a click before the last landing has rendered would leave the address unchanged for React.
      await page.goto('/b')
      await page.getByRole('button', { name: /^\+\d+ more$/ }).click()
      await expect(page).toHaveURL(/\/b$/)
      await expect(dead).toHaveCount(0)
      await shellNav(page).getByRole('button', { name: 'Settings' }).click()
      await expect(page).toHaveURL(/\/b\/settings$/)
    })
  })
}

// The rail is drawn and the side panel is a sheet: 601–860px, and 1000px, where the chat column leaves it too little room.
for (const width of [601, 700, 860, 1000] as const) {
  test.describe(`room at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } })

    test('the room sits between the rail and the edge, and the closed sheet frees the rail', async ({
      page,
    }) => {
      await openBoldRoom(page)
      const room = (await page.locator('.roomgrid.bold-chats').boundingBox())!
      expect(room.x).toBeGreaterThanOrEqual(76)
      expect(room.x + room.width).toBeLessThanOrEqual(width)
      await noSideScroll(page, `room at ${width}`)
      await page.goto('/b?jobs=1')
      await expect(page.locator('.bold-rail[inert]')).toHaveCount(1)
      // The sheet's Escape is listening once focus has moved into the sheet.
      await expect(page.locator('.bold-sidecol :focus')).toHaveCount(1)
      await page.keyboard.press('Escape')
      await expect(page.locator('.bold-rail[inert]')).toHaveCount(0)
      // Leaving the room with the sheet open (Back, or a pick in Search) frees the rail too.
      await page.goto('/b?jobs=1')
      await expect(page.locator('.bold-rail[inert]')).toHaveCount(1)
      await page.evaluate(() => {
        history.pushState({}, '', '/b/tasks')
        dispatchEvent(new PopStateEvent('popstate'))
      })
      await expect(page).toHaveURL(/\/b\/tasks$/)
      await expect(page.locator('.bold-rail[inert]')).toHaveCount(0)
    })
  })
}

// A phone on its side gets the rail, which doesn't fit: the items scroll, Settings (the way back from a custom look)
// stays on screen.
test.describe('a short window', () => {
  test.use({ viewport: { width: 844, height: 390 } })

  test('Settings is on screen and takes the click under a custom look', async ({ page }) => {
    await mockThemes(page, [hostile], { active: 'hostile', mode: 'dark' })
    await pair(page)
    await page.goto('/b/tasks')
    await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
    const settings = shellNav(page).getByRole('button', { name: 'Settings' })
    await expect(settings).toBeInViewport({ ratio: 1 })
    expect(await isOnTop(shellNav(page).getByRole('button', { name: 'Connectors' }))).toBe(true)
    await settings.click({ trial: true })
    const box = (await settings.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(390)
    await settings.click()
    await expect(page).toHaveURL(/\/b\/settings$/)
  })
})

test.describe('Search on a phone layout', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('Ctrl+K hands focus back to More, also when More was open', async ({ page }) => {
    await pair(page)
    await open(page, '/b/agents', 'Agents')
    const more = shellNav(page).getByRole('button', { name: 'More' })
    const sheet = page.getByRole('dialog', { name: 'Go to' })
    const search = page.getByRole('dialog', { name: 'Search and commands' })
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    for (const openMore of [false, true]) {
      if (openMore) await more.click()
      await page.keyboard.press('Control+k')
      await expect(search).toBeVisible()
      await expect(sheet).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(search).toHaveCount(0)
      await expect(more).toBeFocused()
    }
  })
})
