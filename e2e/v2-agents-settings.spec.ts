import { expect, test, type Page } from '@playwright/test'
import { pair } from './pair.ts'

// RT.U1-7: Agents and Settings in the v2 frame, at the prototype's three widths, dark and light, with reduced motion.

const sizes = [
  { width: 1440, height: 900 },
  { width: 1000, height: 800 },
  { width: 390, height: 844 },
] as const

async function open(page: Page, path: string, title: string) {
  await page.goto(path)
  const heading = page.getByRole('heading', { name: title, level: 1, exact: true })
  await expect(heading).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return heading
}

async function noSideScroll(page: Page, label: string) {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(extra, label).toBeLessThanOrEqual(0)
}

/** Where the title's text is centred: a title's box may be wider, never higher or lower. */
async function titleMiddle(page: Page, path: string, title: string) {
  const box = (await (await open(page, path, title)).boundingBox())!
  await noSideScroll(page, path)
  return box.y + box.height / 2
}

for (const scheme of ['dark', 'light'] as const) {
  for (const size of sizes) {
    test.describe(`${scheme} ${size.width}px`, () => {
      test.use({ viewport: size, colorScheme: scheme, reducedMotion: 'reduce' })

      test('cards keep their room, and the four titles stand at one height', async ({ page }) => {
        await pair(page)
        const agents = await titleMiddle(page, '/b/agents', 'Agents')
        const cards = page.locator('.bold-agentcard')
        await expect(cards.first()).toBeVisible()
        for (const card of await cards.all())
          expect((await card.boundingBox())!.width).toBeGreaterThanOrEqual(260)
        for (const [path, title] of [
          ['/b/settings', 'Settings'],
          ['/b/reports', 'Reports'],
          ['/b/tasks', 'Tasks'],
        ] as const)
          expect(Math.abs((await titleMiddle(page, path, title)) - agents), title).toBeLessThan(
            1.01,
          )
      })

      test('Settings: the content is at most 960px and centred beside its list', async ({
        page,
      }) => {
        await pair(page)
        await open(page, '/b/settings/connections', 'Settings')
        const at = await page.evaluate(() => {
          const box = (selector: string) =>
            document.querySelector(selector)!.getBoundingClientRect()
          const [list, content] = [box('.setnav'), box('.setmain')]
          return {
            width: content.width,
            left: content.left - list.right,
            right: document.documentElement.clientWidth - content.right,
            below: content.top - list.bottom,
          }
        })
        expect(at.width).toBeLessThanOrEqual(960)
        if (size.width > 900) expect(Math.abs(at.left - at.right)).toBeLessThanOrEqual(1)
        else expect(at.below).toBeGreaterThanOrEqual(0)
        for (const id of [
          'workspaces',
          'tools',
          'rules',
          'notifications',
          'look',
          'security',
          'devices',
          'advanced',
          'system',
        ]) {
          await open(page, `/b/settings/${id}`, 'Settings')
          await noSideScroll(page, id)
        }
      })

      test('Tab and Enter go through the section list, with the focus drawn', async ({ page }) => {
        await pair(page)
        await open(page, '/b/settings/connections', 'Settings')
        const list = page.getByRole('navigation', { name: 'Settings' })
        const buttons = list.getByRole('button')
        await expect(buttons).toHaveCount(10)
        await buttons.first().focus()
        for (const [index, id] of ['workspaces', 'tools', 'rules'].entries()) {
          await page.keyboard.press('Tab')
          const button = buttons.nth(index + 1)
          await expect(button).toBeFocused()
          const ring = await button.evaluate((el) => {
            const style = getComputedStyle(el)
            return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2
          })
          expect(ring, id).toBe(true)
          await page.keyboard.press('Enter')
          await expect(page).toHaveURL(new RegExp(`/b/settings/${id}$`))
          await expect(button).toHaveAttribute('aria-current', 'page')
          await expect(button).toBeFocused()
        }
      })

      test('old links land on their sections; the head’s words share a line', async ({ page }) => {
        await pair(page)
        for (const [hash, section] of [
          ['agent-skills', '#agent-memory-skills'],
          ['agent-routines', '#agent-work'],
        ] as const) {
          await page.goto('/b/agents')
          await open(page, `/b/agents/builder#${hash}`, 'builder')
          await expect(page.locator(section)).toBeInViewport()
        }
        await noSideScroll(page, 'agent')
        await expect(
          page.getByRole('heading', { name: 'Memory and skills', level: 2 }),
        ).toBeVisible()
      })
    })
  }
}

// SOUL.md is a file that only an agent on Hermes has.
test('a Persona edit saves and is there after a reload', { tag: '@hermes' }, async ({ page }) => {
  await pair(page)
  await open(page, '/b/agents/keeper', 'keeper')
  const text = page.getByRole('textbox', { name: 'SOUL.md contents' })
  const save = page.locator('#agent-personality').getByRole('button', { name: 'Save', exact: true })
  await expect(text).not.toHaveValue('')
  const before = await text.inputValue()
  try {
    await text.fill(`${before}\nKeeps every screen calm.\n`)
    await save.click()
    await expect(page.getByText('Saved SOUL.md.')).toBeVisible()
    await page.reload()
    await expect(text).toHaveValue(/Keeps every screen calm\./)
  } finally {
    // Other specs read the same agent.
    await text.fill(before)
    await save.click()
    await expect(page.getByText('Saved SOUL.md.')).toBeVisible()
  }
})

test.describe('a finger on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the pills, the reply’s Stop and the context meter in a chat are 44px high', async ({
    page,
  }) => {
    // The newest chat may have no reply yet that measured its context.
    await page.route('**/api/agents/*/sessions/*/context', (route) =>
      route.fulfill({
        json: {
          ...{ window: 200_000, used: 50_000, measuredAt: null, model: null, asOfSeq: 0 },
          ...{ source: 'provider_usage', parts: null, autoCompactAt: null, compactions: 0 },
        },
      }),
    )
    await pair(page)
    await page.goto('/b')
    const small = page.locator(
      '.bold-capsule-thread, .bold-capsule-aside-row .chip, .chat-stop-reply, .bold-context-meter',
    )
    await expect(page.locator('.bold-context-meter').first()).toBeVisible()
    for (const control of await small.all()) {
      const box = await control.boundingBox()
      if (box) expect(box.height).toBeGreaterThanOrEqual(44)
    }
  })

  const rows =
    'Connections: a row’s name keeps a line of its own, and every card’s title is one size'
  test(rows, { tag: '@hermes' }, async ({ page }) => {
    await pair(page)
    await open(page, '/b/settings/connections', 'Settings')
    await expect(page.locator('.bold-connect-name').first()).toBeVisible()
    for (const row of await page.locator('.bold-connect-row').all()) {
      const [line, name] = [
        await row.boundingBox(),
        await row.locator('.bold-connect-name').boundingBox(),
      ]
      expect(name!.width).toBeGreaterThan(line!.width * 0.8)
    }
    for (const [path, title] of [
      ['connections', 'Models in pickers'],
      ['system', 'Backups'],
    ] as const) {
      await open(page, `/b/settings/${path}`, 'Settings')
      await expect(page.getByRole('heading', { name: title })).toBeVisible()
      const sizes = await page
        .locator('.setmain :is(.card, .settings-card) :is(h2, h3)')
        .evaluateAll((titles) => titles.map((item) => getComputedStyle(item).fontSize))
      expect(new Set(sizes), path).toEqual(new Set(['16px']))
    }
  })

  test('the screen page: the way back and the title share one centre line, and so do the buttons', async ({
    page,
  }) => {
    await pair(page)
    await page.goto('/b/screen/builder')
    const head = page.locator('.bold-screen-head')
    await expect(head).toBeVisible()
    // In the font that stands in meanwhile, the title is wider and takes a line of its own.
    await page.evaluate(() => document.fonts.ready)
    // On a phone the buttons have a line of their own under the title.
    for (const [line, least] of [
      ['.bold-screen-back, h1', 2],
      ['.bold-screen-actions :is(.btn, .bold-agent-more-btn)', 3],
    ] as const) {
      const middles = await head.locator(line).evaluateAll((parts) =>
        parts.map((part) => {
          const box = part.getBoundingClientRect()
          return box.top + box.height / 2
        }),
      )
      expect(middles.length, line).toBeGreaterThanOrEqual(least)
      expect(Math.max(...middles) - Math.min(...middles), line).toBeLessThanOrEqual(1)
    }
  })
})
