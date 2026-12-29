import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { box, open, search } from './home-samples.ts'
import { makeRoom, say } from './rooms.ts'
import { home as homeScenes } from './work-status-scenes.ts'

// RT.U5-1, step C: looking around and the morning brief on the server as it runs. It is switched on with the mouse, words from
// outside are read before they are used with the keyboard, and a finger finds everything on a phone.

test.describe.configure({ mode: 'serial' })

const headers = { 'x-score-client': 'web' }
async function ask(page: Page, method: 'post' | 'put', url: string, data: object) {
  const response = await page.request[method](url, {
    ...{ data, headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() } },
  })
  expect(response.ok(), await response.text()).toBe(true)
}
/** Just started, this server is still making its agents. */
const leads = (page: Page) =>
  expect
    .poll(
      async () =>
        (await page.request.put('/api/home/main', { headers, data: { agentId: 'lead' } })).ok(),
      { timeout: 30_000 },
    )
    .toBe(true)
const now = (page: Page, what: 'look' | 'brief') => ask(page, 'post', '/api/fake/looking', { what })
/** Only these tasks are open afterwards: what a look finds is known. */
async function tasksAre(page: Page, titles: string[]) {
  const { columns } = (await (await page.request.get('/api/tasks')).json()) as {
    columns: Record<string, { id: string }[]>
  }
  for (const { id } of Object.values(columns).flat())
    await page.request.post(`/api/tasks/${id}/actions`, {
      ...{ headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() } },
      data: { action: 'archive' },
    })
  for (const title of titles) await ask(page, 'post', '/api/tasks', { title })
}
const brief = (page: Page) => page.locator('.bold-brief')
const row = (page: Page, title: string) =>
  brief(page).getByRole('listitem', { name: `Have a look at ${title}` })
/** A suggestion that has just come where another one stood takes no press for half a second (NEW LW-s12); a test scrolls and presses within one picture. */
async function still(page: Page) {
  await page.waitForTimeout(1_100)
  await expect(page.locator('[data-settling]')).toHaveCount(0)
}
/** Three stand there; the others are behind "N more". */
async function all(page: Page) {
  await expect(brief(page).locator('.bold-suggestion').first()).toBeVisible()
  const more = brief(page).getByRole('button', { name: /more: Suggestions$/ })
  if (await more.isVisible()) await more.click()
  await still(page)
}
const card = (page: Page, name: string) => page.getByRole('region', { name })
const inside = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('with the mouse: switched on after what it will do is said; the brief stands on Home, and a press does what it says', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const page = await open(browser, '/b/settings/rules')
  await leads(page)
  await tasksAre(page, ['Slow search', 'Queue page', 'Release list'])
  await page.reload()
  const look = card(page, 'Look around by itself')
  await look.getByRole('checkbox').click()
  await expect(look).toContainText('every hour between 08:00 and 20:00, for at most $0.50 a day.')
  await look.getByRole('button', { name: 'Notes', exact: true }).click()
  await look.getByRole('button', { name: 'Files in its folder' }).click()
  await look.getByRole('button', { name: 'Turn on' }).click()
  // One question to this made-up model can cost more than that: Score says so, and nothing is on.
  await expect(look.getByRole('alert')).toContainText('more than your limit')
  await look.getByLabel('At most a day').selectOption({ label: '$2.00' })
  await look.getByRole('button', { name: 'Turn on' }).click()
  await expect(look).toContainText('$0.00 used today')
  await card(page, 'Morning brief').getByRole('checkbox').click()
  await expect(card(page, 'Morning brief').getByLabel('Time')).toHaveValue('08:00')
  await now(page, 'look')
  await now(page, 'brief')
  await expect(look).toContainText('$0.01 used today')

  await page.goto('/b/home')
  await expect(page.getByText('looked around just now')).toBeVisible()
  await expect(
    brief(page).getByRole('heading', { name: /^Good (morning|afternoon|evening)$/ }),
  ).toBeInViewport()
  await all(page)
  // S5-3: "From …" opens the task itself, and Back leads here again.
  await row(page, 'Queue page').getByRole('link', { name: 'Queue page' }).click()
  await expect(page).toHaveURL(/\/b\/tasks\/[^/]+$/)
  await expect(page.getByRole('dialog', { name: 'Task details' })).toContainText('Queue page')
  await page.goBack()
  await all(page)
  // The newest first: the first is given away, the second becomes a task, the third a note.
  await row(page, 'Release list').getByRole('button', { name: 'Give to' }).click()
  const given = brief(page).getByText(/^Given to /)
  await expect(given).toBeVisible()
  await still(page)
  await row(page, 'Slow search').getByRole('button', { name: 'Not now' }).click()
  await expect(brief(page).getByText('stays away until its source changes')).toBeVisible()
  // A task of the samples that can't be put away may have one too.
  const left = await brief(page).locator('.bold-suggestion').count()
  await brief(page).getByRole('button', { name: /^Fold/ }).click()
  await expect(brief(page)).toContainText(`${left} suggestion`)
  await page.reload()
  await expect(brief(page)).toContainText(`${left} suggestion`)
  await brief(page)
    .getByRole('button', { name: /^Open: Your brief/ })
    .click()
  await all(page)
  await expect(row(page, 'Queue page')).toBeVisible()
  await expect(row(page, 'Release list')).toHaveCount(0)
  // What was put away isn't suggested again, nor what stands there.
  await now(page, 'look')
  await page.reload()
  await all(page)
  await expect(row(page, 'Queue page')).toHaveCount(1)
  await expect(row(page, 'Slow search')).toHaveCount(0)
  await page.context().close()
})

test('with the keyboard: a suggestion made of words from outside shows its whole text before it is used', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const page = await open(browser, '/b/home')
  await search(page)
  await tasksAre(page, [])
  await box(page).fill('[fake:give reviewer Tide tables | "Collect six of them."]')
  await page.keyboard.press('Enter')
  await expect(page.locator('.bold-home-ask', { hasText: 'Tide tables' })).toBeVisible({
    timeout: 30_000,
  })
  await now(page, 'look')
  const tide = row(page, 'Tide tables')
  const press = tide.getByRole('button', { name: /^(Give to|Make this|Write this|Send to)/ })
  const sent: unknown[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/home/suggestions/')) sent.push(request.postDataJSON())
  })
  await press.focus()
  await page.keyboard.press('Enter')
  await expect(tide).toContainText('This holds words from the web, mail or other people.')
  await expect(tide.getByLabel('All that is used')).toContainText('Tide tables')
  await expect(press).toBeFocused()
  expect(sent).toEqual([])
  await page.keyboard.press('Enter')
  await expect(brief(page).locator('[data-settled]')).toBeFocused()
  expect(sent).toEqual([{ do: 'go', seen: expect.stringMatching(/^[0-9a-f]{64}$/) }])
  await page.context().close()
})

test('with a finger: the brief and its settings fit a phone; switched off, it stops', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const page = await open(browser, '/b/home', true)
  await tasksAre(page, ['Harbour lights'])
  await now(page, 'look')
  const one = row(page, 'Harbour lights')
  await expect(one).toBeVisible()
  for (const button of await one.getByRole('button').all())
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const other = async (what: string) => {
    await one.getByRole('button', { name: /^More: / }).tap()
    const item = page.getByRole('menuitem', { name: what })
    await expect(item).toBeInViewport({ ratio: 1 })
    await item.tap()
  }
  await expect(one.getByRole('button')).toHaveCount(2)
  // While the task of the web still runs, a look is told of it: then the button itself shows the text first.
  const reads = one.getByRole('button', { name: /…$/ })
  if (await reads.isVisible()) await reads.tap()
  else await other('Read it')
  await expect(one.getByLabel('All that is used')).toContainText('Harbour lights')
  expect(await inside(page)).toBe(true)
  await other('Not now')
  await expect(one).toHaveCount(0)

  await page.getByRole('link', { name: 'What it may do' }).tap()
  const look = card(page, 'Look around by itself')
  await look.getByLabel('How often').selectOption('6')
  await expect(look).toContainText('Saved.')
  for (const field of ['How often', 'From', 'Until', 'At most a day', 'Model'])
    expect((await look.getByLabel(field, { exact: true }).last().boundingBox())!.height).toBeGreaterThanOrEqual(44) // prettier-ignore
  expect(await inside(page)).toBe(true)
  await look.getByRole('checkbox').tap()
  await expect(look.getByLabel('At most a day')).toHaveCount(0)
  await page.reload()
  await expect(look.getByRole('checkbox')).not.toBeChecked()
  await card(page, 'Morning brief').getByRole('checkbox').first().tap()
  await expect(card(page, 'Morning brief').getByLabel('Time')).toHaveCount(0)
  await ask(page, 'put', '/api/home/main', { agentId: null })
  await expect(look).toHaveCount(0)
  await page.context().close()
})

test('with fifteen waiting: the first suggestion is in view, and the card stands under the bar however one gets there', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const page = await open(browser, '/b/settings/rules')
  await leads(page)
  // An earlier spec had this chat read the web: the line about that takes room, and the mouse would have to scroll (RT.U5-6).
  await ask(page, 'post', '/api/home/new-chat', {})
  // The real answer of this server with a full brief in it: only the lists are made up.
  await page.route('**/api/home/looking', async (route) => {
    const answer = (await (await route.fetch()).json()) as { main: { look: object } }
    await route.fulfill({ json: { ...answer, main: { ...answer.main, ...full() } } })
  })
  // The samples have chats at work: their card above the chat takes room too (decision 260), as the next test has it.
  const none = { at: new Date().toISOString(), counts: { asks: 0, failed: 0, works: 0 }, lines: [], linesLeft: 0 } // prettier-ignore
  await page.route('**/api/work-status/home', (route) =>
    route.fulfill({ json: { asOfSeq: 0, home: none } }),
  )
  const stream = page.locator('.roomcol .stream')
  /** How far under the bar the card begins. */
  const gap = async () => {
    const [bar, block] = [await stream.boundingBox(), await brief(page).boundingBox()]
    return Math.round(block!.y - bar!.y)
  }
  for (const [width, room] of [
    [390, 16],
    [1000, 24],
    [1440, 24],
    [1920, 24],
  ] as const) {
    // prettier-ignore
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto('/b/home')
    await expect(
      brief(page).getByRole('heading', { name: /^Good (morning|afternoon|evening)$/ }),
    ).toBeInViewport()
    await expect.poll(gap, `opened at ${width}`).toBe(room)
    if (width === 1440)
      await expect(row(page, 'thing 0').getByRole('button', { name: 'Give to' })).toBeInViewport({
        ratio: 1,
      })
    const rows = brief(page).locator('.bold-brief-row', { hasText: 'asks something' })
    await expect(rows).toHaveCount(3)
    await brief(page).getByRole('button', { name: '12 more: Needs you' }).click()
    await expect(rows).toHaveCount(15)
    await expect.poll(gap, `more at ${width}`).toBe(room)
    await brief(page).getByRole('button', { name: 'Show fewer: Needs you' }).click()
    await expect(rows).toHaveCount(3)
    for (let times = 0; times < 2; times += 1) {
      await brief(page).getByRole('button', { name: /^Fold/ }).click()
      await expect(brief(page).getByRole('button', { name: /^Open/ })).toBeInViewport({ ratio: 1 })
      await brief(page).getByRole('button', { name: /^Open/ }).click()
      await expect.poll(gap, `unfolded at ${width}`).toBe(room)
    }
    await stream.evaluate((element) => (element.scrollTop = element.scrollHeight))
    await brief(page).evaluate((element) => element.scrollIntoView({ block: 'start' }))
    await expect.poll(gap, `jumped to at ${width}`).toBe(room)
    expect(await inside(page)).toBe(true)
  }
  await page.unroute('**/api/home/looking')
  await ask(page, 'put', '/api/home/main', { agentId: null })
  await page.context().close()
})

test('with work going on: the brief can be used beneath the card, and work that begins or ends meanwhile moves nothing', async ({
  browser,
}) => {
  test.setTimeout(300_000)
  const page = await open(browser, '/b/settings/rules')
  await leads(page)
  await ask(page, 'post', '/api/home/new-chat', {})
  await page.route('**/api/home/looking', async (route) => {
    const answer = (await (await route.fetch()).json()) as { main: { look: object } }
    await route.fulfill({ json: { ...answer, main: { ...answer.main, ...full() } } })
  })
  const scenes = homeScenes('r', 'j')
  let scene = 'home-none'
  let read = 0
  let takes = 0
  await page.route('**/api/work-status/home', async (route) => {
    read += 1
    if (takes > 0) await new Promise((done) => setTimeout(done, takes))
    await route.fulfill({ json: { asOfSeq: 0, home: scenes[scene] } })
  })
  const elsewhere = await makeRoom(page, 'elsewhere', ['builder'], 'builder')
  /** Something happens in another chat, and Home has read what is at work now. */
  const becomes = async (next: string) => {
    scene = next
    const before = read
    await say(page, elsewhere.id, 'Have a look at it.', 'builder')
    await expect.poll(() => read, { timeout: 15_000 }).toBeGreaterThan(before)
    await page.waitForTimeout(300)
  }
  const give = row(page, 'thing 0').getByRole('button', { name: 'Give to' })
  const told = page.getByRole('button', { name: /show the work status$/ })
  const beneath = [
    page.locator('.roomcol .stream'),
    ...[brief(page), give, page.locator('.bold-home-composer'), box(page)],
    page.locator('.bold-home-head').getByRole('link', { name: 'What it may do' }),
    page.getByRole('button', { name: 'Home menu' }),
  ]
  const places = () => Promise.all(beneath.map((one) => one.boundingBox()))
  /** Nothing in the head lies over something else, no word of it is cut, and a finger finds the button. */
  const inHead = async (phone: boolean) => {
    const name = page.locator('.bold-home-head h1')
    const words = told.locator('span').last()
    const boxes = await Promise.all([page.locator('.bold-home-head > .agent-glyph'), name, words, ...beneath.slice(-2)].map((one) => one.boundingBox())) // prettier-ignore
    boxes.forEach((a, n) =>
      boxes.slice(n + 1).forEach((other) => {
        const isApart =
          a!.x + a!.width <= other!.x + 0.5 ||
          other!.x + other!.width <= a!.x + 0.5 ||
          a!.y + a!.height <= other!.y + 0.5 ||
          other!.y + other!.height <= a!.y + 0.5
        expect(isApart, JSON.stringify([a, other])).toBe(true)
      }),
    )
    for (const one of [name, words])
      expect(await one.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
    if (!phone) return
    await expect(told.locator('.wst-mark')).toBeHidden()
    await expect(told).toHaveCSS('box-shadow', 'none')
    const { height } = await told.evaluate((e) => ({
      height: parseFloat(getComputedStyle(e, '::after').height),
    }))
    expect(height).toBeGreaterThanOrEqual(44)
  }
  for (const colorScheme of ['light', 'dark'] as const)
    for (const width of [320, 390, 1440]) {
      const phone = width < 600
      const at = `${width}-${colorScheme}`
      const shot = async (what: string) => {
        const folder = process.env['SCORE_WORK_SHOTS']
        if (folder) await page.screenshot({ path: join(folder, `${what}-${at}.png`) })
      }
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.setViewportSize({ width, height: phone ? 844 : 900 })
      const status = phone ? page.getByRole('button', { name: /^Work status/ }) : card(page, 'Work status') // prettier-ignore
      const opened = async (first: string) => {
        scene = first
        await page.goto('/b/home')
        await expect(
          brief(page).getByRole('heading', { name: /^Good (morning|afternoon|evening)$/ }),
        ).toBeInViewport()
        await expect(give).toBeVisible()
        await still(page)
        await give.scrollIntoViewIfNeeded()
      }
      // Nothing was at work: whatever begins and ends is told of in the head, and not a pixel moves.
      await opened('home-none')
      await expect(status).toHaveCount(0)
      await expect(told).toHaveCount(0)
      const before = await places()
      for (const next of ['home-some', 'home-trouble', 'home-none', 'home-many', 'home-one']) {
        await becomes(next)
        await expect(told).toHaveCount(next === 'home-none' ? 0 : 1)
        expect(await places(), `${next} at ${at}`).toEqual(before)
        await expect(status).toHaveCount(0)
        expect(await inside(page)).toBe(true)
        if (next === 'home-trouble') {
          await expect(told.getByText('1 waits for you', { exact: true })).toBeVisible()
        }
        if (next !== 'home-none') await inHead(phone)
        await shot(`new-${next}`)
      }
      // Only the person's press brings the card.
      await told.click()
      await expect(status).toBeVisible()
      await expect(told).toHaveCount(0)
      await expect(phone ? status : status.getByRole('heading')).toBeFocused()
      await shot('new-brought')

      // It was there from the first picture on: it stays, also with nothing at work.
      await opened('home-some')
      await expect(status).toBeVisible()
      await expect(give).toBeInViewport({ ratio: 1 })
      const with3 = await places()
      for (const next of ['home-none', 'home-many', 'home-none']) {
        await becomes(next)
        expect(await places(), `with the card, ${next} at ${at}`).toEqual(with3)
        await expect(told).toHaveCount(0)
      }
      await expect(status).toContainText('Nothing is at work now.')
      await shot('ended')
      expect(await inside(page)).toBe(true)

      // The first answer comes after the first picture.
      takes = 2_000
      await opened('home-one')
      await expect(status).toHaveCount(0)
      const early = await places()
      await expect(told).toBeVisible()
      expect(await places(), `a late answer at ${at}`).toEqual(early)
      await expect(status).toHaveCount(0)
      takes = 0
    }
  await page.unroute('**/api/home/looking')
  await ask(page, 'put', '/api/home/main', { agentId: null })
  await page.context().close()
})

/** Today's brief with fifteen that wait, and five suggestions. */
function full() {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, dateStyle: 'short' }).format()
  const at = new Date().toISOString()
  const lines = (count: number, words: string) =>
    Array.from({ length: count }, (_, n) => ({
      ...{ id: `${words}${n}`, text: `builder ${words} in chat ${n}.`, link: '/b/tasks' },
      ...{ agentId: 'builder', over: false, count: 1 },
    }))
  return {
    today: {
      ...{ day, at, timezone, opening: 'Have a look at the search.', since: at, missing: [] },
      ...{ waits: lines(15, 'asks something'), failed: lines(4, 'couldn’t go on') },
      ...{ done: lines(5, 'finished a page'), today: [], unread: [] },
      more: { waits: 0, failed: 0, done: 0, today: 0 },
    },
    suggestions: Array.from({ length: 5 }, (_, n) => ({
      ...{ id: `sg_${n}`, title: `Have a look at thing ${n}`, why: 'It hasn’t moved for a week.' },
      ...{ at, outside: false, digest: `d${n}` },
      source: { kind: 'task', label: `Thing ${n}`, link: '/b/tasks' },
      action: { do: 'give', agentId: 'builder', title: `Thing ${n}`, text: 'Look into it.' },
    })),
  }
}
