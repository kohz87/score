import { expect, test, type Browser, type Page } from '@playwright/test'
import { pair } from './pair.ts'
import { SCORE_PASSWORD, setScorePassword } from './score-worker.ts'

// RT.U5-1: Home in the server as it runs. Mouse, keyboard and finger each choose or reach somebody; work is passed on and its
// result comes back once, and a reload changes nothing of it.

test.describe.configure({ mode: 'serial' })

async function open(browser: Browser, address: string, phone = false) {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL!,
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: phone,
    reducedMotion: 'reduce',
  })
  await context.addInitScript(() => localStorage.setItem('score.bold.first-run.done', '1'))
  const first = await context.newPage()
  await pair(first, 'samples')
  await first.close()
  // A window of its own: the same address again in the first one would be a reload, which stays where it was.
  const page = await context.newPage()
  await page.goto(address)
  return page
}
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' })
const box = (page: Page) => page.getByRole('combobox', { name: 'Message lead' })
const to = (page: Page) => page.getByRole('button', { name: /^To / })
const card = (page: Page) => page.locator('.bold-home-work', { hasText: 'Queue examples' })
const back = (page: Page) => page.getByText(/^It came back: Queue examples/)

test('with the mouse: choose the main agent, pass work on, and its result comes back once', async ({
  browser,
}) => {
  const page = await open(browser, '/')
  await expect(page).toHaveURL(/\/b$/)
  await nav(page).getByRole('button', { name: 'Home', exact: true }).click()
  await page.getByRole('button', { name: 'Choose lead' }).click()
  await expect(page.getByRole('heading', { name: 'lead', level: 1 })).toBeVisible()
  await box(page).fill('Collect examples. [fake:give reviewer Queue examples]')
  await page.getByRole('button', { name: /^Send/ }).click()
  await expect(card(page)).toBeVisible()
  await expect(card(page)).toContainText('In review', { timeout: 30_000 })
  await expect(back(page)).toHaveCount(1, { timeout: 30_000 })
  // Opened again, Score begins here, and nothing is told a second time.
  await page.goto('/')
  await expect(page).toHaveURL(/\/b\/home$/)
  await expect(card(page)).toContainText('In review')
  await expect(back(page)).toHaveCount(1)
  await card(page).click()
  await expect(page).toHaveURL(/with=reviewer/)
  await page.context().close()
})

test('with the keyboard: a name in front reaches that agent, whose answer stands on Home', async ({
  browser,
}) => {
  const page = await open(browser, '/b')
  await expect(page).toHaveURL(/\/b\/home$/)
  await box(page).focus()
  await page.keyboard.type('@reviewer Is the release ready?')
  await expect(to(page)).toHaveText(/To reviewer/)
  await page.keyboard.press('Enter')
  const sent = page.getByRole('region', { name: 'You and reviewer, in your own chat' })
  await expect(sent).toContainText('Is the release ready?')
  await expect(sent).not.toContainText('@reviewer')
  await expect(sent).toContainText('The work is ready for the next step.', { timeout: 30_000 })
  await expect(to(page)).toHaveText(/To lead/)
  // The menu, from its button and back to it.
  await to(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'lead' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(to(page)).toBeFocused()
  await page.context().close()
})

const waiting = (page: Page, title: string) =>
  page.locator('.bold-home-ask', { hasText: title }).filter({ hasText: 'Waits for you' })
const work = (page: Page, title: string) => page.locator('.bold-home-work', { hasText: title })
const rule = (page: Page, kind: string, name: string) =>
  page.getByRole('group', { name: kind }).getByRole('button', { name, exact: true })
const chosen = (page: Page, kind: string, name: string) =>
  expect(rule(page, kind, name)).toHaveAttribute('aria-pressed', 'true')

test('Rules with the mouse: "Ask me" makes given work wait for the person, "Never" gives none out', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const page = await open(browser, '/b/home')
  const give = 'Give work to other agents'
  const set = async (name: string) => {
    await page.getByRole('link', { name: 'What it may do' }).click()
    await expect(page.getByRole('region', { name: 'What lead may do' })).toBeVisible()
    await rule(page, give, name).click()
    await chosen(page, give, name)
    await nav(page).getByRole('button', { name: 'Home', exact: true }).click()
  }
  await set('Ask me')
  await box(page).fill('[fake:give reviewer Count the boats]')
  await page.getByRole('button', { name: /^Send/ }).click()
  const ask = waiting(page, 'Count the boats')
  await expect(ask).toContainText('Your rules say to ask you', { timeout: 30_000 })
  await ask.getByRole('button', { name: /^Start / }).click()
  await expect(work(page, 'Count the boats')).toContainText('In review', { timeout: 30_000 })
  await set('Never')
  await box(page).fill('[fake:give reviewer Paint the boats]')
  await page.getByRole('button', { name: /^Send/ }).click()
  await expect(page.getByText(/^I could not give it out: .*rule/)).toBeVisible({ timeout: 30_000 })
  await page.reload()
  await expect(box(page)).toBeVisible()
  await expect(work(page, 'Paint the boats')).toHaveCount(0)
  await expect(waiting(page, 'Paint the boats')).toHaveCount(0)
  await set('Do it')
  await page.context().close()
})

test('Rules with the keyboard: what reaches others takes the password, and a second window shows it', async ({
  browser,
}) => {
  const page = await open(browser, '/b/settings/rules')
  await setScorePassword(page)
  const second = await page.context().newPage()
  await second.goto('/b/settings/rules')
  const send = 'Send mail or a message'
  await chosen(page, send, 'Ask me')
  await rule(page, send, 'Do it').focus()
  await page.keyboard.press('Enter')
  const password = page.getByLabel('Security password')
  await expect(password).toBeFocused()
  for (const typed of ['not-the-password', SCORE_PASSWORD]) {
    await chosen(page, send, 'Ask me')
    await password.focus()
    await page.keyboard.type(typed)
    await page.keyboard.press('Enter')
    if (typed !== SCORE_PASSWORD)
      await expect(page.locator('.bold-main-rules [role="alert"]')).toBeVisible()
  }
  for (const window of [page, second]) await chosen(window, send, 'Do it')
  await expect(password).toHaveCount(0)
  await expect(rule(page, send, 'Do it')).toBeFocused()
  // Stricter again takes none.
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  for (const window of [page, second]) await chosen(window, send, 'Ask me')
  await page.context().close()
})

test('Rules with a finger: every choice is big enough, and the page stays in the screen', async ({
  browser,
}) => {
  const page = await open(browser, '/b/home', true)
  await page.getByRole('link', { name: 'What it may do' }).tap()
  const publish = 'Push or publish'
  const choices = (await page.getByRole('group', { name: publish }).boundingBox())!
  expect(choices.height).toBeGreaterThanOrEqual(44)
  expect(choices.width / 3).toBeGreaterThanOrEqual(44)
  await rule(page, publish, 'Never').tap()
  await chosen(page, publish, 'Never')
  await page.reload()
  await chosen(page, publish, 'Never')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await page.context().close()
})

/** The chat reads the web once: from then on nothing that the main agent gives out starts by itself. */
async function search(page: Page) {
  await setScorePassword(page)
  const ask = async (method: 'post' | 'put', url: string, data: object) => {
    const headers = { 'x-score-client': 'web' }
    const response = await page.request[method](`/api/model-providers${url}`, { headers, data })
    expect(response.ok(), await response.text()).toBe(true)
  }
  await ask('post', '', {
    ...{ id: 'searches', kind: 'anthropic', label: 'Anthropic', local: false, pricing: 'person' },
    baseUrl: 'https://api.anthropic.com/v1',
  })
  const readers = await page.request.get('/api/model-providers/key-readers')
  const { items } = (await readers.json()) as { items: { agentId: string }[] }
  const acceptReaders = items.map(({ agentId }) => agentId)
  await ask('put', '/searches/key', {
    ...{ key: 'made-up-key-of-nobody', password: SCORE_PASSWORD, acceptReaders },
  })
  await ask('put', '/searches/prices', {
    ...{ model: 'fake-small', inputUsd: 1, outputUsd: 5, cacheReadUsd: null, cacheWriteUsd: null },
  })
  await box(page).fill('When is high tide? [fake:search tide tables]')
  await page.getByRole('button', { name: /^Send/ }).click()
  await page.getByRole('button', { name: 'Approve', exact: true }).click({ timeout: 15_000 })
  await expect(page.locator('.roomcol .stream')).toContainText('made-up answer about', {
    timeout: 30_000,
  })
}

test('after a search, work waits for the person: read and started with the keyboard, on a second window too', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const page = await open(browser, '/b/home')
  await search(page)
  const bell = await nav(page)
    .getByRole('button', { name: /^Needs you/ })
    .getAttribute('aria-label')
  await box(page).fill('[fake:give reviewer Tide examples | "Collect six of them."]')
  await page.keyboard.press('Enter')
  const ask = waiting(page, 'Tide examples')
  await expect(ask).toContainText('For reviewer', { timeout: 30_000 })
  // It waits over a reload, and the bell has no second entry for it.
  await page.reload()
  await expect(ask).toBeVisible()
  await expect(work(page, 'Tide examples')).toHaveCount(0)
  await expect(nav(page).getByRole('button', { name: /^Needs you/ })).toHaveAccessibleName(bell!)
  const second = await page.context().newPage()
  await second.goto('/b/home')
  await expect(waiting(second, 'Tide examples')).toBeVisible()
  await ask.getByRole('button', { name: 'Show the text' }).focus()
  await page.keyboard.press('Enter')
  await expect(ask.getByRole('region', { name: 'All that reviewer gets' })).toContainText(
    'Collect six of them.',
  )
  await ask.getByRole('button', { name: /^Start / }).focus()
  await page.keyboard.press('Enter')
  for (const window of [page, second]) {
    await expect(work(window, 'Tide examples')).toContainText('In review', { timeout: 30_000 })
    await expect(waiting(window, 'Tide examples')).toHaveCount(0)
    await expect(window.getByText(/^It came back: Tide examples/)).toHaveCount(1, {
      timeout: 30_000,
    })
  }
  await expect(work(page, 'Tide examples')).toBeFocused()
  await page.context().close()
})

test('on a phone the waiting work is started with a finger, and one that is gone says so', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const page = await open(browser, '/b/home', true)
  for (const title of ['Harbour maps', 'Old charts']) {
    await box(page).fill(`[fake:give reviewer ${title}]`)
    await page.getByRole('button', { name: /^Send/ }).tap()
    await expect(waiting(page, title)).toBeVisible({ timeout: 30_000 })
  }
  const ask = waiting(page, 'Harbour maps')
  const start = ask.getByRole('button', { name: /^Start / })
  for (const target of [start, ask.getByRole('button', { name: 'Show the text' })])
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await start.tap()
  await expect(work(page, 'Harbour maps')).toContainText('In review', { timeout: 30_000 })
  // Put away elsewhere at the moment they press.
  const old = waiting(page, 'Old charts')
  const id = await old.getAttribute('data-task')
  await page.route(`**/api/tasks/${id}/actions`, async (route) => {
    const headers = { 'x-score-client': 'web' }
    const gone = await page.request.post(`/api/tasks/${id}/actions`, {
      ...{ headers, data: { action: 'archive' } },
    })
    expect(gone.ok(), await gone.text()).toBe(true)
    await route.continue()
  })
  await old.getByRole('button', { name: /^Start / }).tap()
  await expect(page.getByText('“Old charts” was deleted, so nothing was started.')).toBeVisible()
  await expect(old).toHaveCount(0)
  await page.context().close()
})

test('with a finger: Home is in the bottom bar, "To" picks an agent, and the menu stays on the screen', async ({
  browser,
}) => {
  const page = await open(browser, '/b/tasks', true)
  await nav(page).getByRole('button', { name: 'Home', exact: true }).tap()
  await expect(box(page)).toBeVisible()
  await to(page).tap()
  const menu = page.getByRole('menu', { name: 'Send to' })
  const place = (await menu.boundingBox())!
  expect(place.x).toBeGreaterThanOrEqual(0)
  expect(place.y).toBeGreaterThanOrEqual(0)
  expect(place.x + place.width).toBeLessThanOrEqual(390)
  await menu.getByRole('menuitem', { name: 'designer' }).tap()
  await box(page).fill('Which blue?')
  await page.getByRole('button', { name: /^Send/ }).tap()
  await expect(
    page.getByRole('region', { name: 'You and designer, in your own chat' }),
  ).toContainText('Which blue?')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  // The person can have no main agent again; then Score opens on Chats, as before.
  await page.getByRole('button', { name: 'Home menu' }).tap()
  await page.getByRole('menuitem', { name: 'Have no main agent' }).tap()
  await expect(page.getByRole('heading', { name: 'Choose your main agent' })).toBeVisible()
  await expect(nav(page).getByRole('button', { name: 'Home', exact: true })).toHaveCount(0)
  await page.goto('/')
  await expect(page).toHaveURL(/\/b$/)
  await page.context().close()
})
