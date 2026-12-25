import { expect, test, type Browser, type Page } from '@playwright/test'
import { pair } from './pair.ts'
import { SCORE_PASSWORD, setScorePassword } from './score-worker.ts'

// RT.U5-1: Home on the server with the samples, for the specs that use it as a person does.

export async function open(browser: Browser, address: string, phone = false) {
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
export const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' })
export const box = (page: Page) => page.getByRole('combobox', { name: 'Message lead' })

/** The chat reads the web once: from then on nothing that the main agent gives out starts by itself. */
export async function search(page: Page) {
  await setScorePassword(page)
  const ask = async (method: 'post' | 'put', url: string, data: object) => {
    const headers = { 'x-score-client': 'web' }
    const response = await page.request[method](`/api/model-providers${url}`, { headers, data })
    expect(response.ok(), await response.text()).toBe(true)
  }
  // Another spec on this server may have made it.
  const known = await page.request.get('/api/model-providers')
  if (!(await known.text()).includes('"searches"')) {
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
      ...{
        model: 'fake-small',
        inputUsd: 1,
        outputUsd: 5,
        cacheReadUsd: null,
        cacheWriteUsd: null,
      },
    })
  }
  await box(page).fill('When is high tide? [fake:search tide tables]')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByRole('button', { name: 'Approve', exact: true }).click({ timeout: 15_000 })
  await expect(page.locator('.roomcol .stream')).toContainText('made-up answer about', {
    timeout: 30_000,
  })
}
