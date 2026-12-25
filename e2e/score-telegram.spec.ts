import { expect, test, type Page } from '@playwright/test'
import { checkFilled } from './alignment-frame.ts'
import { messageWith, streamOf } from './bold-chat-helpers.ts'
import { withLock } from './locks.ts'
import { openWorker, SCORE_PASSWORD, send, setScorePassword } from './score-worker.ts'

// Telegram in fake mode (RT.U5-2): the one at the other end is made up inside the server, and no network is used. The person
// writes there by `/api/fake/telegram`. SCORE_TELEGRAM_SHOTS=<folder> takes the pictures, at more widths.
test.use({ reducedMotion: 'reduce' })
// One bot for the whole server.
test.describe.configure({ mode: 'serial' })
const web = { 'x-score-client': 'web' }
const shots = process.env.SCORE_TELEGRAM_SHOTS
const TOKEN = '100200300:made-up-token-of-nobody_0123456789ab'
const SAM = { id: 4711, name: 'Sam' }

interface Sent {
  id: number
  text: string
  file: string | null
  buttons: { text: string; data: string }[]
}
const act = async (page: Page, data: object) => {
  const done = await page.request.post('/api/fake/telegram', { headers: web, data })
  expect(done.ok(), await done.text()).toBe(true)
}
const write = (page: Page, text: string, more: object = {}) =>
  act(page, { do: 'write', from: SAM, text, ...more })
const there = async (page: Page) =>
  (await (await page.request.get('/api/fake/telegram')).json()) as {
    sent: Sent[]
    pressesAnswered: string[]
  }
/** The newest message of the bot with these words. */
async function got(page: Page, words: RegExp, since = 0): Promise<Sent> {
  let found: Sent | undefined
  await expect(async () => {
    found = (await there(page)).sent.findLast(({ id, text }) => id > since && words.test(text))
    expect(found, String(words)).toBeDefined()
  }).toPass({ timeout: 30_000, intervals: [250] })
  return found!
}
const card = (page: Page) => page.getByRole('region', { name: 'Telegram', exact: true })
const settings = (page: Page) => page.goto('/b/settings/connections')

async function addToken(page: Page, first = async () => {}) {
  // Who could read it is on the page: an agent of another spec that comes meanwhile would refuse the token.
  await withLock('roster', async () => {
    await page.reload()
    await card(page).getByRole('button', { name: 'Add token' }).click()
    await expect(card(page).getByText('Checking who could read this key…')).toBeHidden()
    await card(page).getByLabel('Token', { exact: true }).fill(TOKEN)
    await card(page).getByLabel('Security password').fill(SCORE_PASSWORD)
    await first()
    const accept = card(page).getByLabel('I accept that')
    if (await accept.isVisible()) await accept.check()
    await card(page).getByRole('button', { name: 'Save token' }).click()
    await expect(card(page)).toContainText('@example_score_bot')
  })
}
async function link(page: Page, shot: (name: string) => Promise<void> = async () => {}) {
  await card(page).getByRole('button', { name: 'Link my Telegram' }).click()
  const start = card(page).getByText(/^\/start /)
  await expect(start).toBeVisible()
  // Start in the bot itself, without the link: the bot stays silent, the card helps.
  await write(page, '/start')
  await expect(card(page)).toContainText('pressed Start without the link', { timeout: 15_000 })
  await shot('code')
  await write(page, (await start.textContent())!)
  const ask = card(page).getByRole('form', { name: 'Link this Telegram account' })
  await expect(ask).toContainText('Number 4711 sent the code, with the name “Sam”', {
    timeout: 15_000,
  })
  await shot('is-it-you')
  await ask.getByLabel('Security password').fill(SCORE_PASSWORD)
  await ask.getByRole('button', { name: 'Yes, that’s me' }).click()
  await expect(card(page)).toContainText('Linked with number 4711, “Sam”')
}
/** As if there had never been a bot. */
async function without(page: Page) {
  await setScorePassword(page)
  const gone = await page.request.delete('/api/settings/telegram', {
    ...{ headers: web, data: { password: SCORE_PASSWORD } },
  })
  expect(gone.ok(), await gone.text()).toBe(true)
}

const looks = (shots ? [390, 1440, 1920] : [390, 1440]).flatMap((width) =>
  (shots ? (['dark', 'light'] as const) : ([width === 390 ? 'dark' : 'light'] as const)).map(
    (colorScheme) => ({ width, colorScheme }),
  ),
)
for (const { width, colorScheme } of looks)
  test(`from the token to an approval answered there, at ${width}px, ${colorScheme}`, async ({
    page,
  }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme })
    const agent = await openWorker(page)
    const chat = page.url()
    await without(page)
    await settings(page)
    const shot = async (name: string, whole = false) => {
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(sideways).toBeLessThanOrEqual(0)
      if (!whole) {
        expect(await page.evaluate(checkFilled)).toEqual([])
        await card(page).evaluate((el) => el.scrollIntoView({ block: 'center' }))
        if (width === 390)
          // 44px for a finger.
          for (const it of await card(page).locator('button:visible, select:visible').all())
            expect((await it.boundingBox())!.height, await it.textContent().then(String)).toBeGreaterThanOrEqual(44) // prettier-ignore
      }
      if (shots) await page.screenshot({ path: `${shots}/${name}-${width}-${colorScheme}.png` })
    }
    await expect(card(page)).toContainText('It isn’t end-to-end encrypted.')
    await shot('1-none')
    await addToken(page, () => shot('2-token'))
    await shot('3-connected')
    // Somebody else finds the bot first.
    await act(page, { do: 'write', from: { id: 99, name: 'Sam' }, text: 'Do something for me' })
    await link(page, (name) => shot(`4-${name}`))
    await card(page)
      .getByLabel('My messages go to')
      .selectOption({ label: `Worker ${agent.slice(-4)}` })
    await card(page).getByRole('switch', { name: 'Answer approvals from Telegram' }).click()
    await shot('5-approvals-ask')
    await card(page).getByLabel('Security password').fill(SCORE_PASSWORD)
    await card(page).getByRole('button', { name: 'Turn on' }).click()
    await expect(card(page)).toContainText('comes there whole')
    await expect(card(page)).toContainText('2 messages from others or from groups', {
      timeout: 25_000,
    })
    await shot('6-linked')

    await write(page, 'Good morning from the train')
    await got(page, /This is a made-up reply\. No model was asked\./)
    await write(page, 'Tidy up [fake:dangerous]')
    // With the switch on, the questions of other specs' agents come there too: only this agent's is answered.
    const name = `Worker ${agent.slice(-4)}`
    const asked = await got(page, new RegExp(`^${name} needs you[\\s\\S]*rm -rf build`))
    expect(asked.buttons.map(({ text }) => text)).toEqual(['Approve', 'Don’t'])
    await page.goto(chat)
    const mine = messageWith(page, 'Good morning from the train')
    await expect(mine.locator('.chat-from-telegram')).toHaveText('Telegram')
    await expect(messageWith(page, 'Do something for me')).toHaveCount(0)
    await mine.first().hover()
    await shot('7-chat', true)
    const press = { do: 'press', from: SAM, message: asked.id, data: asked.buttons[0]!.data }
    await act(page, press)
    await act(page, press)
    await got(page, new RegExp(`^${name} asked for your approval\\. You allowed this\\.`))
    await expect
      .poll(async () => (await there(page)).pressesAnswered.slice(-2), { timeout: 15_000 })
      .toEqual(['You allowed this.', 'This was already decided.'])
    await expect(streamOf(page).getByRole('button', { name: 'Approve', exact: true })).toHaveCount(
      0,
    )
  })

for (const width of [390, 1440])
  test(`asked in Score, an agent writes to the person there, at ${width}px`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: 'dark' })
    const shot = async (name: string) => {
      if (shots) await page.screenshot({ path: `${shots}/${name}-${width}-dark.png` })
    }
    const name = `Worker ${(await openWorker(page)).slice(-4)}`
    const chat = page.url()
    await without(page)
    await settings(page)
    await addToken(page)
    await link(page)
    const before = (await there(page)).sent.at(-1)?.id ?? 0
    // Not on the list yet: only the main agent is.
    await page.goto(chat)
    await send(page, 'Tell me [fake:telegram Too early]')
    await expect(streamOf(page)).toContainText('You aren’t on the list', { timeout: 30_000 })
    await settings(page)
    const list = card(page).getByRole('group', { name: 'These agents' })
    await list.getByLabel(name).click()
    await expect(list.getByLabel(name)).toBeChecked()
    await list.getByLabel(name).evaluate((el) => el.scrollIntoView({ block: 'center' }))
    expect(await page.evaluate(checkFilled)).toEqual([])
    await shot('9-writers')
    await page.goto(chat)
    await send(page, 'Tell me [fake:telegram The page is ready]')
    expect((await got(page, /The page is ready/, before)).text).toMatch(new RegExp(`^${name}`))
    const told = messageWith(page, 'The page is ready').filter({
      has: page.locator('.chat-to-telegram'),
    })
    await expect(told.locator('.chat-to-telegram')).toHaveText('Sent to Telegram', {
      timeout: 15_000,
    })
    await expect(streamOf(page)).toContainText('On its way to your phone: sent.')
    expect((await there(page)).sent.some(({ text }) => text.includes('Too early'))).toBe(false)
    await shot('10-told')
  })

test('commands, a file, and what goes wrong is said on the card; disconnecting takes it all away', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const agent = await openWorker(page)
  const chat = page.url()
  await without(page)
  await settings(page)
  await addToken(page)
  await link(page)

  const before = (await there(page)).sent.at(-1)?.id ?? 0
  await write(page, '/to')
  const list = await got(page, /Where should your messages go/, before)
  const mine = list.buttons.find(({ text }) => text.includes(agent.slice(-4)))!
  await act(page, { do: 'press', from: SAM, message: list.id, data: mine.data })
  await got(page, /Your messages go to Worker/, list.id)
  await write(page, '/dance')
  await got(page, /doesn’t know this command/, list.id)
  await write(page, 'What is in this? ', {
    file: { name: 'list.txt', type: 'text/plain', data: Buffer.from('Milk').toString('base64') },
  })
  await got(page, /made-up reply/, list.id)
  await page.goto(chat)
  await expect(messageWith(page, 'What is in this?')).toContainText('list.txt')

  await act(page, { do: 'webhook', url: 'https://other.example/hook' })
  await act(page, { do: 'fault', status: 409 })
  await settings(page)
  await expect(card(page).getByRole('alert')).toContainText(/webhook|refuses what Score asks/, {
    timeout: 60_000,
  })
  if (shots) {
    await card(page).evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: `${shots}/8-trouble-1440-dark.png` })
  }
  await act(page, { do: 'fault', status: null })
  await act(page, { do: 'webhook', url: '' })
  await card(page).getByRole('button', { name: 'Try again' }).click()
  await expect(card(page).getByRole('alert')).toHaveCount(0)
  await write(page, 'Still there?')
  await got(page, /made-up reply/, (await there(page)).sent.at(-1)!.id)

  await card(page).getByRole('button', { name: 'Unlink' }).click()
  await card(page)
    .getByRole('form', { name: 'Unlink your Telegram account' })
    .getByRole('button', { name: 'Unlink' })
    .click()
  await expect(card(page).getByRole('button', { name: 'Link my Telegram' })).toBeVisible()
  await card(page).getByRole('button', { name: 'Disconnect' }).click()
  await card(page).getByLabel('Security password').fill(SCORE_PASSWORD)
  await card(page)
    .getByRole('form', { name: 'Disconnect Telegram' })
    .getByRole('button', { name: 'Disconnect' })
    .click()
  await expect(card(page).getByRole('button', { name: 'Add token' })).toBeVisible()
})
