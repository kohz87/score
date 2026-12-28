import { expect, test, type Page } from '@playwright/test'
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
      const lost = 'This copy still has 2 files that aren’t committed. It would be lost for good.'
      await page.route(/\/old-copy$/, (route) => route.fulfill({ json: { lost } }))
      await page.reload()
      await expect(met.getByRole('button', { name: 'It’s another file, save it: notes.md' })).toBeVisible() // prettier-ignore
      await expect(page.getByText('a file of that name was brought along once')).toHaveCount(2)
      const old = met.getByRole('button', { name: 'Remove the old copy' })
      await old.scrollIntoViewIfNeeded()
      await noSideScroll(page)
      await shot(page, name('not-saved'))
      await old.click()
      const asks = page.getByRole('dialog', { name: 'Remove the old copy?' })
      await expect(asks).toContainText('2 files that aren’t committed')
      await shot(page, name('remove'))
      await asks.getByRole('button', { name: 'Cancel' }).click()
      await expect(asks).toHaveCount(0)
      await page.unrouteAll({ behavior: 'wait' })
    })
    await page.close()
  })

test('Stop stops it, it goes on where it stood, and what is ended stays so', async ({ page }) => {
  test.setTimeout(180_000)
  await withAgents(page, 'stop', async ([atlas]) => {
    const card = await openCard(page, atlas!, 'Keep the list short. [slow]')
    await card.getByRole('button', { name: 'Start', exact: true }).click()
    const strip = page.getByRole('region', { name: 'Goal at work' })
    await expect(strip).toContainText('Atlas works', { timeout: 30_000 })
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
    await expect(strip).toContainText('Atlas works', { timeout: 30_000 })
    await expect(strip).toContainText('Round 1 of 10')
    await strip.getByRole('button', { name: 'Stop' }).click()
    await paused.getByRole('button', { name: 'End the goal' }).click()
    await expect(page.getByRole('region', { name: 'Ended', exact: true })).toBeVisible()
    await expect(strip).toHaveCount(0)
  })
})
