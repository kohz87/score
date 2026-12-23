import { expect, test, type Page } from '@playwright/test'
import { streamOf } from './bold-chat-helpers.ts'
import { openWorker, SCORE_PASSWORD, send, setScorePassword } from './score-worker.ts'

// A Score agent with a screen of its own, in fake mode (RT.R6-8): the gate, the lease, the take-over and the viewer are the
// real ones, the browser and its pages are made up. The model does what `[fake:browser …]` says.
test.use({ reducedMotion: 'reduce' })
const web = { 'x-score-client': 'web' }
const FORM = 'https://form.example/'

async function withScreen(page: Page): Promise<{ id: string; name: string }> {
  const id = await openWorker(page)
  await setScorePassword(page)
  const on = await page.request.patch(`/api/agents/${id}/profile`, {
    headers: web,
    data: { screen: true },
  })
  expect(on.ok(), await on.text()).toBe(true)
  return { id, name: `Worker ${id.slice(-4)}` }
}
const card = (page: Page, words: RegExp) =>
  page
    .locator('[data-protected]')
    .filter({ hasText: words })
    .filter({ has: page.getByRole('button', { name: 'Approve', exact: true }) })
    .first()
async function approve(page: Page, words: RegExp) {
  await expect(card(page, words)).toBeVisible({ timeout: 15_000 })
  await card(page, words).getByRole('button', { name: 'Approve', exact: true }).click()
}

for (const width of [1280, 390])
  test(`a page after a card, its live picture, a take-over with typing, and back, at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width, height: 844 })
    const { id, name } = await withScreen(page)
    await send(page, `Look at the form [fake:browser open ${FORM}; read]`)
    await expect(streamOf(page)).not.toContainText('Send a message')
    await approve(page, /form\.example/)
    await expect(streamOf(page)).toContainText('Send a message', { timeout: 20_000 })

    const chat = page.url()
    await page.request.post('/api/session/security/lock', { headers: web })
    await page.goto(`/b/screen/${id}`)
    await expect(page.getByText('Watching · read-only')).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Take over' }).click()
    const confirm = page.getByRole('form', { name: `Take over ${name}’s desktop?` })
    await confirm.getByLabel('Security password').fill('not it')
    await confirm.getByRole('button', { name: 'Take over' }).click()
    await expect(confirm.getByRole('alert')).toHaveText('That is not the security password.')
    await confirm.getByLabel('Security password').fill(SCORE_PASSWORD)
    await confirm.getByRole('button', { name: 'Take over' }).click()
    const screen = page.getByRole('application', { name: `${name}’s desktop: you have control` })
    await expect(screen).toBeVisible({ timeout: 20_000 })

    // The field “Message” of the made-up page, whatever the size of its picture here.
    const box = (await screen.boundingBox())!
    const accepted = page.waitForResponse(
      (response) => response.url().endsWith('/bot-screen/input') && response.status() === 204,
    )
    await screen.click({ position: { x: (box.width * 110) / 800, y: (box.height * 105) / 600 } })
    await page.keyboard.type('From me')
    await accepted
    if (width < 600)
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        ),
      ).toBe(false)
    await page.getByRole('button', { name: 'Give back control' }).click()
    await expect(page.getByText('Watching · read-only')).toBeVisible({ timeout: 20_000 })

    // The agent finds the page as the person left it.
    await page.goto(chat)
    await expect(streamOf(page)).not.toContainText('From me')
    await send(page, 'What stands there now? [fake:browser read]')
    await expect(streamOf(page)).toContainText('From me', { timeout: 20_000 })
  })

test('the shared browser stays off until the password turns it on, and its card says where it is', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await withScreen(page)
  const setting = '/api/settings/shared-browser'
  await send(page, `Look at the form [fake:browser shared ${FORM}; read]`)
  await expect(streamOf(page)).toContainText('The shared browser is off.', { timeout: 20_000 })
  const wrong = await page.request.put(setting, {
    headers: web,
    data: { on: true, password: 'no' },
  })
  expect(wrong.status()).toBe(403)
  const on = await page.request.put(setting, {
    headers: web,
    data: { on: true, password: SCORE_PASSWORD },
  })
  expect(on.ok(), await on.text()).toBe(true)
  await send(page, `Look at it now [fake:browser shared ${FORM}; read]`)
  await approve(page, /shared browser/i)
  await expect(streamOf(page)).toContainText('Send a message', { timeout: 20_000 })
  const off = await page.request.put(setting, { headers: web, data: { on: false } })
  expect(off.ok()).toBe(true)
  const status = await page.request.get('/api/shared-browser')
  expect(await status.json()).toMatchObject({ state: 'unavailable' })
})
