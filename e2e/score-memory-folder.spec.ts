import { expect, test, type Page } from '@playwright/test'
import { composerOf, makeDirectChat, streamOf } from './bold-chat-helpers.ts'
import { makeWorker, send } from './score-worker.ts'

// RT.U2-13: what an agent remembers is a folder in Knowledge; by mouse, keyboard and finger. SCORE_MEMORY_SHOTS=<folder> also
// takes the pictures of the plan.
test.use({ reducedMotion: 'reduce' })
const web = { 'x-score-client': 'web' }
const shots = process.env.SCORE_MEMORY_SHOTS

const row = (page: Page, name: string | RegExp) => page.getByRole('treeitem', { name })
/** The note is in hand before the tree scrolls: the browser takes what lies under the mouse when it first moves. */
async function drag(page: Page, from: string, to: string) {
  await row(page, from).hover()
  const box = (await row(page, from).boundingBox())!
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2, { steps: 3 })
  await row(page, to).hover()
  await row(page, to).hover()
  await page.mouse.up()
}
const work = (id: string) => `Memory/${id}/About its work.md`
const textOf = (page: Page, path: string) => page.getByLabel(`Contents of ${path}`)
const nameOf = (id: string) => `Worker ${id.slice(-4)}`
const read = (page: Page, path: string) =>
  page.request.get(`/api/knowledge/notes/${encodeURI(path)}`, { headers: web })

/** An agent that remembers two things, and a note of everybody. */
async function start(page: Page, open = true) {
  const id = await makeWorker(page)
  for (const text of [
    'Run the tests before saying it is done.',
    'Release notes go out on Fridays.',
  ]) {
    const added = await page.request.post(`/api/agents/${id}/memory-folder/facts`, {
      headers: { ...web, 'Idempotency-Key': `${id}-${text.length}` },
      data: { text },
    })
    expect(added.ok(), await added.text()).toBe(true)
  }
  const shared = `Guides ${id}/Plan ${id}.md`
  const made = await page.request.put(`/api/knowledge/notes/${encodeURI(shared)}`, {
    headers: web,
    data: { body: `# Plan ${id}\n\nShip it.\n`, etag: null },
  })
  expect(made.ok(), await made.text()).toBe(true)
  await page.addInitScript(() => localStorage.setItem('score.knowledge.mode', 'edit'))
  await page.goto(open ? `/b/knowledge?note=${encodeURIComponent(work(id))}` : '/b/knowledge')
  await expect(page.locator('.bold-library')).toBeVisible()
  return { id, name: nameOf(id), shared, folder: `Guides ${id}` }
}
/** Said before the person answers. */
const IN_GIT =
  'An older copy stays in the Git history of your notes folder. Score never changes that history.'
const noSideways = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0)

/** The bell hears of suggestions of this agent; how one comes is in score-web-search.spec.ts. */
const suggests = (page: Page, id: string) =>
  page.route('**/api/memory-suggestions', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...{ agentId: id, count: 2, at: '2026-12-24T08:00:00.000Z' },
            ...{ folder: `Memory/${id}`, note: work(id) },
          },
        ],
      },
    }),
  )

test.describe('with a mouse', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a note dragged in is private and one dragged out is shared, each after a question', async ({
    page,
  }) => {
    const { id, name, shared, folder } = await start(page)
    const side = page.getByRole('complementary', { name: 'Note details' })
    await expect(side.getByRole('meter')).toBeVisible()
    await expect(side.getByText(`You and ${name}`)).toBeVisible()

    await row(page, `${folder}, 1 inside`).click()
    await drag(page, `Plan ${id}`, `${name}, 1 inside`)
    const into = page.getByRole('dialog', { name: `Move “Plan ${id}” to what ${name} remembers?` })
    await expect(into).toContainText(`Only you and ${name} will see it there.`)
    await expect(into).toContainText(IN_GIT)
    expect((await read(page, shared)).ok()).toBe(true)
    await into.getByRole('button', { name: 'Move it' }).click()
    await expect(page.getByText(`Moved. Only you and ${name} see it now.`)).toBeVisible()
    await row(page, `Plan ${id}`).click()
    await expect(side.getByLabel(`${name} reads it`)).toHaveValue('needed')

    await drag(page, `Plan ${id}`, `${folder}, 0 inside`)
    const out = page.getByRole('dialog', { name: `Share “Plan ${id}” with every agent?` })
    await out.getByRole('button', { name: 'Leave it' }).click()
    expect((await read(page, shared)).status()).toBe(404)
    await drag(page, `Plan ${id}`, `${folder}, 0 inside`)
    await out.getByRole('button', { name: 'Move it' }).click()
    await expect(page.getByText('Moved. Every agent can read it now.')).toBeVisible()
    await expect(side.getByLabel('Agents may')).toHaveValue('read')
    // Its history went along both ways.
    await side.getByRole('button', { name: 'History' }).click()
    await expect(side.locator('.kn-history-list li').nth(2)).toBeVisible()
  })

  test('a corrected line stays in the history until the note is forgotten, with all of it', async ({
    page,
  }) => {
    const { id } = await start(page)
    await textOf(page, work(id)).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText('- Asks before it deletes.')
    await expect
      .poll(async () => ((await (await read(page, work(id))).json()) as { body: string }).body)
      .toContain('Asks before it deletes.')
    const side = page.getByRole('complementary', { name: 'Note details' })
    await side.getByRole('button', { name: 'History' }).click()
    await expect(side.getByText(/What you correct stays here as an older version/)).toBeVisible()
    // All within a minute, by the same person: one version.
    await expect(side.locator('.kn-history-list li')).toHaveCount(1)
    await side.getByRole('button', { name: 'Forget this note' }).click()
    const ask = page.getByRole('dialog', { name: 'Forget “About its work”?' })
    await expect(ask).toContainText('can’t be undone')
    // It was never in Git, so nothing is said of it.
    await expect(ask.getByRole('button', { name: 'Forget it' })).toBeEnabled()
    await expect(ask).not.toContainText('Git')
    await ask.getByRole('button', { name: 'Forget it' }).click()
    await expect(page.getByText('Forgot About its work.')).toBeVisible()
    expect((await read(page, work(id))).status()).toBe(404)
    const history = await page.request.get(`/api/knowledge/notes/${encodeURI(work(id))}/history`, {
      headers: web,
    })
    expect(await history.text()).not.toContain('commit')
  })

  test('one line is forgotten from History, and the bell leads to what an agent suggests', async ({
    page,
  }) => {
    const { id, name } = await start(page)
    const side = page.getByRole('complementary', { name: 'Note details' })
    await side.getByRole('button', { name: 'History' }).click()
    await side.getByRole('button', { name: 'Forget a line…' }).click()
    const ask = page.getByRole('dialog', { name: 'Forget a line?' })
    await expect(ask.getByRole('button', { name: 'Forget this line' })).toBeDisabled()
    await ask.getByLabel('Release notes go out on Fridays.').check()
    await ask.getByRole('button', { name: 'Forget this line' }).click()
    await expect(ask).toHaveCount(0)
    await expect(textOf(page, work(id))).not.toContainText('Fridays')
    await expect(textOf(page, work(id))).toContainText('Run the tests')
    const kept = await page.request.get(
      `/api/knowledge/memory/kept?path=${encodeURIComponent(work(id))}`,
      { headers: web },
    )
    expect(await kept.text()).not.toContain('Fridays')

    await suggests(page, id)
    await page.goto('/b/tasks')
    await page
      .getByRole('button', { name: /^Needs you/ })
      .first()
      .click()
    await expect(page.getByText(`${name} suggests 2 changes to what it remembers.`)).toBeVisible()
    await page.getByRole('link', { name: `Look at what ${name} suggests` }).click()
    await expect(textOf(page, work(id))).toBeVisible()
  })

  test('what is read in every chat is in the next chat, and what isn’t is not', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const { id, name } = await start(page)
    await page.getByLabel(`${name} reads it`).selectOption('When it is needed')
    await expect(page.getByText(/^0 of 9,200 characters/)).toBeVisible()
    const ask = async (title: string) => {
      const chat = await makeDirectChat(page, id, title)
      await page.goto(`/b?with=${id}&chat=${chat.id}`)
      await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
      await send(page, 'What do you know? [fake:recall]')
      await expect(streamOf(page)).toContainText('About its work', { timeout: 20_000 })
    }
    await ask('Named only')
    await expect(streamOf(page)).not.toContainText('Release notes go out on Fridays.')
    await page.goto(`/b/knowledge?note=${encodeURIComponent(work(id))}`)
    await page.getByLabel(`${name} reads it`).selectOption('In every chat')
    await expect(page.getByText(/^0 of 9,200 characters/)).toHaveCount(0)
    await ask('With the text')
    await expect(streamOf(page)).toContainText('Release notes go out on Fridays.')
  })
})

test.describe('with the keyboard', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('to the folder, into its menu, and two facts one after the other', async ({ page }) => {
    const { id, name } = await start(page)
    const folder = row(page, `${name}, 1 inside`)
    await folder.focus()
    await page.keyboard.press('Shift+F10')
    const first = page.getByRole('menuitem', { name: 'New note inside…' })
    await expect(first).toBeFocused()
    await page.keyboard.press('End')
    await expect(page.getByRole('menuitem', { name: /can’t be renamed or deleted/ })).toBeFocused()
    await page.keyboard.press('Escape')
    await folder.focus()
    await page.keyboard.press('F2')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    const line = page.getByRole('textbox', { name: `Something ${name} should remember` })
    await line.focus()
    for (const fact of ['Writes short answers.', 'Works in the morning.']) {
      await page.keyboard.insertText(fact)
      await page.keyboard.press('Enter')
      await expect(textOf(page, work(id))).toContainText(fact)
      await expect(line).toBeFocused()
      await expect(line).toHaveValue('')
    }
    // Shaped like a key, and none.
    const key = `AIza${'x'.repeat(35)}`
    await page.keyboard.insertText(key)
    await page.keyboard.press('Enter')
    await expect(page.getByText('Keys and passwords are not kept in memory.')).toBeVisible()
    await expect(line).toHaveValue(key)
  })
})

test.describe('with a finger', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('from the agent’s page to its note, the sheet with the bar, and 44 px everywhere', async ({
    page,
  }) => {
    const { id, name } = await start(page, false)
    await page.goto(`/b/agents/${id}`)
    await page.getByRole('link', { name: 'Open its note in Knowledge' }).tap()
    await expect(textOf(page, work(id))).toBeVisible()
    await page.getByRole('button', { name: 'Properties', exact: true }).tap()
    const sheet = page.getByRole('dialog', { name: 'Properties' })
    await expect(sheet.getByRole('meter')).toBeVisible()
    await sheet.getByLabel(`${name} reads it`).selectOption('When it is needed')
    await expect(sheet.getByText(/^0 of 9,200 characters/)).toBeVisible()
    await sheet.getByRole('button', { name: 'Close' }).tap()
    const line = page.locator('.kn-mem-add')
    const small = await line
      .locator('input, button')
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height))
    for (const height of small) expect(height).toBeGreaterThanOrEqual(43.5)
    await line.getByRole('textbox').fill('Likes tea')
    await line.getByRole('button', { name: 'Add' }).tap()
    await expect(textOf(page, work(id))).toContainText('Likes tea')
    await noSideways(page)
  })
})

if (shots)
  for (const width of [390, 1000, 1440, 1920])
    for (const colorScheme of ['dark', 'light'] as const)
      test(`pictures at ${width}px, ${colorScheme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ colorScheme })
        const { id, name, shared } = await start(page)
        const shot = async (what: string) => {
          await noSideways(page)
          await page.screenshot({ path: `${shots}/${what}-${width}-${colorScheme}.png` })
        }
        await expect(textOf(page, work(id))).toBeVisible()
        const line = page.getByRole('textbox', { name: `Something ${name} should remember` })
        await expect(line).toBeInViewport({ ratio: 1 })
        await shot('note')
        const properties = page.getByRole('button', { name: 'Properties', exact: true })
        if (await properties.isVisible()) {
          await properties.click()
          await expect(page.getByRole('meter')).toBeVisible()
          await shot('properties')
          await page.getByRole('button', { name: 'Close' }).click()
        }
        await page.getByRole('button', { name: 'Note actions' }).click()
        await page.getByRole('menuitem', { name: 'Forget this note…' }).click()
        await expect(page.getByRole('button', { name: 'Forget it' })).toBeEnabled()
        await shot('forget')
        await page.getByRole('button', { name: 'Keep it' }).click()
        if (width === 390 || width === 1440) {
          if (width === 390) await properties.click()
          await page.getByRole('button', { name: 'History' }).click()
          await page.getByRole('button', { name: 'Forget a line…' }).click()
          await page.getByLabel('Release notes go out on Fridays.').check()
          await shot('forget-line')
          await page.getByRole('button', { name: 'Keep it' }).click()
          if (width === 390) await page.getByRole('button', { name: 'Close' }).click()
        }
        if (width === 390) {
          await page.getByRole('button', { name: '‹ Files' }).click()
          await expect(row(page, `${name}, 1 inside`)).toBeVisible()
          await shot('tree')
        }
        if (width === 390 || width === 1440) {
          // Git has had this one: the question says so.
          await page.goto(`/b/knowledge?note=${encodeURIComponent(shared)}`)
          await page.getByRole('button', { name: 'Note actions' }).click()
          await page.getByRole('menuitem', { name: 'Rename or move…' }).click()
          await page.getByLabel('New path').fill(`Memory/${id}/Plan`)
          await expect(page.getByRole('dialog')).toContainText(IN_GIT)
          await shot('move-in')
          await suggests(page, id)
          await page.goto('/b/needs-you')
          await expect(page.getByText(`${name} suggests 2 changes`)).toBeVisible()
          await shot('bell')
        }
        await page.goto(`/b/agents/${id}#agent-memory`)
        await expect(page.getByRole('meter')).toBeVisible()
        await page.locator('#agent-memory').scrollIntoViewIfNeeded()
        await shot('agent')
      })
