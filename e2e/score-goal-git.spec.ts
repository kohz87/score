import { expect, test, type Browser, type Locator } from '@playwright/test'
import { noSideScroll, shot, withAgents } from './goal-helpers.ts'
import { makeRoom } from './rooms.ts'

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
/** What is known of a folder only when Git is there. */
const KNOWN = {
  notes: ['2 files in the project aren’t committed, so the copy doesn’t have those changes. In the project they stay as they are.'], // prettier-ignore
  leftOut: ['/srv/projects/CLAUDE.md', 'data.csv', 'pictures/large.png'],
  ...{ leftOutMore: false, mayHoldKeys: ['.mcp.json', 'settings.local.json'] },
  stays: {
    first: [
      { name: 'passwords.txt', count: 1 },
      { name: 'uploads/', count: 1240 },
    ],
    ...{ places: 2, files: 1241 },
  },
}
const placeOf = (git: { state: string }) => ({
  ...{ notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [] },
  ...(git.state === 'ready' ? KNOWN : {}),
  git,
})
type Choices = Record<'save' | 'leave', string[]>
/** As the server answers it. */
const chosen = (of: typeof look, { save, leave }: Choices) => ({
  ...of,
  names: [...of.names.filter((name) => !leave.includes(name)), ...save].sort(),
  maybe: of.maybe.map((one) => ({ ...one, isOut: leave.includes(one.name) })),
  out: of.out.map((one) => ({ ...one, isSaved: save.includes(one.name) })),
})

/** 390 px is a real phone, not only a narrow window. */
async function open(browser: Browser, width: number) {
  const phone = width === 390
  const page = await browser.newPage({
    ...{ reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
    viewport: { width, height: phone ? 844 : width === 1920 ? 1080 : 900 },
    ...(phone ? { hasTouch: true, isMobile: true } : {}),
  })
  page.setDefaultTimeout(20_000)
  const shots = async (what: string) => {
    await noSideScroll(page)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await shot(page, `git-${what}-${width}-${colorScheme}`)
    }
  }
  return { page, shots, phone }
}
/** Where each part of a card stands, by its own top. */
const partsOf = (card: Locator) =>
  card.evaluate((at) => {
    const { top } = at.getBoundingClientRect()
    return [...at.querySelectorAll('.goal-label, .goal-git, .goal-ends, .goal-folds, .btn')]
      .map((one) => one.getBoundingClientRect())
      .map((box) => [box.x, box.y - top, box.width, box.height].map(Math.round))
  })

for (const width of [1440, 1920, 390])
  test(`no Git, set up from the card, at ${width}px`, async ({ browser }) => {
    test.setTimeout(180_000)
    const { page, shots } = await open(browser, width)
    await withAgents(page, `git${width}`, async ([atlas]) => {
      let git: { state: string; why?: string } = { state: 'none' }
      let late = () => Promise.resolve()
      let isPaused = false
      await page.route(/\/api\/goals\/[^/]+\/place\?/, async (route) => {
        await late()
        await route.fulfill({ json: placeOf(git) })
      })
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
      await page.getByRole('button', { name: /^Send/ }).first().click()
      const card = page.getByRole('region', { name: 'Goal', exact: true })
      const row = card.locator('.goal-git .goal-home')
      await expect(row).toContainText('No Git here yet')
      const start = card.getByRole('button', { name: 'Start', exact: true })
      const waits = () =>
        width === 390 ? expect(start).toHaveCount(0) : expect(start).toBeDisabled()
      await waits()
      const ends = card.getByText('Ends', { exact: true }).first()
      await row.scrollIntoViewIfNeeded()
      await shots('none')
      const setUp = card.getByRole('button', { name: 'Set up Git here' })
      if (width === 390) {
        await expect(row).toContainText('Set it up on a computer.')
        await expect(setUp).toHaveCount(0)
        // One reason, not two.
        await expect(card).not.toContainText('Start it on a computer.')
        // It stands where it did while the folder was looked at.
        const missing = await partsOf(card)
        let answer = () => {}
        const answered = new Promise<void>((done) => (answer = done))
        late = () => answered
        await page.reload()
        await expect(row).toContainText('Looking at this folder…')
        expect(await partsOf(card)).toEqual(missing)
        answer()
        await expect(row).toContainText('No Git here yet')
        // Held sideways it is the same phone.
        await page.setViewportSize({ width: 844, height: 390 })
        await expect(row).toContainText('Set it up on a computer.')
        await expect(setUp).toHaveCount(0)
        await page.setViewportSize({ width: 390, height: 844 })
      } else {
        const at = async () =>
          Promise.all([ends, row, start].map(async (one) => (await one.boundingBox())!))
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
        expect(await at()).toEqual(before)
        await shots('set')
      }

      // One that had Git already: Start stands where it does while the folder is looked at, and so it does under what is opened.
      git = { state: 'ready' }
      let answer = () => {}
      const answered = new Promise<void>((done) => (answer = done))
      late = () => answered
      await page.reload()
      await expect(row).toContainText('Looking at this folder…')
      const waiting = await partsOf(card)
      const foot = card.locator('.goal-acts')
      const stands = async () => (width === 390 ? null : foot.boundingBox())
      const stood = await stands()
      answer()
      await expect(row).toContainText('✓ Ready')
      const files = row.getByRole('button', { name: 'Not in its copy: 7' })
      await files.click()
      const choice = card.getByRole('group', { name: 'Not in its copy' })
      await choice.getByRole('checkbox', { name: 'data.csv' }).check()
      await expect(choice).toContainText('These may hold a key or password.')
      if (width !== 390) await expect(choice).toBeInViewport({ ratio: 1 })
      expect(await choice.evaluate((at) => at.scrollWidth - at.clientWidth)).toBe(0)
      expect(await partsOf(card)).toEqual(waiting)
      expect(await stands()).toEqual(stood)
      await shots('files')
      const uploads = choice.getByRole('listitem').filter({ hasText: 'uploads/' })
      await uploads.scrollIntoViewIfNeeded()
      await expect(uploads).toHaveText('uploads/1,240 files')
      await expect(uploads).toBeInViewport({ ratio: 1 })
      await shots('files-stay')
      await page.keyboard.press('Escape')
      await expect(choice).toHaveCount(0)
      await row.getByRole('button', { name: '1 note' }).click()
      await expect(card.getByRole('group', { name: 'Notes' })).toContainText('aren’t committed')
      await shots('notes')
      await page.keyboard.press('Escape')
      await shots('ready')
      expect(await stands()).toEqual(stood)

      git = { state: 'made' }
      await page.reload()
      const made = card.getByText('Score made this folder.')
      await expect(made).toBeVisible()
      await made.scrollIntoViewIfNeeded()
      await shots('made')

      const why =
        'This folder lies inside another Git repository, /srv/projects, so it gets none of its own. Choose that folder, or move this one out of it.'
      git = { state: 'cant', why }
      await page.reload()
      await expect(row).toContainText(why)
      await waits()
      await row.scrollIntoViewIfNeeded()
      await shots('cant')

      git = { state: 'none' }
      isPaused = true
      await page.reload()
      const paused = page.getByRole('region', { name: 'It can’t go on yet, so it paused' })
      await expect(paused).toContainText('No Git here yet')
      if (width === 390) await expect(paused).not.toContainText('Press “Set up Git here”')
      else await expect(paused).toContainText(NOTE)
      await expect(paused).not.toContainText('answer')
      await expect(paused.getByRole('button', { name: 'Go on' })).toBeDisabled()
      await shots('paused')
      if (width !== 390) {
        const before = await partsOf(paused)
        await paused.getByRole('button', { name: 'Set up Git here' }).click()
        const dialog = page.getByRole('dialog', { name: 'Set up Git in this folder?' })
        await dialog.getByRole('button', { name: 'Set up Git' }).click()
        await expect(paused).toContainText('“Go on” begins the goal.')
        await expect(paused.getByRole('button', { name: 'Go on' })).toBeEnabled()
        // The button in the row is gone; everything else is where it was.
        const after = await partsOf(paused)
        expect(after).toEqual(before.filter((_, n) => n !== 1))
        await shots('paused-set')
      }
      isPaused = false
      await page.reload()
      await card.getByRole('button', { name: 'Discard' }).click()
    })
    await page.close()
  })

for (const width of [1440, 1920, 390])
  test(`Git of a goal in a room, by who starts, at ${width}px`, async ({ browser }) => {
    test.setTimeout(180_000)
    const { page, shots, phone } = await open(browser, width)
    await withAgents(
      page,
      `gitroom${width}`,
      async ([atlas, birch]) => {
        const room = await makeRoom(page, 'website', [atlas!, birch!], atlas)
        /** What was asked of whose folder. */
        const has = new Set<string>()
        const startsOf = (url: string) => new URL(url).searchParams.get('starts')!
        await page.route(/\/api\/goals\/[^/]+\/place\?/, (route) => {
          const state = has.has(startsOf(route.request().url())) ? 'ready' : 'none'
          return route.fulfill({ json: placeOf({ state }) })
        })
        type Asked = Choices & { starts: string }
        await page.route(/\/api\/goals\/[^/]+\/git\/look$/, (route) => {
          const { starts, ...choices } = route.request().postDataJSON() as Asked
          return route.fulfill({ json: { ...chosen(look, choices), folder: `~/${starts}` } })
        })
        await page.route(/\/api\/goals\/[^/]+\/git$/, (route) => {
          has.add((route.request().postDataJSON() as Asked).starts)
          return route.fulfill({ json: { state: 'set', files: 25, out: 3, loose: [] } })
        })

        await page.goto(`/b?room=${room.id}`)
        await page.getByRole('combobox', { name: /^(Message|Write to|Describe)/ }).fill('/goal Build the start page.') // prettier-ignore
        await page.getByRole('button', { name: /^Send/ }).first().click()
        const card = page.getByRole('region', { name: 'Goal', exact: true })
        const row = card.locator('.goal-git .goal-home')
        await expect(row).toContainText('No Git here yet')
        await expect(card).toContainText('Atlas’s own folder, this room has none')
        await row.scrollIntoViewIfNeeded()
        await shots('room-none')
        const letStart = async (name: string) => {
          await card.getByRole('button', { name: new RegExp(`^${name}`) }).click()
          await card.getByRole('button', { name: 'Let it start' }).click()
          await expect(card).toContainText(`${name}’s own folder, this room has none`)
        }
        if (phone) {
          await expect(row).toContainText('Set it up on a computer.')
          await expect(card).not.toContainText('Start it on a computer.')
          await expect(card.getByRole('button', { name: 'Set up Git here' })).toHaveCount(0)
          return
        }
        const start = card.getByRole('button', { name: 'Start', exact: true })
        const dialog = page.getByRole('dialog', { name: 'Set up Git in this folder?' })
        const setUp = async (whose: string) => {
          await expect(start).toBeDisabled()
          const before = await partsOf(card)
          const stood = await start.boundingBox()
          await card.getByRole('button', { name: 'Set up Git here' }).click()
          await expect(dialog).toContainText(`~/${whose}`)
          await dialog.getByRole('button', { name: 'Set up Git' }).click()
          await expect(dialog).toHaveCount(0)
          await expect(row).toContainText('25 files saved. 3 left out.')
          await expect(start).toBeEnabled()
          // Only the button in the row is gone.
          expect(await start.boundingBox()).toEqual(stood)
          const after = await partsOf(card)
          expect(before.length - after.length).toBe(1)
          expect(before.filter((one) => !after.some((two) => `${one}` === `${two}`))).toHaveLength(
            1,
          )
        }
        await setUp(atlas!)
        await shots('room-set')
        await letStart('Birch')
        await expect(row).toContainText('No Git here yet')
        await shots('room-other')
        await setUp(birch!)
        // The first one's is remembered.
        await letStart('Atlas')
        await expect(row).toContainText('25 files saved.')
        await expect(start).toBeEnabled()
        // A narrow window on a computer has the button too.
        has.clear()
        await page.setViewportSize({ width: 480, height: 800 })
        await page.reload()
        await card.getByRole('button', { name: 'Set up Git here' }).click()
        await expect(dialog.getByRole('button', { name: 'Set up Git' })).toBeInViewport({
          ratio: 1,
        })
        await shots('room-narrow')
        await dialog.getByRole('button', { name: 'Cancel' }).click()
        await card.getByRole('button', { name: 'Discard' }).click()
      },
      'claude-code',
      ['Atlas', 'Birch'],
    )
    await page.close()
  })
