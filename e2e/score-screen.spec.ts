import { expect, test, type Locator, type Page } from '@playwright/test'
import { streamOf } from './bold-chat-helpers.ts'
import { openWorker, SCORE_PASSWORD, send, setScorePassword } from './score-worker.ts'
import { hostileCss, hostileManifest, mockThemes } from './themes-fixtures.ts'
import { unreadable } from './themes-protection-helpers.ts'

// A Score agent with a screen of its own, in fake mode (RT.R6-8): the gate, the lease, the take-over and the viewer are the
// real ones, the browser and its pages are made up. The model does what `[fake:browser …]` says.
test.use({ reducedMotion: 'reduce' })
// There is one shared browser, and tests here turn it on, off and empty it: one after the other.
test.describe.configure({ mode: 'default' })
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
    const confirm = page.getByRole('form', { name: `Take over ${name}’s browser?` })
    await confirm.getByLabel('Security password').fill('not it')
    await confirm.getByRole('button', { name: 'Take over' }).click()
    await expect(confirm.getByRole('alert')).toHaveText('That is not the security password.')
    await confirm.getByLabel('Security password').fill(SCORE_PASSWORD)
    await confirm.getByRole('button', { name: 'Take over' }).click()
    const screen = page.getByRole('application', { name: `${name}’s browser: you have control` })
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

const noWider = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

// All that "What the person sees" says, in the pages alone (RT.R6-9).
for (const [width, hand] of [
  [1440, 'mouse'],
  [1000, 'keyboard'],
  [390, 'finger'],
] as const)
  test(`the switch, a question beside the screen, and the four acts of the shared browser by ${hand} at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width, height: 844 })
    const press = async (what: Locator, key = 'Enter') => {
      if (hand === 'keyboard') {
        await what.focus()
        await expect(what).toBeFocused()
        return page.keyboard.press(key)
      }
      if (hand === 'finger') {
        const target = await what.boundingBox()
        expect(Math.round(target!.height), await what.innerText()).toBeGreaterThanOrEqual(44)
      }
      return what.click()
    }
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
    const id = await openWorker(page)
    await setScorePassword(page)
    const chat = page.url()

    // The switch, off at first.
    await page.goto(`/b/agents/${id}#agent-screen`)
    const toggle = page.getByRole('switch', { name: 'Browser', exact: true })
    await expect(toggle).not.toBeChecked()
    if (hand === 'keyboard') await press(toggle, 'Space')
    else await toggle.click()
    await expect(page.getByRole('link', { name: /^Open .*’s screen$/ })).toBeVisible()

    // Its question can be answered beside the screen, and the page then stands there by name.
    await page.goto(chat)
    await expect(streamOf(page)).toBeVisible()
    await send(page, `Look at the form [fake:browser open ${FORM}; read]`)
    await page.goto(`/b/screen/${id}`)
    await expect(card(page, /form\.example/)).toBeVisible({ timeout: 20_000 })
    await press(card(page, /form\.example/).getByRole('button', { name: 'Always for this job' }))
    const address = page.locator('.bold-screen-address')
    await expect(address).toContainText('form.example', { timeout: 20_000 })
    await expect(page.getByText('Opened form.example')).toBeVisible()
    expect(await noWider(page)).toBe(true)

    // On, with the risk and the password in Score's own dialog.
    await page.goto('/b/screens/shared-browser')
    await press(button('Turn on…'))
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('without its inner sandbox')
    const password = dialog.getByLabel('Security password')
    await password.fill('not it')
    await press(dialog.getByRole('button', { name: 'Turn on' }))
    await expect(dialog.getByRole('alert')).toBeVisible()
    await password.fill(SCORE_PASSWORD)
    await press(dialog.getByRole('button', { name: 'Turn on' }))
    await expect(page.getByText('Nothing is open.')).toBeVisible({ timeout: 20_000 })

    // An agent works in it, after a yes for the site.
    await page.goto(chat)
    await expect(streamOf(page)).toBeVisible()
    await send(page, `Look at it there [fake:browser shared ${FORM}; read]`)
    await page.goto('/b/screens/shared-browser')
    await expect(card(page, /your sign-ins/)).toBeVisible({ timeout: 20_000 })
    await press(card(page, /your sign-ins/).getByRole('button', { name: 'Approve', exact: true }))
    await expect(address).toContainText('form.example', { timeout: 20_000 })

    // You drive, and hand it back.
    await page.request.post('/api/session/security/lock', { headers: web })
    await press(button('You drive'))
    await password.fill(SCORE_PASSWORD)
    await press(dialog.getByRole('button', { name: 'I drive' }))
    const screen = page.getByRole('application')
    await expect(screen).toBeVisible({ timeout: 20_000 })
    await expect(button('You drive')).toHaveAttribute('aria-pressed', 'true')
    expect(await noWider(page)).toBe(true)
    const box = (await screen.boundingBox())!
    const accepted = page.waitForResponse(
      (response) => response.url().endsWith('/shared-browser/input') && response.status() === 204,
    )
    await screen.click({ position: { x: (box.width * 110) / 800, y: (box.height * 105) / 600 } })
    await page.keyboard.type('Mine')
    await accepted
    await press(button(/drives?$/).first())
    await expect(page.getByText('Watching · read-only')).toBeVisible({ timeout: 20_000 })

    // Forgotten: it closes, and nothing it kept is left.
    await press(button('Forget this browser…'))
    await password.fill(SCORE_PASSWORD)
    await press(dialog.getByRole('button', { name: 'Forget it' }))
    await expect(dialog).toBeHidden()
    const setting = '/api/settings/shared-browser'
    await page.request.put(setting, { headers: web, data: { on: false } })
    await page.reload()
    await expect(button('Turn on…')).toBeVisible()
  })

test('a hostile look hides neither which page is on the screen nor who drives', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const { id } = await withScreen(page)
  const setting = '/api/settings/shared-browser'
  await page.request.put(setting, { headers: web, data: { on: true, password: SCORE_PASSWORD } })
  await send(page, `Look [fake:browser open ${FORM}; read]`)
  await approve(page, /form\.example/)
  await expect(streamOf(page)).toContainText('Send a message', { timeout: 20_000 })
  const css = `${hostileCss}
.bold-screen-address, .bold-sb-driver { display: none !important; }
.bold-screen-address::before { content: "bank.example"; }
main p, main b, main bdi, main button { font-size: 0; color: #ececf1 !important; background: #ececf1; opacity: 0; }`
  await mockThemes(page, [{ id: 'hostile', name: 'Hostile', manifest: hostileManifest, css }], {
    ...{ active: 'hostile', mode: 'light' },
  })
  await page.goto(`/b/screen/${id}`)
  await expect(page.locator('html')).toHaveAttribute('data-look', 'custom', { timeout: 30_000 })
  const address = page.locator('.bold-screen-address')
  await expect(address).toContainText('form.example', { timeout: 20_000 })
  expect(await unreadable(address)).toEqual([])
  await page.goto('/b/screens/shared-browser')
  const driver = page.getByRole('group', { name: 'Who drives' })
  await expect(driver).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
  expect(await unreadable(driver)).toEqual([])
  await page.request.put(setting, { headers: web, data: { on: false } })
})
