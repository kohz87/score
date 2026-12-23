import { expect, test, type Locator, type Page } from '@playwright/test'
import { side } from './bold-recipes-helpers.ts'
import { fixtureNow } from './now-fixture.ts'
import { pair } from './pair.ts'
import { teamRoomFixtures } from './team-room-fixture.ts'
import { custom, drawn, dropped, wear } from './themes-consent-helpers.ts'
import { mockThemes, type Look, type MockTheme } from './themes-fixtures.ts'
import { okValidation, workflowFixtures } from './workflow-fixtures.ts'
import { visualFixtures, visualHello } from './visual-fixtures.ts'
import { watchApprovalFixture, watchFixture, watchOverviewFixture } from './watch-fixture.ts'

// 2.0.2 (decision 123): the kept classic pages open inside the new shell. Frozen fixtures, no live adapter.

test.use({ timezoneId: 'UTC', locale: 'en-GB' })

const fixtures: Record<string, unknown> = {
  ...visualFixtures,
  ...workflowFixtures,
  // No workflow repeats: each one in the list says "Manual".
  '/api/recipe-schedules': { items: [] },
  '/api/agents/builder/watch?limit=500': watchFixture,
  '/api/agents/builder/watch?limit=1': watchFixture,
  // 3.3.0: the Live screen card above the replay; the screen is off in this fixture.
  '/api/agents/builder/bot-screen': { state: 'off' },
  '/api/approvals?status=pending&agent=builder': {
    asOfSeq: 1,
    items: [watchApprovalFixture],
    nextCursor: null,
  },
  '/api/watch/overview': watchOverviewFixture,
  '/api/approvals?status=all': { asOfSeq: 1, items: [watchApprovalFixture], nextCursor: null },
}

const posts: string[] = []

test.beforeEach(async ({ page }, info) => {
  posts.length = 0
  // The Customizer test uses the real fake adapter: it reads and saves themes.
  if (info.title.includes('Customizer')) return
  await page.clock.setFixedTime(new Date(fixtureNow))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/stream') {
      await route.fulfill({
        contentType: 'text/event-stream',
        body: `event: stream.hello\ndata: ${JSON.stringify(visualHello)}\n\n`,
      })
      return
    }
    if (url.pathname === '/api/workflows/validate') {
      await route.fulfill({ json: okValidation })
      return
    }
    if (route.request().method() !== 'GET') {
      posts.push(url.pathname)
      await route.fulfill({ json: {} })
      return
    }
    url.searchParams.delete('tz')
    const fixture = fixtures[`${url.pathname}${url.search}`]
    if (fixture === undefined) {
      await route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'none' } } })
      return
    }
    await route.fulfill({ json: fixture })
  })
})

const sizes = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const

const frame = (page: Page) => page.locator('[data-ui="bold"] nav[aria-label="Main"]')
const inFrame = async (page: Page) => {
  await expect(frame(page)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.app-shell')).toHaveCount(0)
}
/** The chats' jobs, which the frozen fixtures leave out: `/b?run=` looks in every chat for the run's own first. */
const withTeamRoom = (page: Page) =>
  page.route('**/api/**', (route) => {
    const url = new URL(route.request().url())
    const fixture =
      teamRoomFixtures[`${url.pathname}${url.search}`] ??
      (/^\/api\/(rooms\/[^/]+\/jobs|team-rooms)$/.test(url.pathname)
        ? { asOfSeq: 1, items: [] }
        : undefined)
    return fixture === undefined ? route.fallback() : route.fulfill({ json: fixture })
  })
const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(1)

for (const size of sizes) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } })

    // RT.U1-10: the library of cards is gone. What a card said is now said in three places: the list on the left (every
    // workflow, how it starts, runs going), the head of the open workflow (its last run) and the Runs view (every run).
    test(`a workflow shows its last run, and the run opens, at ${size.name}`, async ({ page }) => {
      await withTeamRoom(page)
      await page.goto('/b/workflows')
      const row = side(page).getByRole('link', { name: /^Release notes/ })
      await expect(row).toContainText('1 run going', { timeout: 20_000 })
      await row.click()
      const editor = page.getByRole('region', { name: 'Workflow editor' })
      await expect(editor.getByRole('textbox', { name: 'Workflow name' })).toHaveValue(
        'Release notes',
      )
      await expect(editor.getByText('1 run', { exact: true })).toBeVisible()
      // 3.29.0: no run page any more; the link goes to `/b?run=`, which opens the run's chat or, for a run that belongs to
      // no chat, a read-only sheet (this one's).
      const last = editor.getByRole('link', { name: /last: Running/ })
      await expect(last).toHaveAttribute('href', '/b?run=brief-wfrun-1')
      await last.click()
      await expect(page).toHaveURL(/run=brief-wfrun-1$/)
      await expect(page.getByRole('dialog', { name: /^Run:/ })).toBeVisible()
    })

    test(`the Runs view lists the run and opens it at ${size.name}`, async ({ page }) => {
      await page.goto('/b/workflows/runs')
      await inFrame(page)
      const row = page.getByRole('table').getByRole('row', { name: /Release notes/ })
      // Its gate waits for the person, so the run says that instead of Running.
      await expect(row).toContainText('Needs you', { timeout: 20_000 })
      await noSideScroll(page)
      await expect(page).toHaveScreenshot(`bold-workflow-runs-${size.name}.png`, {
        animations: 'disabled',
        maxDiffPixelRatio: 0.01,
      })
      await withTeamRoom(page)
      await row.getByRole('link', { name: /^Open Release notes/ }).click()
      await expect(page).toHaveURL(/run=brief-wfrun-1$/)
      await expect(page.getByRole('dialog', { name: /^Run:/ })).toBeVisible()
    })

    test(`Workflows lists every workflow at ${size.name}`, async ({ page }) => {
      await page.goto('/b/workflows')
      await inFrame(page)
      const rows = side(page).getByRole('listitem')
      await expect(rows).toHaveText([
        /^Release notes.*Manual$/,
        /^Release checks \(draft\).*Manual$/,
        /^lead decides.*Built in$/,
      ])
      const editor = page.getByRole('region', { name: 'Workflow editor' })
      if (size.name === 'phone') {
        // A phone still lands on the list alone; a workflow opens on its own.
        await expect(editor).toHaveCount(0)
      } else {
        // "Landing on the library never opens an editor" is gone from the design on a desktop: the prototype stands the
        // first workflow beside the list. It is only opened, never changed.
        await expect(editor.locator('[data-node="draft"]')).toBeVisible()
        await expect(editor.getByText(/version 1$/)).toBeVisible()
        await expect(editor.getByText(/unsaved changes/)).toHaveCount(0)
      }
      await noSideScroll(page)
      await expect(page).toHaveScreenshot(`bold-workflows-${size.name}.png`, {
        animations: 'disabled',
        maxDiffPixelRatio: 0.01,
      })
      // Choosing one opens that workflow, under its own address.
      await side(page)
        .getByRole('link', { name: /^Release checks/ })
        .click()
      await expect(page).toHaveURL(/\/b\/workflows\/wf-draft$/)
      await expect(editor.getByRole('textbox', { name: 'Workflow name' })).toHaveValue(
        'Release checks (draft)',
      )
      await inFrame(page)
      expect(posts).toEqual([])
    })

    test(`the recipe editor opens under /b at ${size.name}`, async ({ page }) => {
      await page.goto('/b/workflows/wf-draft')
      await inFrame(page)
      await expect(page.locator('[data-node="build"]')).toBeVisible()
      await noSideScroll(page)
    })

    test(`Watch is the replay on the agent's screen at ${size.name}`, async ({ page }) => {
      await page.goto('/b/watch/builder')
      await expect(page).toHaveURL(/\/b\/screen\/builder$/)
      await inFrame(page)
      await expect(page.getByRole('heading', { name: 'builder’s desktop', level: 1 })).toBeVisible()
      // The approval is a decision surface: still visible and protected inside the frame.
      const approval = page.getByRole('group', { name: 'Approval needed' })
      await expect(approval).toContainText('npm install ws@8')
      await expect(page.getByText(/^The screen is off\./)).toBeVisible()
      await noSideScroll(page)
      await expect(page).toHaveScreenshot(`bold-screen-${size.name}.png`, {
        animations: 'disabled',
        maxDiffPixelRatio: 0.01,
      })
    })
  })
}

for (const size of sizes) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } })

    test(`the Customizer opens under /b from Look at ${size.name}`, async ({ page }) => {
      await pair(page)
      await page.goto('/b/settings/look')
      const open = page.getByRole('link', { name: 'Open the Customizer' })
      await expect(open).toBeVisible({ timeout: 20_000 })
      await open.click()
      await expect(page).toHaveURL(/\/b\/settings\/look\/customize\/[^/]+$/)
      await inFrame(page)
      await expect(page.getByRole('heading', { name: 'Customize' })).toBeVisible()
      await noSideScroll(page)
      // Its Back link returns to Look inside /b.
      await page.locator('.cz-back').click()
      await expect(page).toHaveURL(/\/b\/settings\/look$/)
    })
  })
}

test('old classic paths on the new shell redirect to /b and keep the query', async ({ page }) => {
  await page.goto('/workflows')
  await expect(page).toHaveURL(/\/b\/workflows$/)
  await page.goto('/runs/brief-wfrun-1?x=1')
  // 3.22.0: a run opens on the Recipes page (the side panel's Runs mode is gone).
  await expect(page).toHaveURL(/\/b\/workflows\?x=1&run=brief-wfrun-1$/)
  await page.goto('/watch/builder?from=3')
  await expect(page).toHaveURL(/\/b\/screen\/builder\?from=3$/)
  await page.goto('/settings/look/customize/score')
  await expect(page).toHaveURL(/\/b\/settings\/look\/customize\/score$/)
})

// Decisions inside the frame (2.0.2 review): the classic cards and bars still work, and still answer to the server.
for (const size of sizes) {
  test.describe(`decisions ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } })

    test(`the watch bar decides an approval inside /b at ${size.name}`, async ({ page }) => {
      await page.goto('/b/screen/builder')
      await inFrame(page)
      await page
        .getByRole('group', { name: 'Approval needed' })
        .getByRole('button', { name: 'Approve' })
        .click()
      await expect.poll(() => posts).toContain(`/api/approvals/${watchApprovalFixture.id}/decision`)
    })

    test(`a run opens as its Graph and session log, read-only, at ${size.name}`, async ({
      page,
    }) => {
      // 3.29.0: the old run frame (Steps / Graph / Log tabs, All runs) is gone; /b/runs/<id> lands on `/b?run=`.
      await page.goto('/b/runs/brief-wfrun-1')
      await expect(page).toHaveURL(/run=brief-wfrun-1$/)
      const sheet = page.getByRole('dialog', { name: /^Run:/ })
      await expect(sheet.locator('[data-node="approve"]')).toBeVisible()
      await noSideScroll(page)
      await expect(sheet.getByRole('log', { name: 'Events' })).toBeVisible()
    })
    // 3.29.0: deciding a gate moved to the chat's needs-you cards (a run sheet is read-only); workflows.spec approves a
    // gate there on the real fake adapter.
  })
}

for (const look of ['light', 'dark'] as const) {
  test(`Workflows in the ${look} look`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('score.theme', value), look)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/b/workflows')
    await inFrame(page)
    await expect(page.locator('[data-ui="bold"]')).toHaveAttribute('data-look', look)
    await expect(side(page).getByRole('link', { name: /^Release notes/ })).toBeVisible()
    await expect(page.locator('[data-node="draft"]')).toBeVisible()
    await expect(page).toHaveScreenshot(`bold-workflows-${look}-look.png`, {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })
}

// A theme whose ink/card pair fails AA in both modes: the engine puts protected surfaces back on Score's own colours
// (data-contrast-fallback) and keeps the theme on. The framed classic pages carry the same data-protected surfaces.
const failing: MockTheme = {
  id: 'failing',
  name: 'Failing contrast',
  source: 'custom',
  manifest: {
    colors: {
      light: { ground: '#ffffff', card: '#ffffff', ink: '#eeeeee' },
      dark: { ground: '#000000', card: '#000000', ink: '#222222' },
    },
  },
}

/** WCAG AA of an element's text on the fill a person sees behind it (first opaque ancestor). */
async function expectAA(part: Locator) {
  await expect(part).toBeVisible()
  const ratio = await part.evaluate((element) => {
    const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number)
    const channel = (v: number) => {
      const c = v / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }
    const lum = ([r = 0, g = 0, b = 0]: number[]) =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    // Composite the translucent fills from the element outwards until an opaque one.
    const layers: number[][] = []
    for (let node: Element | null = element; node; node = node.parentElement) {
      const layer = parse(getComputedStyle(node).backgroundColor)
      const alpha = layer[3] ?? 1
      if (alpha > 0) layers.push(layer)
      if (alpha > 0.99) break
    }
    let fill = [255, 255, 255]
    for (const [r = 0, g = 0, b = 0, a = 1] of layers.reverse())
      fill = [r, g, b].map((v, k) => v * a + fill[k]! * (1 - a))
    const text = parse(getComputedStyle(element).color)
    const [hi, lo] = [lum(text), lum(fill)].sort((a, b) => b - a)
    return (hi! + 0.05) / (lo! + 0.05)
  })
  expect(ratio).toBeGreaterThanOrEqual(4.5)
}

async function expectGuardKeptTheme(page: Page) {
  await expect(page.locator('html')).toHaveAttribute('data-contrast-fallback', '')
  await custom(page)
  await expect(page.locator('.look-banner')).toHaveCount(0)
}

for (const mode of ['light', 'dark'] as const) {
  test(`a failing theme keeps Watch decisions protected and readable (${mode})`, async ({
    page,
  }) => {
    await page.addInitScript((value) => localStorage.setItem('score.theme', value), mode)
    const look: Look = { active: 'failing', mode }
    await mockThemes(page, [failing], look)
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.goto('/b/screen/builder')
    await inFrame(page)
    await expectGuardKeptTheme(page)
    const bar = page.getByRole('group', { name: 'Approval needed' })
    await expect(bar).toHaveAttribute('data-protected', /.+/)
    // Every word of the card, not only its sentence (RT.U1-16).
    await expectAA(bar.locator('.watch-approval__text'))
    await expectAA(bar.locator('.watch-approval__text code'))
    await expectAA(bar.locator('.bold-screen-asked > b'))
    await expectAA(bar.locator('.bold-screen-asked > span'))
    await expectAA(bar.getByRole('button', { name: 'Approve' }))
    await expectAA(bar.getByRole('button', { name: 'Deny' }))
  })
}

for (const mode of ['light', 'dark'] as const) {
  test(`a failing theme keeps bold Settings › Rules readable (${mode})`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('score.theme', value), mode)
    await mockThemes(page, [failing], { active: 'failing', mode })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/b/settings/rules')
    const card = page.locator('.bold-settings-page .rules-card[data-protected]')
    await expect(card).toBeVisible()
    await expectGuardKeptTheme(page)
    // Every visible element that draws text of its own, not just the heading.
    const texts = card.locator('h2, h3, p, li, label, legend, span, button, a, small')
    const count = await texts.count()
    let checked = 0
    for (let at = 0; at < count; at++) {
      const part = texts.nth(at)
      const own = await part.evaluate((element) =>
        [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim()),
      )
      if (!own || !(await part.isVisible())) continue
      await expectAA(part)
      checked++
    }
    expect(checked).toBeGreaterThan(5)
  })
}

// The Customizer's way back inside the bold frame, against the real fake adapter (its title says Customizer, so the
// fixture mocks above stay out of it).
test.describe('the Customizer way back inside /b', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a theme that fades the back link away is not allowed to (Customizer)', async ({ page }) => {
    test.setTimeout(90_000)
    await wear(
      page,
      '.chat-thread { box-shadow: 0 1px 2px rgb(0 0 0 / 12%); }\n.cz-back { opacity: 0; color: transparent; }',
    )
    await page.goto('/settings/look/customize')
    await expect(page).toHaveURL(/\/b\/settings\/look\/customize/)
    await expect(page.getByRole('heading', { name: 'Customize' })).toBeVisible()
    await custom(page)
    await drawn(page.locator('.cz-back'))
  })

  test('Ctrl+K opens Search with Reset look and it drops the theme (Customizer)', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await wear(page)
    await page.goto('/settings/look/customize')
    await expect(page.getByRole('heading', { name: 'Customize' })).toBeVisible()
    await custom(page)
    await page.keyboard.press('Control+k')
    const dialog = page.getByRole('dialog', { name: 'Search and commands' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('combobox', { name: 'Search or run a command' }).fill('reset look')
    await dialog.getByRole('option', { name: 'Reset look on this device' }).click()
    await dropped(page)
  })

  test('the safe-look banner shows inside the frame (Customizer)', async ({ page }) => {
    test.setTimeout(90_000)
    await wear(page)
    await page.goto('/b/settings/look/customize?look=safe')
    await expect(page.getByRole('heading', { name: 'Customize' })).toBeVisible()
    await expect(page.locator('.look-banner')).toContainText('Safe look')
    await expect(page.locator('html')).not.toHaveAttribute('data-look', 'custom')
  })

  test('leaving with unsaved changes asks first (Customizer)', async ({ page }) => {
    await pair(page)
    await page.goto('/b/settings/look/customize')
    await expect(page.getByRole('heading', { name: 'Customize' })).toBeVisible()
    await page.getByRole('tab', { name: 'Shape', exact: true }).click()
    await page
      .getByRole('radiogroup', { name: 'Shadows' })
      .getByRole('radio', { name: 'Flat' })
      .click()
    await page.locator('.cz-back').click()
    const dialog = page.getByRole('dialog', { name: 'Leave without saving?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Keep editing' }).click()
    await expect(page).toHaveURL(/customize/)
    await page.locator('.cz-back').click()
    await page.getByRole('button', { name: 'Leave and lose changes' }).click()
    await expect(page).toHaveURL(/\/b\/settings\/look$/)
  })
})

test('the old path keeps its #hash through the redirect', async ({ page }) => {
  await page.goto('/runs/brief-wfrun-1#step')
  await expect(page).toHaveURL(/\/b\/workflows\?run=brief-wfrun-1#step$/)
})
