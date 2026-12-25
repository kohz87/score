import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { madeUpCode } from '../apps/server/src/fake/connector-services.ts'
import { streamOf } from './bold-chat-helpers.ts'
import {
  answerGmailForGood,
  askPictures,
  giveGmail,
  listScrollsWithTheChat,
} from './connector-asks-steps.ts'
import { pair } from './pair.ts'
import { openWorker, SCORE_PASSWORD, send, setScorePassword } from './score-worker.ts'

// Signing in to a connector in the browser (RT.R3-10), in fake mode: the server, its storage and its requests are the real
// ones, and the services are made up inside it. Only their page that asks the person is played here, on their own address, so
// that the browser really comes from another site.
test.describe.configure({ mode: 'serial' })
const out = process.env.SCORE_CONNECTORS_OUT
let page: Page

test.beforeAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL!,
    reducedMotion: 'reduce',
  })
  page = await context.newPage()
  await pair(page, 'score-agent')
  await setScorePassword(page)
})
test.afterAll(async () => {
  // The bell of this server is everybody's.
  for (const id of ['service', 'typed', 'elsewhere', 'gmail', 'google-calendar'])
    await page.request.delete(`/api/mcp-servers/${id}`, { headers: { 'x-score-client': 'web' } })
  await page.context().close()
})

/** The page of the service, where the person says yes. */
async function serviceSays(ends = false) {
  await page.unroute(/\/authorize\?/)
  await page.route(/^https:\/\/[^/]+\/authorize\?/, async (route) => {
    const address = new URL(route.request().url())
    const back = new URL(address.searchParams.get('redirect_uri')!)
    back.searchParams.set('code', madeUpCode(address.href, { ends }))
    back.searchParams.set('state', address.searchParams.get('state')!)
    back.searchParams.set('iss', address.origin)
    const link = back.href.replaceAll('&', '&amp;')
    await route.fulfill({ contentType: 'text/html', body: `<a href="${link}">Allow Score</a>` })
  })
}
async function pictures(name: string) {
  for (const colorScheme of ['dark', 'light'] as const)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('[data-ui="bold"]').first()).toHaveAttribute(
        'data-look',
        colorScheme,
      )
      const wide = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(wide, `${name} ${width}`).toBeLessThanOrEqual(width)
      if (out)
        await page.screenshot({
          path: join(out, `${name}-${width}-${colorScheme}.png`),
          fullPage: true,
        })
    }
  await page.setViewportSize({ width: 1440, height: 900 })
}
async function add(name: string, address: string) {
  await page.goto('/b/connectors')
  await page.getByRole('button', { name: 'Add your own' }).click()
  const form = page.getByRole('form', { name: 'Add a connector' })
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByLabel('Address').fill(address)
  await form.getByRole('button', { name: 'Add connector' }).click()
  await page.getByRole('button', { name: 'Test', exact: true }).click()
  await expect(page.getByText('It wants you to sign in.')).toBeVisible()
}
const signInForm = (name: string) => page.getByRole('form', { name: `Sign in to ${name}` })
const signOut = () => page.getByRole('button', { name: 'Sign out' })
const password = (form: ReturnType<typeof signInForm>) =>
  form.getByLabel('Security password').fill(SCORE_PASSWORD)

test('add, test, sign in at the service, come back: its tools are there, and signing out ends it', async () => {
  await serviceSays()
  await add('Service', 'https://service.example.com/mcp')
  await pictures('1-wants-a-sign-in')
  await password(signInForm('Service'))
  await signInForm('Service').getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('link', { name: 'Allow Score' }).click()
  await expect(page).toHaveURL(/\/b\/connectors\?connector=service$/)
  await expect(signOut()).toBeVisible()
  await expect(page.getByText('find_ticket')).toBeVisible()
  await pictures('2-signed-in')
  // The code isn't in the history either: going back doesn't use it again.
  expect(
    await page.evaluate(() =>
      performance.getEntriesByType('resource').some(({ name }) => name.includes('code=')),
    ),
  ).toBe(false)
  await signOut().click()
  await expect(signInForm('Service')).toBeVisible()
})

test('where no client is registered, the page gives the return address and takes the ID', async () => {
  await add('Typed', 'https://typed.example.com/mcp')
  const form = signInForm('Typed')
  await expect(form).toContainText(`${new URL(page.url()).origin}/b/connectors/signed-in`)
  await pictures('3-client-typed')
  await form.getByLabel('Client ID').fill('made-up-client')
  await password(form)
  await form.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('link', { name: 'Allow Score' }).click()
  await expect(signOut()).toBeVisible()
})

test('a sign-in that belongs to another site says so before anybody goes there', async () => {
  await add('Elsewhere', 'https://tickets.example.net/mcp')
  const form = signInForm('Elsewhere')
  await expect(form.getByRole('note')).toHaveText(
    'tickets.example.net asks you to sign in, and the sign-in belongs to service.example.com, and it is for all of https://tickets.example.net/. Go on only if you expect this.',
  )
  await pictures('9-another-site')
  await password(form)
  await form.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('link', { name: 'Allow Score' }).click()
  await expect(signOut()).toBeVisible()
})

test('Google: one sign-in for Gmail and the calendar; when it ends the bell has one card', async () => {
  await serviceSays(true)
  await page.goto('/b/connectors')
  await expect(page.getByRole('button', { name: /Gmail.*Not connected/ })).toBeVisible()
  await pictures('4-ready-made')
  await page.getByRole('button', { name: /Gmail.*Not connected/ }).click()
  const form = page.getByRole('form', { name: 'Connect Google' })
  await pictures('5-google')
  await form.getByLabel('Client ID').fill('made-up.apps.example')
  await form.getByLabel('Client secret').fill('made-up-client-secret-1')
  await password(form)
  await form.getByRole('button', { name: 'Sign in with Google' }).click()
  await page.getByRole('link', { name: 'Allow Score' }).click()
  await expect(page).toHaveURL(/connector=gmail$/)
  // This made-up Google takes back what it gave at once.
  await expect(form).toContainText('no longer takes this sign-in')
  const bell = page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: /^Needs you, / })
  await bell.click()
  const card = page.getByRole('article', { name: /Sign in again to Gmail and Google Calendar/ })
  await expect(card).toHaveCount(1)
  await pictures('6-bell')
  await card.getByRole('link', { name: 'Open the connector' }).click()
  await serviceSays()
  await password(form)
  await form.getByRole('button', { name: 'Sign in with Google' }).click()
  await page.getByRole('link', { name: 'Allow Score' }).click()
  await expect(page.getByText('search_threads')).toBeVisible()
  await expect(card).toHaveCount(0)
  await expect(page.getByText('send_message')).toHaveCount(0)
  await pictures('7-google-signed-in')
})

test('removing the calendar says what the sign-in keeps, and Gmail’s page offers one with less', async () => {
  await page.goto('/b/connectors?connector=google-calendar')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  const confirm = page.getByRole('group', { name: 'Remove Google Calendar' })
  await expect(confirm).toContainText('The sign-in stays for Gmail')
  await pictures('10-remove-one-of-two')
  await confirm.getByRole('button', { name: 'Remove' }).click()
  await page.goto('/b/connectors?connector=gmail')
  await expect(page.getByText('still covers more than your connectors use')).toBeVisible()
  await pictures('11-with-less')
  await page.getByRole('button', { name: 'Sign in again with less' }).click()
  await expect(page.getByRole('form', { name: 'Connect Google' })).toBeVisible()
})

test('nine mails: a press on Score’s card and one on Gmail’s, answered for good; the next list takes one press (RT.R3-31)', async () => {
  test.setTimeout(120_000)
  const id = await openWorker(page)
  await giveGmail(page, id, 'ask', SCORE_PASSWORD)
  await send(page, 'Clean up [fake:trash 9]')
  const chat = streamOf(page)
  await expect(page.getByRole('button', { name: 'Allow 9' }).first()).toBeVisible({
    timeout: 20_000,
  })
  await expect(page.getByRole('checkbox')).toHaveCount(9)
  const card = page.locator('.bold-approval').filter({ visible: true }).first()
  await askPictures(page, '1-list-in-chat', card)
  await listScrollsWithTheChat(page)
  // The same card is under the bell.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: /^Needs you, / })
    .click()
  await expect(page.getByRole('checkbox', { name: /Winter sale/ }).last()).toBeVisible()
  await askPictures(page, '2-list-under-the-bell')
  await page.keyboard.press('Escape')
  await page
    .getByRole('checkbox', { name: /New sign-in/ })
    .first()
    .uncheck()
  await page.getByRole('button', { name: 'Allow 8' }).first().click()
  // Nobody has read Gmail's own question yet, so it comes once, with all eight.
  await answerGmailForGood(page, 8, SCORE_PASSWORD)
  await expect(chat).toContainText('7 of 8 done, 1 refused by Gmail', { timeout: 20_000 })
  await expect(chat).toContainText('This conversation is on hold and can’t be moved.')
  await expect(chat).toContainText('I moved 7 of 9 conversations to the trash.')
  await expect(page.getByRole('button', { name: /^Allow/ })).toHaveCount(0)
  await askPictures(page, '3-done')

  // The same question about three others: Allow in Score is the only press.
  await send(page, 'Clean up [fake:trash 3 Receipt]')
  await page.getByRole('button', { name: 'Allow 3' }).first().click({ timeout: 20_000 })
  await expect(chat).toContainText('I moved 3 of 3 conversations to the trash.', {
    timeout: 20_000,
  })
  const { items } = (await (await page.request.get('/api/approvals?status=all')).json()) as {
    items: { list?: { asks: string; calls: unknown[] } }[]
  }
  // Agents of other specs on this server may ask for something else meanwhile.
  const lists = items.flatMap(({ list }) => (list ? [list] : []))
  expect(lists.slice(0, 3).map(({ asks, calls }) => [asks, calls.length])).toEqual([
    ['score', 3],
    ['server', 8],
    ['score', 9],
  ])

  await page.goto('/b/connectors?connector=gmail')
  const kept = page.getByRole('region', { name: 'Questions you have answered for good' })
  await expect(kept).toContainText('wants to move this conversation to the trash')
  const read = kept.locator('blockquote')
  await expect(read.locator('mark')).toHaveText(['the name or subject', 'the sender'])
  await expect(read).not.toContainText(/\*\*|ALLOW_/)
  await expect(kept).toContainText('Move to the trash')
  await expect(kept).toContainText('Your answer: Allow once')
  await askPictures(page, '6-answered-for-good', kept)
  await kept.getByText('Show the exact text').click()
  await expect(kept.locator('.bold-connector-exact')).toContainText('ALLOW_TOOL_ALWAYS')
  await askPictures(page, '6b-exact-text', kept)
  await kept.getByRole('button', { name: 'Remove' }).click()
  await expect(kept).toHaveCount(0)
})

test('what Gmail asks itself is one card with its words and its buttons, and only a press answers it', async () => {
  test.setTimeout(120_000)
  const id = await openWorker(page)
  await giveGmail(page, id, 'run', SCORE_PASSWORD)
  await send(page, 'Clean up [fake:trash 3]')
  await expect(page.getByText('Gmail asks:').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('checkbox')).toHaveCount(3)
  await askPictures(
    page,
    '4-gmail-asks',
    page.locator('.bold-approval').filter({ visible: true }).first(),
  )
  const sent = page.locator('.score-list-sent').filter({ visible: true }).first()
  await expect(sent.getByText('approval_choice')).toBeHidden()
  await sent.getByText('What Gmail is sent').click()
  await expect(sent.getByText('approval_choice')).toBeVisible()
  await askPictures(
    page,
    '4b-what-is-sent',
    page.locator('.bold-approval').filter({ visible: true }).first(),
  )
  // Number 3 was left out before, 8 is on hold, and 10 is also seen by others.
  const once = page.getByRole('button', { name: /once.*\(3\)/i }).first()
  await once.click()
  await expect(streamOf(page)).toContainText('I moved 2 of 3 conversations', { timeout: 20_000 })
})

test('an agent that asks one by one: the second card offers the next ones', async () => {
  test.setTimeout(120_000)
  const id = await openWorker(page)
  await giveGmail(page, id, 'ask', SCORE_PASSWORD)
  await send(page, 'Clean up [fake:trash-each 2 Offer]')
  const next = page.getByRole('button', { name: 'Allow this and the next ones like it' })
  const gmail = page.getByRole('button', { name: 'Allow once', exact: true }).first()
  await page.getByRole('button', { name: 'Approve' }).first().click({ timeout: 20_000 })
  await gmail.click({ timeout: 20_000 })
  await expect(next.first()).toBeVisible({ timeout: 20_000 })
  await askPictures(
    page,
    '5-the-next-ones',
    page.locator('.bold-approval').filter({ visible: true }).first(),
  )
  await next.first().click()
  await gmail.click({ timeout: 20_000 })
  await expect(streamOf(page)).toContainText('I moved 2 of 2 conversations', { timeout: 20_000 })
})

test('a return that nobody began says so', async () => {
  await page.goto(`/b/connectors/signed-in?code=x&state=${'a'.repeat(43)}`)
  await expect(page.getByRole('alert')).toContainText('This sign-in is over')
  await expect(page).toHaveURL(/signed-in$/)
  await pictures('8-over')
})
