import { expect, test } from '@playwright/test'
import { noSideScroll, shot, withAgents } from './goal-helpers.ts'

// Git by default (decision 258): the row on the card, the window and the pause. Fake mode has no Git, so what the server says of the
// folder is made up; with real Git: apps/server/test/code/git-setup/.
test.use({ reducedMotion: 'reduce' })

const NOTE =
  'This folder has no Git yet, and a goal needs it to work in a copy. Press “Set up Git here” first.'
const look = {
  folder: '~/projects/website',
  names: [
    ...['.gitignore', 'README.md', 'package.json'],
    ...Array.from({ length: 4 }, (_, n) => `public/picture-${n}.svg`),
    ...Array.from({ length: 18 }, (_, n) => `src/pages/page-${n + 10}.tsx`),
  ],
  maybe: [
    { name: 'src/pages/page-12.tsx', why: 'password' },
    { name: 'package.json', why: 'key' },
  ].map((one) => ({ ...one, isOut: false, isLoose: false })),
  out: [
    { name: 'src/keys.ts', count: 1, why: 'shape', canSave: false },
    { name: '.env.example', count: 1, why: 'key', canSave: true },
    { name: 'notes/passwords.txt', count: 1, why: 'password', canSave: true },
    { name: 'dist', count: 1, why: 'ignored', canSave: true },
    { name: 'node_modules', count: 3, why: 'packages', canSave: false },
  ].map((one) => ({ ...one, isLoose: false, isSaved: false })),
  ...{ outMore: 0, list: 'new', isSure: true, seen: 'a'.repeat(64) },
}
const deep = 'packages/a-package-with-a-long-name/src/components/settings'
const long = {
  ...look,
  names: Array.from({ length: 20_000 }, (_, n) => `${deep}/part-${n % 90}/index-${n}.ts`),
  maybe: Array.from({ length: 260 }, (_, n) => ({
    ...{
      name: `${deep}/part-${n % 90}/index-${n}.ts`,
      why: 'password',
      isOut: false,
      isLoose: false,
    },
  })),
  out: [...look.out, { name: 'part-1/.env', count: 1, why: 'key', isLoose: true, isSaved: false, canSave: true }], // prettier-ignore
  isSure: false,
  seen: 'b'.repeat(64),
}
type Choices = Record<'save' | 'leave', string[]>
/** As the server answers it. */
const chosen = (of: typeof look, { save, leave }: Choices) => ({
  ...of,
  names: [...of.names.filter((name) => !leave.includes(name)), ...save].sort(),
  maybe: of.maybe.map((one) => ({ ...one, isOut: leave.includes(one.name) })),
  out: of.out.map((one) => ({ ...one, isSaved: save.includes(one.name) })),
})

for (const width of [1440, 1920, 390])
  test(`no Git, set up from the card, at ${width}px`, async ({ browser }) => {
    test.setTimeout(180_000)
    const page = await browser.newPage({
      ...{ reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
      viewport: { width, height: width === 390 ? 844 : width === 1920 ? 1080 : 900 },
    })
    page.setDefaultTimeout(20_000)
    const shots = async (what: string) => {
      await noSideScroll(page)
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await shot(page, `git-${what}-${width}-${colorScheme}`)
      }
    }
    await withAgents(page, `git${width}`, async ([atlas]) => {
      let git: object = { state: 'none' }
      let isPaused = false
      await page.route(/\/api\/goals\/[^/]+\/place$/, (route) =>
        route.fulfill({
          json: { ...{ notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [] }, git },
        }),
      )
      let shown = long
      await page.route(/\/api\/goals\/[^/]+\/git\/look$/, (route) =>
        route.fulfill({ json: chosen(shown, route.request().postDataJSON() as Choices) }),
      )
      await page.route(/\/api\/goals\/[^/]+\/git$/, (route) => {
        const { seen } = route.request().postDataJSON() as { seen: string }
        if (seen !== look.seen) return route.fulfill({ json: { state: 'changed', look } })
        git = { state: 'ready' }
        return route.fulfill({ json: { state: 'set', files: 25, out: 3, loose: [] } })
      })
      await page.route(/\/api\/goals(?:\/goal-[^/]+|\/[0-9a-f-]{36}|\?[^/]*)$/, async (route) => {
        if (!isPaused || route.request().method() !== 'GET') return route.continue()
        const json = (await (await route.fetch()).json()) as { goal: object | null }
        const paused = { reason: 'problem', note: NOTE, at: '2026-10-24T09:00:00.000Z' }
        await route.fulfill({
          json: { ...json, goal: json.goal && { ...json.goal, state: 'paused', round: 1, paused } },
        })
      })

      await page.goto(`/b?with=${atlas}`)
      const box = page.getByRole('combobox', { name: /^Message/ })
      await box.fill('/goal Make the pages easy to use on a phone.')
      await box.press('Enter')
      const card = page.getByRole('region', { name: 'Goal', exact: true })
      const row = card.locator('.goal-git .goal-home')
      await expect(row).toContainText('No Git here yet')
      const start = card.getByRole('button', { name: 'Start', exact: true })
      await expect(start).toBeDisabled()
      const ends = card.getByText('Ends', { exact: true }).first()
      await row.scrollIntoViewIfNeeded()
      await shots('none')
      const setUp = card.getByRole('button', { name: 'Set up Git here' })
      if (width === 390) {
        await expect(row).toContainText('Set it up on a computer.')
        await expect(setUp).toHaveCount(0)
      } else {
        const at = async () => (await ends.boundingBox())!.y - (await row.boundingBox())!.y
        const before = await at()
        await setUp.click()
        const dialog = page.getByRole('dialog', { name: 'Set up Git in this folder?' })
        const line = (name: string) => dialog.getByRole('button', { name: new RegExp(`^${name}`) })
        await expect(line('Saved')).toContainText('20,000')
        const cancel = dialog.getByRole('button', { name: 'Cancel' })
        await expect(cancel).toBeFocused()
        await expect(cancel).toBeInViewport({ ratio: 1 })
        const list = dialog.getByRole('region', { name: 'What is saved' })
        /** Nothing in the window moves, whatever is open, and nothing scrolls inside it. */
        const spot = async () => [await dialog.boundingBox(), await cancel.boundingBox()]
        const still = await spot()
        const same = async () => {
          expect(await spot()).toEqual(still)
          for (const one of [list, dialog])
            expect(await one.evaluate((at) => at.scrollHeight - at.clientHeight)).toBe(0)
        }
        await same()
        await shots('long')
        await line('Saved').click()
        await expect(dialog.getByText('1–7 of 20,000')).toBeVisible()
        await same()
        await shots('long-saved')
        await dialog.getByRole('searchbox').fill('index-1999')
        await expect(dialog.getByText('1–7 of 11')).toBeVisible()
        await same()
        await shots('long-found')
        await dialog.getByRole('button', { name: '‹ Back' }).click()
        await same()
        await line('May hold a password').click()
        await same()
        await shots('long-maybe')
        await dialog.getByRole('button', { name: 'Set up Git' }).click()
        await expect(dialog.getByRole('alert')).toContainText('The folder changed since you looked')
        await same()
        await shots('changed')
        await cancel.click()
        await expect(dialog).toHaveCount(0)
        await expect(start).toBeDisabled()

        shown = look
        await setUp.click()
        await expect(line('Saved')).toContainText('25')
        await shots('window')
        await line('May hold a password').click()
        await same()
        await shots('maybe')
        const leave = dialog.getByRole('button', { name: 'Leave out: package.json' })
        const before2 = await leave.boundingBox()
        await leave.click()
        const back = dialog.getByRole('button', { name: 'Save it: package.json' })
        await expect(back).toBeFocused()
        expect((await back.boundingBox())!.y).toBe(before2!.y)
        await same()
        await shots('left')
        await dialog.getByRole('button', { name: '‹ Back' }).click()
        await line('Left out').click()
        await same()
        await shots('out')
        await dialog.getByRole('button', { name: 'Save it: .env.example' }).click()
        await expect(dialog.getByRole('button', { name: 'Leave out: .env.example' })).toBeVisible()
        await same()
        await dialog.getByRole('button', { name: '‹ Back' }).click()
        await expect(line('Left out')).toContainText('1 saved')
        await shots('chosen')
        await dialog.getByRole('button', { name: 'Set up Git' }).click()
        await expect(row).toContainText('25 files saved. 3 left out.')
        await expect(start).toBeEnabled()
        // Nothing on the card moved.
        expect(await at()).toBe(before)
        await shots('set')
      }

      git = { state: 'made' }
      await page.reload()
      const made = card.getByText('Score made this folder, so Git is already there.')
      await expect(made).toBeVisible()
      await made.scrollIntoViewIfNeeded()
      await shots('made')

      const why =
        'This folder lies inside another Git repository, /srv/projects, so it gets none of its own. Choose that folder, or move this one out of it.'
      git = { state: 'cant', why }
      await page.reload()
      await expect(row).toContainText(why)
      await expect(start).toBeDisabled()
      await row.scrollIntoViewIfNeeded()
      await shots('cant')

      git = { state: 'none' }
      isPaused = true
      await page.reload()
      const paused = page.getByRole('region', { name: 'It can’t go on yet, so it paused' })
      await expect(paused).toContainText(NOTE)
      await expect(paused).toContainText('No Git here yet')
      await expect(paused).not.toContainText('answer')
      await expect(paused.getByRole('button', { name: 'Go on' })).toBeDisabled()
      await shots('paused')
      isPaused = false
      await page.reload()
      await card.getByRole('button', { name: 'Discard' }).click()
    })
    await page.close()
  })
