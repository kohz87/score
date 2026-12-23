import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { composerOf, makeDirectChat, messageWith } from './bold-chat-helpers.ts'

// RT.R2-13: endpoints, keys and prices in Settings, and an agent that runs on them, in fake mode on a server of its own
// (playwright.config.ts). No model is asked and no address is called. The steps build on each other, so they share one
// paired browser.
test.describe.configure({ mode: 'serial' })
const web = { 'x-score-client': 'web' }
const PASSWORD = 'made-up-password-0002'
const KEY = 'made-up-key-0000-wxyz'
const REPLY = 'This is a made-up reply. No model was asked.'
const CONNECTIONS = '/b/settings/connections'
let page: Page

test.beforeAll(async ({ browser }, testInfo) => {
  const { baseURL } = testInfo.project.use
  const context = await browser.newContext({ baseURL: baseURL!, reducedMotion: 'reduce' })
  page = await context.newPage()
  const log = join(process.env.SCORE_E2E_HOME!, 'v2-providers.log')
  const token = () => /\/pair#([\w-]+)/.exec(readFileSync(log, 'utf8'))?.[1]
  await expect.poll(token, { timeout: 30_000 }).toBeTruthy()
  await page.goto(`/pair#${token()!}`)
  await expect(page.getByText('This browser is paired')).toBeVisible({ timeout: 15_000 })
  const set = await page.request.put('/api/session/security/password', {
    headers: web,
    data: { password: PASSWORD },
  })
  expect(set.ok()).toBe(true)
})
test.afterAll(() => page.context().close())

const endpoint = (id: string) => page.locator(`[data-endpoint="${id}"]`)
const noSideways = async (what: string) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
    what,
  ).toBeLessThanOrEqual(0)

test('an endpoint is added in Settings, with a price for its model', async () => {
  await page.goto(CONNECTIONS)
  await expect(page.getByText('None yet. Add one to make an agent')).toBeVisible()
  await page.getByRole('button', { name: 'Add endpoint' }).click()
  const form = page.getByRole('form', { name: 'Add an API endpoint' })
  await expect(form.getByLabel('Name', { exact: true })).toBeFocused()
  await form.getByLabel('Name', { exact: true }).fill('My models')
  await form.getByLabel('Address').fill('https://models.example.com/v1')
  await form.getByRole('button', { name: 'Add endpoint' }).click()
  await expect(endpoint('my-models')).toContainText('No key')
  // Its key is the next step; this person does the prices first.
  await page
    .getByRole('form', { name: 'Key for My models' })
    .getByRole('button', { name: 'Cancel' })
    .click()
  await expect(page.getByRole('button', { name: 'Add key for My models' })).toBeFocused()
  const prices = page.getByRole('group', { name: 'Prices of My models' })
  await prices.getByRole('button', { name: 'Add a price' }).click()
  await prices.getByRole('textbox', { name: 'Model', exact: true }).fill('fake-large')
  await prices.getByRole('textbox', { name: 'Input', exact: true }).fill('1000')
  await prices.getByRole('textbox', { name: 'Output', exact: true }).fill('1000')
  await prices.getByRole('button', { name: 'Save price' }).click()
  await expect(prices).toContainText('Input $1000 · Output $1000')
})

test('a Score agent is made; a reply its provider refused offers Retry, not another agent’s try', async () => {
  await page.goto('/b/agents?add=agent')
  const dialog = page.getByRole('dialog', { name: 'Add an agent' })
  await dialog.getByRole('radio', { name: /Score runtime/ }).click()
  await dialog.getByLabel('Name', { exact: true }).fill('helper')
  await expect(dialog).toContainText('My models has no key Score can use.')
  await dialog.getByRole('combobox', { name: 'Model' }).selectOption('fake-large')
  // What it may do without asking stands there before it is added, and once more after (RT.U1-24a).
  await expect(dialog.getByRole('note')).toContainText(
    'Without asking, it can read, write and edit',
  )
  await dialog.getByRole('button', { name: 'Add agent' }).click()
  await expect(dialog.getByText(/Score runtime · fake-large/)).toBeVisible({ timeout: 15_000 })
  await expect(dialog.getByText(/^Without asking, it can change files there/)).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Where it works' })).toBeVisible()

  const chat = await makeDirectChat(page, 'helper', 'First words')
  await page.goto(`/b?with=helper&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  // Made-up providers answer without a key; what a missing key says is in score-chat.test.tsx.
  await composerOf(page).fill('Good morning [fake:busy]')
  await composerOf(page).press('Enter')
  const failed = messageWith(page, 'The provider is too busy or is limiting requests.')
  await expect(failed).toBeVisible({ timeout: 20_000 })
  await failed.hover()
  await expect(failed.getByRole('button', { name: 'Retry reply from helper' })).toBeVisible()
  await expect(failed.getByRole('button', { name: /Try another/ })).toHaveCount(0)
})

test('a key is stored with the keyboard alone, and only its last four characters come back', async () => {
  await page.goto(CONNECTIONS)
  const open = page.getByRole('button', { name: 'Add key for My models' })
  await open.focus()
  await page.keyboard.press('Enter')
  const panel = page.getByRole('form', { name: 'Key for My models' })
  await expect(panel.getByLabel('API key')).toBeFocused()
  // Everyone who could read it stands there before anything can be saved, and the focus is seen on every stop.
  await expect(panel).toContainText(/could read this key: .*lead \(Hermes\)/)
  const ring = (at: Locator) =>
    at.evaluate((element) => {
      const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(element)
      return (outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2) || boxShadow !== 'none'
    })
  await page.keyboard.type(KEY)
  expect(await ring(panel.getByLabel('API key'))).toBe(true)
  await page.keyboard.press('Tab')
  await page.keyboard.type('not the password')
  expect(await ring(panel.getByLabel('Security password'))).toBe(true)
  await expect(panel.getByRole('button', { name: 'Save key' })).toBeDisabled()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  expect(await ring(panel.getByRole('checkbox'))).toBe(true)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(panel.getByText('That isn’t the security password.')).toBeVisible()
  await expect(panel.getByLabel('API key')).toHaveValue('')

  await panel.getByLabel('API key').focus()
  await page.keyboard.type(KEY)
  await page.keyboard.press('Tab')
  await page.keyboard.type(PASSWORD)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
  await expect(endpoint('my-models')).toContainText('Key …wxyz')
  await expect(page.getByText('Key saved for My models.')).toBeFocused()
  for (const when of ['saved', 'after a reload']) {
    const kept = await page.evaluate(
      () =>
        document.documentElement.outerHTML +
        JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
    )
    expect(kept.includes(KEY) || kept.includes(PASSWORD), when).toBe(false)
    await page.reload()
    await expect(endpoint('my-models')).toContainText('Key …wxyz')
  }
})

test('the agent answers, and Reports say what it cost', async () => {
  const chat = await makeDirectChat(page, 'helper', 'With a key')
  await page.goto(`/b?with=helper&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await composerOf(page).fill('Good morning')
  await composerOf(page).press('Enter')
  await expect(messageWith(page, REPLY)).toBeVisible({ timeout: 15_000 })
  await page.goto('/b/reports')
  const row = page
    .getByRole('table', { name: 'By agent', exact: true })
    .getByRole('row', { name: /helper/ })
  // 120 tokens in and 24 out, at 1000 USD per million.
  await expect(row.getByRole('cell').last()).toContainText('$0.14')
})

test('an endpoint in use can’t be removed, and the agent is named', async () => {
  await page.goto(CONNECTIONS)
  await page.getByRole('button', { name: 'Remove My models' }).click()
  const confirm = page.getByRole('group', { name: /Remove My models/ })
  await expect(confirm).toContainText('helper uses this endpoint. Pick another model there first.')
  await confirm.getByRole('button', { name: /^Remove/ }).click()
  await expect(confirm.getByRole('alert')).toContainText('helper uses this endpoint.')
  await expect(endpoint('my-models')).toBeVisible()
})

test('a text changed in two tabs shows both, and nothing is lost', async () => {
  // The helpers' section has a Save of its own (RT.R4-9).
  const profileSave = (tab: Page) =>
    tab.getByRole('form', { name: 'Profile' }).getByRole('button', { name: 'Save', exact: true })
  const other = await page.context().newPage()
  for (const tab of [page, other]) {
    await tab.goto('/b/agents/helper')
    await expect(tab.getByLabel(/^Persona who/)).toBeVisible({ timeout: 15_000 })
  }
  await other.getByLabel(/^Persona who/).fill('Written in the other tab.')
  await page.getByLabel(/^Persona who/).fill('Written here.')
  await profileSave(other).click()
  await expect(other.getByText('Saved. It counts from the next message.')).toBeVisible()
  await profileSave(page).click()
  const both = page.getByRole('alert', { name: 'Persona changed' })
  await expect(both).toContainText('Written in the other tab.')
  await expect(page.getByLabel(/^Persona who/)).toHaveValue('Written here.')
  await both.getByRole('button', { name: 'Keep mine' }).click()
  await profileSave(page).click()
  await expect(page.getByText('Saved. It counts from the next message.')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel(/^Persona who/)).toHaveValue('Written here.')
  await other.close()
})

// RT.R3 turned rooms, leading and steps on for Score's own engine, so the job's list ticks it like any other agent.
test('Start a job offers the agent, ticked', async () => {
  await page.goto('/b/tasks?start=job')
  const box = page.getByRole('dialog', { name: 'Start a job' }).getByRole('checkbox', {
    name: 'helper',
    exact: true,
  })
  await expect(box).toBeEnabled()
  await expect(box).toBeChecked()
})

test('three widths, dark and light: nothing wider than the page, no target under 44px on a phone', async () => {
  test.setTimeout(90_000)
  for (const colorScheme of ['dark', 'light'] as const)
    for (const width of [390, 1000, 1440]) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.setViewportSize({ width, height: 900 })
      const where = `${colorScheme} ${width}`
      await page.goto(CONNECTIONS)
      await page.getByRole('button', { name: 'Change key for My models' }).click()
      const panel = page.getByRole('form', { name: 'Key for My models' })
      await expect(panel).toContainText('could read this key')
      await noSideways(`${where} key`)
      if (width === 390)
        for (const target of await panel.getByRole('button').all())
          expect((await target.boundingBox())!.height, where).toBeGreaterThanOrEqual(43.5)
      await page.getByRole('button', { name: 'Add endpoint' }).click()
      await expect(page.getByRole('form', { name: 'Add an API endpoint' })).toBeVisible()
      await noSideways(`${where} form`)
      await page.goto('/b/agents/helper')
      await page.getByRole('button', { name: 'Change the model' }).click()
      await expect(page.getByRole('combobox', { name: 'Endpoint' })).toBeVisible()
      await noSideways(`${where} agent`)
    }
})

// RT.CX-1. The fake Codex signs itself in 12 seconds after it printed its code; no address is called.
test('Codex is signed in from the browser: Settings and Add an agent show one sign-in', async () => {
  test.setTimeout(120_000)
  const at = page.getByRole('group', { name: 'Sign in to Codex' })
  const codex = page.getByRole('row', { name: /^Codex/ })
  const begin = async () => {
    await at.getByRole('button', { name: 'Sign in with ChatGPT' }).click()
    await page.keyboard.type(PASSWORD)
    await page.keyboard.press('Enter')
    await expect(at.getByText('TEST-00000')).toBeVisible({ timeout: 20_000 })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(CONNECTIONS)
  await expect(codex).toContainText('Not signed in')
  await begin()
  await expect(codex).toContainText('Signing in…')
  await expect(at.getByRole('link', { name: /auth\.openai\.com\/codex\/device/ })).toHaveAttribute(
    'target',
    '_blank',
  )
  await at.getByRole('button', { name: 'Cancel' }).click()
  await expect(at).toContainText('The sign-in was cancelled.', { timeout: 20_000 })
  await expect(codex).toContainText('Not signed in')

  // On a phone, in the dialog: the agent's own form is not sent, and Settings finds the same sign-in.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/b/agents?add=agent')
  const dialog = page.getByRole('dialog', { name: 'Add an agent' })
  await dialog.getByRole('radio', { name: /A coding tool/ }).click()
  await begin()
  await expect(dialog.getByRole('button', { name: 'Add coding agent' })).toBeVisible()
  await noSideways('the code in the dialog')
  for (const target of await at.getByRole('button').all())
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  await page.goto(CONNECTIONS)
  await expect(at.getByText('TEST-00000')).toBeVisible()
  await noSideways('the code in Settings')
  await expect(codex).toContainText('Signed in', { timeout: 40_000 })
  await expect(at).toHaveCount(0)
  await page.goto('/b/agents?add=agent')
  await dialog.getByRole('radio', { name: /A coding tool/ }).click()
  await expect(dialog.getByText('Codex is signed in.')).toBeVisible()
})
