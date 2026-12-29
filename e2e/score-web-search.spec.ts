import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { openSteps, streamOf } from './bold-chat-helpers.ts'
import { withLock } from './locks.ts'
import { pressReady } from './press-ready.ts'
import { makeWorker, openWorker, SCORE_PASSWORD, send, setScorePassword } from './score-worker.ts'

// Web search of Score's own agents in fake mode (RT.R3-13): what is found is made up, with pages of example.com. The model
// does what `[fake:search …]` says. SCORE_WEB_SEARCH_SHOTS=<folder> also takes the pictures of the plan.
test.use({ reducedMotion: 'reduce' })
// One setting for the whole server.
test.describe.configure({ mode: 'serial' })
const web = { 'x-score-client': 'web' }
const shots = process.env.SCORE_WEB_SEARCH_SHOTS

async function connect(page: Page) {
  await setScorePassword(page)
  const ask = async (method: 'post' | 'put', url: string, data: object) => {
    const response = await page.request[method](url, { headers: web, data })
    expect(response.ok(), await response.text()).toBe(true)
  }
  const { items } = (await (await page.request.get('/api/model-providers')).json()) as {
    items: { id: string }[]
  }
  if (!items.some(({ id }) => id === 'searches'))
    await ask('post', '/api/model-providers', {
      ...{ id: 'searches', kind: 'anthropic', label: 'Anthropic', local: false },
      ...{ baseUrl: 'https://api.anthropic.com/v1', pricing: 'person' },
    })
  // Another spec may add a program that could read the key, at any moment: the list is that of now.
  await expect(async () => {
    const readers = await page.request.get('/api/model-providers/key-readers')
    const { items: all } = (await readers.json()) as { items: { agentId: string }[] }
    const acceptReaders = all.map(({ agentId }) => agentId)
    await ask('put', '/api/model-providers/searches/key', {
      ...{ key: 'made-up-key-of-nobody', password: SCORE_PASSWORD, acceptReaders },
    })
  }).toPass({ timeout: 10_000 })
  await ask('put', '/api/model-providers/searches/prices', {
    ...{ model: 'fake-small', inputUsd: 1, outputUsd: 5, cacheReadUsd: null, cacheWriteUsd: null },
  })
  await ask('put', '/api/settings/web-search', { use: 'on', providerId: 'searches', model: null })
}
const noSideways = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0)

for (const width of [1440, 390])
  for (const colorScheme of ['dark', 'light'] as const)
    test(`the setting, a card, and the steps of a search at ${width}px, ${colorScheme}`, async ({
      page,
    }) => {
      test.setTimeout(120_000)
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme })
      const shot = async (name: string) => {
        await noSideways(page)
        if (shots) await page.screenshot({ path: `${shots}/${name}-${width}-${colorScheme}.png` })
      }
      await openWorker(page)
      const chat = page.url()
      await connect(page)

      await page.goto('/b/settings/connections')
      const setting = page.getByRole('region', { name: 'Web search' })
      await expect(setting.getByLabel('Search through')).toHaveValue('searches')
      await expect(setting).toContainText('About 1 cent for each search, plus the model.')
      await expect(setting).toContainText('The cheapest: fake-small')
      await setting.evaluate((card) => card.scrollIntoView({ block: 'center' }))
      await shot('setting')

      await page.goto(chat)
      await send(page, 'When is high tide? [fake:search tide tables]')
      const card = page
        .locator('[data-protected]')
        .filter({ hasText: 'Search the web' })
        .filter({ has: page.getByRole('button', { name: 'Approve', exact: true }) })
        .first()
      await expect(card).toContainText('tide tables', { timeout: 15_000 })
      await expect(card).toContainText('About 1 cent')
      await card.scrollIntoViewIfNeeded()
      await shot('card')
      await card.getByRole('button', { name: 'Approve', exact: true }).click()

      const stream = streamOf(page)
      await expect(stream).toContainText('made-up answer about', { timeout: 20_000 })
      const step = stream.locator('details.chat-step').first()
      await openRun(page, 0)
      await expect(step).toBeVisible()
      await expect(step).toContainText('tide tables')
      await shot('step-folded')
      await step.locator('summary').click()
      const link = step.getByRole('link', { name: 'The made-up guide' })
      await expect(link).toHaveAttribute('href', 'https://example.com/guide')
      await expect(link).toHaveAttribute('target', '_blank')
      const sources = step.getByRole('list', { name: 'Sources' })
      await sources.evaluate((list) => list.scrollIntoView({ block: 'center' }))
      await shot('step-open')

      await send(page, 'And now? [fake:search busy]')
      // A yes covers one search: this one asks again.
      const again = page.getByRole('button', { name: 'Approve', exact: true }).first()
      await expect(again).toBeVisible({ timeout: 15_000 })
      // Where another request just was, a press doesn't count for half a second.
      await pressReady(again)
      await again.click()
      await expect(stream).toContainText('limiting searches', { timeout: 20_000 })
      await openRun(page, 1)
      const failed = stream.locator('details.chat-step').last()
      await failed.locator('summary').click()
      await expect(failed).toContainText('Try again later')
      await failed.scrollIntoViewIfNeeded()
      await shot('step-failed')

      // Stored: read anew, the pages are links still.
      await page.reload()
      await openRun(page, 0)
      await stream.locator('details.chat-step').first().locator('summary').click()
      await expect(stream.getByRole('link', { name: 'The made-up guide' })).toBeVisible()
    })

/** Unfolds the steps of the n-th reply, when they are folded. */
async function openRun(page: Page, n: number) {
  await openSteps(streamOf(page).locator('.chat-step-head').nth(n))
}

test('an agent has its own switch, and without it no such tool', async ({ page }) => {
  const id = await makeWorker(page)
  await connect(page)
  await page.goto(`/b/agents/${id}`)
  const box = page.getByRole('switch', { name: 'Web search' })
  await box.scrollIntoViewIfNeeded()
  await expect(box).toBeChecked()
  await expect(page.getByText(/They go to Anthropic\. About 1 cent/)).toBeVisible()
  if (shots) await page.screenshot({ path: `${shots}/agent-switch-1280-light.png` })
  await box.click()
  await expect(box).not.toBeChecked()
  await page.reload()
  await expect(box).not.toBeChecked()
})

test('after a search in the chat, what the agent wants to remember waits for the person (RT.U2-13)', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await makeWorker(page)
  await connect(page)
  const id = await openWorker(page)
  await send(page, '[fake:search release dates]')
  await page
    .getByRole('button', { name: 'Approve', exact: true })
    .first()
    .click({ timeout: 15_000 })
  await expect(streamOf(page)).toContainText('made-up answer about', { timeout: 20_000 })
  for (const fact of ['Pay the page', 'Tuesday is release day']) {
    await send(page, `[fake:remember ${fact}]`)
    await expect(streamOf(page).getByText(/Done:/)).toHaveCount(fact === 'Pay the page' ? 2 : 3, {
      timeout: 20_000,
    })
  }
  await page.goto(`/b/agents/${id}`)
  const asks = page.locator('#agent-memory').getByRole('region', { name: /suggests$/ })
  await expect(asks.getByRole('listitem')).toHaveCount(2)
  await expect(page.locator('#agent-memory')).toContainText('Nothing remembered yet.')
  if (shots) await page.locator('#agent-memory').screenshot({ path: `${shots}/suggestions.png` })
  await asks.getByRole('button', { name: 'Drop it: Pay the page' }).click()
  await expect(asks.getByRole('listitem')).toHaveCount(1)
  await asks.getByRole('button', { name: 'Remember it: Tuesday is release day' }).click()
  await expect(asks).toHaveCount(0)
  await page.getByRole('link', { name: 'Open its note in Knowledge' }).click()
  const text = page.getByLabel(`Contents of Memory/${id}/About its work.md`)
  await expect(text).toContainText('Tuesday is release day')
  await expect(text).not.toContainText('Pay the page')
})

for (const width of [1440, 390])
  for (const colorScheme of ['dark', 'light'] as const)
    test(`Tavily and a SearXNG in the setting, and a search through it, at ${width}px, ${colorScheme}`, async ({
      page,
    }) => {
      test.setTimeout(240_000)
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme })
      await openWorker(page)
      const chat = page.url()
      await connect(page)
      // As if nobody had ever used a service: the server is the same for each of these tests.
      const drop = (path: string, data?: object) =>
        page.request.delete(`/api/settings/web-search/${path}`, {
          ...{ headers: web, ...(data ? { data } : {}) },
        })
      expect((await drop('tavily/key', { password: SCORE_PASSWORD })).ok()).toBe(true)
      expect((await drop('searxng')).ok()).toBe(true)

      await page.goto('/b/settings/connections')
      const setting = page.getByRole('region', { name: 'Web search' })
      const through = setting.getByLabel('Search through')
      const shot = async (name: string) => {
        await noSideways(page)
        await setting.evaluate((card) => card.scrollIntoView({ block: 'center' }))
        if (shots) await page.screenshot({ path: `${shots}/${name}-${width}-${colorScheme}.png` })
      }
      // Who could read the key is on the page: an agent of another spec that comes or goes meanwhile would refuse the key.
      await withLock('roster', async () => {
        await through.selectOption({ label: 'Tavily' })
        await expect(setting).toContainText('until it can search, Anthropic does')
        await shot('tavily-key')
        await setting.getByLabel('API key').fill('tvly-made-up-key-of-nobody')
        await setting.getByLabel('Security password').fill(SCORE_PASSWORD)
        const accept = setting.getByLabel('I accept that')
        await expect(setting.getByText('Checking who could read this key…')).toBeHidden()
        if (await accept.isVisible()) await accept.check()
        await setting.getByRole('button', { name: 'Save key' }).click()
        await expect(setting).toContainText('Key …body')
      })
      await expect(setting).toContainText('About 0.8 cents for each search, after 1,000 free ones')
      await expect(setting.getByLabel('Model that searches')).toHaveCount(0)
      await shot('tavily')

      await through.selectOption({ label: 'SearXNG on your own server' })
      const address = setting.getByLabel('Address of your SearXNG')
      await address.fill('http://json-off.lan:8888')
      await setting.getByRole('button', { name: 'Save and test' }).click()
      await expect(setting.getByRole('alert')).toContainText('JSON isn’t switched on there')
      await shot('searxng-json-off')
      await address.fill('http://localhost:8888')
      await setting.getByRole('button', { name: 'Save and test' }).click()
      await expect(setting).toContainText('It works.')
      await expect(setting).toContainText('A search there is free.')
      await shot('searxng')

      await page.goto(chat)
      await send(page, 'When is high tide? [fake:search tide tables]')
      const card = page
        .locator('[data-protected]')
        .filter({ hasText: 'Search the web' })
        .filter({ has: page.getByRole('button', { name: 'Approve', exact: true }) })
        .first()
      await expect(card).toContainText('SearXNG on your own server', { timeout: 15_000 })
      await expect(card).not.toContainText('What it needs to know')
      await card.scrollIntoViewIfNeeded()
      await noSideways(page)
      if (shots)
        await page.screenshot({ path: `${shots}/searxng-card-${width}-${colorScheme}.png` })
      await card.getByRole('button', { name: 'Approve', exact: true }).click()
      await openRun(page, 0)
      const step = streamOf(page).locator('details.chat-step').first()
      await step.locator('summary').click({ timeout: 20_000 })
      await expect(step.getByRole('link', { name: 'The made-up guide' })).toBeVisible()
    })

for (const width of [1440, 390])
  for (const colorScheme of ['dark', 'light'] as const)
    test(`Codex in the setting: signed out, then a search on the ChatGPT plan, at ${width}px, ${colorScheme}`, async ({
      page,
    }) => {
      test.setTimeout(120_000)
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme })
      // Whether the made-up Codex of this server is signed in.
      const codexHome = join(process.env.SCORE_E2E_HOME!, 'score-agent-codex-home')
      const mark = join(codexHome, 'score-fake-signed-in')
      rmSync(mark, { force: true })
      await openWorker(page)
      const chat = page.url()
      await connect(page)

      // What is kept of an earlier "ready" goes with a choice that is refused.
      await page.request.put('/api/settings/web-search', {
        ...{ headers: web, data: { use: 'service', service: 'chatgpt' } },
      })
      await page.goto('/b/settings/connections')
      const setting = page.getByRole('region', { name: 'Web search' })
      const shot = async (name: string) => {
        await noSideways(page)
        await setting.evaluate((card) => card.scrollIntoView({ block: 'center' }))
        if (shots) await page.screenshot({ path: `${shots}/${name}-${width}-${colorScheme}.png` })
      }
      const through = setting.getByLabel('Search through')
      await through.selectOption('service:chatgpt')
      await expect(setting).toContainText('Codex isn’t signed in.')
      await expect(setting).toContainText('until it can search, Anthropic does')
      await shot('codex-signed-out')

      mkdirSync(codexHome, { recursive: true })
      writeFileSync(mark, '')
      await setting.getByRole('button', { name: 'Check again' }).click()
      await expect(setting).toContainText(
        'Uses your ChatGPT plan. No key and no charge per search, but slower: about 20 seconds.',
      )
      await expect(setting).toContainText('never as money')
      await expect(setting.getByLabel('Model that searches')).toHaveCount(0)
      await shot('codex')

      await page.goto(chat)
      await send(page, 'What is new? [fake:search latest release]')
      const card = page
        .locator('[data-protected]')
        .filter({ hasText: 'Search the web' })
        .filter({ has: page.getByRole('button', { name: 'Approve', exact: true }) })
        .first()
      await expect(card).toContainText('Codex (your ChatGPT plan)', { timeout: 15_000 })
      await expect(card).toContainText('latest release')
      await card.scrollIntoViewIfNeeded()
      await noSideways(page)
      if (shots) await page.screenshot({ path: `${shots}/codex-card-${width}-${colorScheme}.png` })
      await card.getByRole('button', { name: 'Approve', exact: true }).click()
      await openRun(page, 0)
      const step = streamOf(page).locator('details.chat-step').first()
      await step.locator('summary').click({ timeout: 20_000 })
      const link = step.getByRole('link', { name: 'Example releases' })
      await expect(link).toHaveAttribute('href', 'https://example.com/releases/')
      const sources = step.getByRole('list', { name: 'Sources' })
      await sources.evaluate((list) => list.scrollIntoView({ block: 'center' }))
      await noSideways(page)
      if (shots) await page.screenshot({ path: `${shots}/codex-step-${width}-${colorScheme}.png` })
      await expect(step).not.toContainText('elsewhere.example.net')

      if (width === 1440 && colorScheme === 'dark') {
        await page.goto('/b/reports?range=today')
        const used = page.getByRole('region', { name: 'Coding agents' })
        await expect(used).toContainText('Web searches through Codex count here too.')
        await used.scrollIntoViewIfNeeded()
        if (shots) await page.screenshot({ path: `${shots}/codex-reports-1440-dark.png` })
      }
    })
