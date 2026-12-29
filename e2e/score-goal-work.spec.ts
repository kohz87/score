import { expect, test, type Locator, type Page } from '@playwright/test'
import { noSideScroll, shot, withAgents } from './goal-helpers.ts'

// Made-up programs work on a goal (decision 241): Atlas writes a file each round and has Birch look, who finds it good in the third.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

const looks = [
  { colorScheme: 'dark', width: 1440 },
  { colorScheme: 'light', width: 390 },
] as const

async function openCard(page: Page, atlas: string, goal: string) {
  await page.goto(`/b?with=${atlas}`)
  await page.getByRole('combobox', { name: /^Message/ }).fill(`/goal ${goal}`)
  await page.getByRole('button', { name: /^Send/ }).first().click() // prettier-ignore
  const card = page.getByRole('region', { name: 'Goal', exact: true }).last()
  await expect(card.getByRole('button', { name: 'Start', exact: true })).toBeVisible({ timeout: 20_000 }) // prettier-ignore
  return card
}

const HAIKU = 'Agents hum at night  \none hand drew the staff they share  \nmorning reads the score\n\n**Verdict of Birch:** approved, no changes. The line about the staff has two meanings, and both fit.' // prettier-ignore
const LIST = ['## What is unclear in the form', 'I went through it at both widths. These are the places where a visitor would stop:', ...['The first field doesn’t say which **date** it wants.', 'The button `Send` is below the fold on a phone.', 'A missing answer is named only at the top of the page.', 'The help text repeats the label and says nothing new.', 'Two steps are both called “Details”.', 'After sending, nothing says that it worked.', 'The way back loses what was written.', 'The upload doesn’t say how large a file may be.'].map((line, n) => `${n + 1}. ${line}`), '### What I would do first', 'Name the missing answer beside its field, and say that the form was sent. Both are small and help everybody who fills it in.'].join('\n\n').replace(/\n\n(?=[2-8]\. )/g, '\n') // prettier-ignore

/** What the person asked for stands on the card, folded when it is long, and leads to all that was written (decision 256). */
async function theAnswer(page: Page, met: Locator) {
  const work = /\/api\/goals\/[^/]+\/work$/
  const { width, height } = page.viewportSize()!
  const all = met.getByRole('button', { name: 'Show all' })
  for (const [kind, text] of Object.entries({ short: HAIKU, long: LIST })) {
    await page.route(work, async (route) => {
      const json = (await (await route.fetch()).json()) as { work: object }
      const answer = { text, round: 3 }
      await route.fulfill({ json: { ...json, work: { ...json.work, answer } } })
    })
    await page.reload()
    await expect(met).toContainText(kind === 'short' ? 'Verdict of Birch' : 'What is unclear')
    await expect(all).toHaveCount(kind === 'short' ? 0 : 1)
    if (process.env['SCORE_GOAL_SHOTS']) {
      // High enough for the whole card.
      await page.setViewportSize({ width, height: 1200 })
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await met.scrollIntoViewIfNeeded()
        await shot(page, `answer-${kind}-${width}-${colorScheme}`)
      }
      await page.setViewportSize({ width, height })
    }
    await noSideScroll(page)
    await page.unroute(work)
  }
  // The words stay where they are when the rest opens under them.
  await page.setViewportSize({ width, height: 500 })
  await all.scrollIntoViewIfNeeded()
  const words = met.getByText('The way back loses what was written.')
  const top = async () => Math.round((await words.boundingBox())!.y)
  const before = await top()
  await all.click()
  await expect(met.getByRole('button', { name: 'Show less' })).toHaveCount(1)
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width, height })
  // The room takes the message out of its address as soon as it has found it, so that is looked at before.
  const whole = met.getByRole('link', { name: 'Read the whole work' })
  await expect(whole).toHaveAttribute('href', /room=.*message=goal/)
  await whole.click()
  await expect(page).toHaveURL(/room=goal-/)
  await expect(page.getByText('Look at round 3, please.').first()).toBeVisible()
  await page.getByRole('link', { name: '← Goal' }).click()
  await expect(met).toBeVisible()
}

for (const { colorScheme, width } of looks)
  test(`two agents reach a goal in three rounds, ${colorScheme} at ${width}px`, async ({
    browser,
  }) => {
    test.setTimeout(240_000)
    const page = await browser.newPage({
      ...{ colorScheme, reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
      viewport: { width, height: width === 390 ? 844 : 900 },
    })
    page.setDefaultTimeout(20_000)
    const name = (what: string) => `run-${what}-${width}-${colorScheme}`
    await withAgents(page, `run${width}`, async ([atlas, birch]) => {
      const goal = `Keep the list short. @${birch} looks after each round.`
      const card = await openCard(page, atlas!, goal)
      await card.getByRole('button', { name: /^More/ }).click()
      await card.getByRole('button', { name: /^Done when/ }).click()
      await card.getByRole('button', { name: 'Add something to see' }).click()
      await card.getByRole('textbox', { name: 'Something to be seen' }).fill('The list is short.')
      await card.getByRole('button', { name: 'Start', exact: true }).click()

      const met = page.getByRole('region', { name: 'Goal met' })
      await expect(met).toBeVisible({ timeout: 120_000 })
      await expect(met).toContainText('3 rounds')
      await expect(met).toContainText('Birch saw it in round 3')
      // One line for all of them, where the newest one ended.
      const line = page.getByRole('button', { name: /^Rounds 1 to 3 / })
      await expect(line).toHaveCount(1)
      await expect(page.getByRole('button', { name: /^Round \d / })).toHaveCount(0)
      await line.click()
      await expect(page.getByText('Wrote file 2')).toBeVisible()
      await expect(met).toContainText(/Used\d+ tokens/)
      if (width === 1440) await expect(page.getByRole('region', { name: 'Done when' }).last()).toContainText('The list is short.') // prettier-ignore
      await met.getByRole('button', { name: /files changed/ }).click()
      await expect(met).toContainText('round-3.txt')
      await expect(page.getByRole('region', { name: 'Goal at work' })).toHaveCount(0)
      await met.scrollIntoViewIfNeeded()
      await noSideScroll(page)
      await shot(page, name('end'))

      // The agents' own room is reached from the goal only, and leads back to it.
      const { rooms } = (await (await page.request.get('/api/rooms')).json()) as {
        rooms: { id: string; name: string; members: string[]; goalOf?: object }[]
      }
      const room = rooms.find(({ goalOf, members }) => goalOf && members.includes(atlas!))!
      expect([...room.members].sort()).toEqual([atlas, birch].sort())
      await expect(page.getByText(room.name, { exact: true })).toHaveCount(0)
      await page.goto(`/b?room=${room.id}`)
      await expect(page.getByText('Works on the goal you gave Atlas')).toBeVisible()
      await expect(page.getByText('Look at round 3, please.').first()).toBeVisible()
      await expect(page.getByRole('combobox', { name: /^Message/ })).toHaveCount(0)
      await noSideScroll(page)
      await shot(page, name('room'))
      await page.getByRole('link', { name: '← Goal' }).click()
      await expect(met).toBeVisible()

      await theAnswer(page, met)

      // Fake mode has no copy, so this is as the server would say it: a file left out for its name, and an old copy.
      await page.route(/\/api\/goals\/[^/]+\/work$/, async (route) => {
        const json = (await (await route.fetch()).json()) as { work: { rounds: object[] } }
        const notSaved = [
          { path: 'notes.md', canSave: true },
          { path: 'local.json', canSave: false },
        ]
        const rounds = json.work.rounds.map((round) => ({ ...round, notSaved }))
        const copy = { branch: 'goal-1', note: null, mergedInto: 'main', startClean: 'done' }
        await route.fulfill({ json: { ...json, work: { ...json.work, copy, rounds, notSaved } } })
      })
      const old1 = {
        lost: 'This copy still has 1 file that isn’t committed and 343 files that Git ignores.',
        seen: 'one',
        kept: [['notes.md', 1], ['reports/', 3], ['uploads/', 9], ['.pytest_cache/', 330]].map(([name, count]) => ({ name, count })), // prettier-ignore
        ...{
          more: { places: 1, files: 1 },
          goes: ['.next', 'node_modules'],
          days: 30,
          stays: null,
        },
        where: '~/.score/removed-copies/00000000-0000-4000-8000-000000000001',
      }
      await page.route(/\/old-copy$/, (route) => route.fulfill({ json: old1 }))
      await page.reload()
      await expect(met.getByRole('button', { name: 'It’s another file, save it: notes.md' })).toBeVisible() // prettier-ignore
      await expect(page.getByText('a file of that name was brought along once')).toHaveCount(2)
      const old = met.getByRole('button', { name: 'Remove the old copy' })
      await old.scrollIntoViewIfNeeded()
      await noSideScroll(page)
      await shot(page, name('not-saved'))
      await old.click()
      const asks = page.getByRole('dialog', { name: 'Remove the old copy?' })
      await expect(asks).toContainText('343 files that Git ignores')
      await expect(asks.getByRole('listitem')).toHaveCount(5)
      await expect(asks).toContainText('keeps it for 30 days in ~/.score/removed-copies/')
      await noSideScroll(page)
      await shot(page, name('remove'))
      await asks.getByRole('button', { name: 'Keep the copy' }).click()
      await expect(asks).toHaveCount(0)
      await page.unrouteAll({ behavior: 'wait' })
    })
    await page.close()
  })

test('Stop stops it, it goes on where it stood, and what is ended stays so', async ({ page }) => {
  // Of more than 30 starts in a minute, from other specs too, a goal waits a minute.
  test.setTimeout(300_000)
  await withAgents(page, 'stop', async ([atlas]) => {
    const card = await openCard(page, atlas!, 'Keep the list short. [slow]')
    await card.getByRole('button', { name: 'Start', exact: true }).click()
    const strip = page.getByRole('region', { name: 'Goal at work' })
    await expect(strip).toContainText('Atlas works', { timeout: 90_000 })
    await expect(strip).toContainText('Round 1 of 10')
    await strip.getByRole('button', { name: /working/ }).click()
    await shot(page, 'run-work')
    await page.keyboard.press('Escape')

    // Fake mode has no copy, so this is as the server would say it.
    const work = /\/api\/goals\/[^/]+\/work$/
    await page.route(work, async (route) => {
      const json = (await (await route.fetch()).json()) as { work: object }
      const now = { kind: 'packages', done: 430_000_000, total: 1_290_000_000 }
      await route.fulfill({ json: { ...json, work: { ...json.work, now } } })
    })
    await page.reload()
    await expect(strip).toContainText('Copying the installed packages: 0.4 of 1.2 GB')
    await shot(page, 'run-packages')
    await page.unroute(work)

    await strip.getByRole('button', { name: 'Stop' }).click()
    const paused = page.getByRole('region', { name: 'You stopped it' })
    await expect(paused).toBeVisible()
    await expect(strip).toHaveCount(0)
    await paused.getByRole('button', { name: 'Go on' }).click()
    await expect(strip).toContainText('Atlas works', { timeout: 90_000 })
    await expect(strip).toContainText('Round 1 of 10')
    await strip.getByRole('button', { name: 'Stop' }).click()
    await paused.getByRole('button', { name: 'End the goal' }).click()
    await expect(page.getByRole('region', { name: 'Ended', exact: true })).toBeVisible()
    await expect(strip).toHaveCount(0)
  })
})
