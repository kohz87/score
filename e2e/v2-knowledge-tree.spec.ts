import { expect, test, type Page } from '@playwright/test'
import { pair } from './pair.ts'
import { unique } from './bold-library-helpers.ts'

// RT.U2-12: Knowledge as a file tree with folders and tags, by mouse, keyboard and finger.
test.use({ reducedMotion: 'reduce' })

const api = '/api/knowledge'
const headers = { 'X-Score-Client': 'web' }
const row = (page: Page, name: string | RegExp) => page.getByRole('treeitem', { name })
const editor = (page: Page, path: string) => page.getByLabel(`Contents of ${path}`)

async function write(page: Page, path: string, body: string) {
  const done = await page.request.put(`${api}/notes/${encodeURI(path)}`, {
    headers,
    data: { body, etag: null },
  })
  expect(done.ok()).toBe(true)
}
const read = async (page: Page, path: string) =>
  (await (await page.request.get(`${api}/notes/${encodeURI(path)}`)).json()) as {
    body: string
    tags: string[]
    frontmatter: Record<string, unknown>
    access: string
    links: { path: string | null }[]
  }

/** Two folders of their own, so tests beside each other never meet. */
async function start(page: Page, open = true) {
  await pair(page)
  const id = unique().slice(5)
  const [a, b] = [`a-${id}`, `b-${id}`]
  await write(
    page,
    `${a}/Plan ${id}.md`,
    `---\nowner: lead\ntags: [old-${id}]\n---\n# Plan ${id}\n`,
  )
  await write(
    page,
    `${a}/Links ${id}.md`,
    `# Links ${id}\n\nSee [[Plan ${id}]] and [[${a}/Plan ${id}]].\n`,
  )
  const made = await page.request.post(`${api}/folders`, { headers, data: { path: b } })
  expect(made.ok()).toBe(true)
  await page.addInitScript(() => localStorage.setItem('score.knowledge.mode', 'edit'))
  await page.goto(
    open ? `/b/knowledge?note=${encodeURIComponent(`${a}/Plan ${id}.md`)}` : '/b/knowledge',
  )
  await expect(page.getByRole('tree')).toBeVisible()
  return { id, a, b }
}

test.describe('with a mouse', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a note is dragged into another folder; the links follow, the open folders are remembered', async ({
    page,
  }) => {
    const { id, a, b } = await start(page)
    await row(page, `Plan ${id}`).dragTo(row(page, `${b}, 0 inside`))
    await expect(
      page.getByText(`Moved to ${b}/Plan ${id}.md. Updated links in 1 note.`),
    ).toBeVisible()
    await expect(editor(page, `${b}/Plan ${id}.md`)).toBeVisible()
    const links = await read(page, `${a}/Links ${id}.md`)
    expect(links.body).not.toContain(`${a}/Plan`)
    expect(links.links.map((link) => link.path)).toEqual([`${b}/Plan ${id}.md`])
    await expect(row(page, `Plan ${id}`)).toHaveAttribute('aria-selected', 'true')
    await row(page, `${a}, 1 inside`).click()
    await expect(row(page, `${a}, 1 inside`)).toHaveAttribute('aria-expanded', 'false')
    await page.reload()
    await expect(row(page, `${b}, 1 inside`)).toHaveAttribute('aria-expanded', 'true')
    await expect(row(page, `${a}, 1 inside`)).toHaveAttribute('aria-expanded', 'false')
  })

  test('a folder is dragged into another, with what is in it', async ({ page }) => {
    const { id, a, b } = await start(page)
    await row(page, `${a}, 2 inside`).dragTo(row(page, `${b}, 0 inside`))
    await expect(editor(page, `${b}/${a}/Plan ${id}.md`)).toBeVisible()
    await expect(row(page, `${b}, 2 inside`)).toBeVisible()
    await expect(row(page, `${a}, 2 inside`)).toHaveAttribute('aria-level', '2')
  })

  test('tags are added and taken away beside the note, stay in its file, and find it', async ({
    page,
  }) => {
    const { id, a } = await start(page)
    const field = page.getByRole('combobox', { name: 'Tags' })
    await field.fill(`Über ${id}`)
    await field.press('Enter')
    await expect(page.getByRole('button', { name: `Remove tag über-${id}` })).toBeVisible()
    await page.getByRole('button', { name: `Remove tag old-${id}` }).click()
    await expect(page.getByRole('button', { name: `Remove tag old-${id}` })).toHaveCount(0)
    const note = await read(page, `${a}/Plan ${id}.md`)
    expect(note.tags).toEqual([`über-${id}`])
    expect(note.frontmatter).toMatchObject({ owner: 'lead' })

    // The editor still saves over it without a question: nobody changed the text.
    await editor(page, `${a}/Plan ${id}.md`).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText('\nmore words\n')
    await expect
      .poll(async () => (await read(page, `${a}/Plan ${id}.md`)).body)
      .toContain('more words')
    await expect(page.getByTestId('conflict')).toHaveCount(0)
    expect((await read(page, `${a}/Plan ${id}.md`)).tags).toEqual([`über-${id}`])

    await page.getByRole('button', { name: `#über-${id}, 1 note` }).click()
    const list = page.getByRole('region', { name: `Notes with #über-${id}` })
    await expect(list.getByRole('button', { name: `Plan ${id}` })).toContainText(a)
    await page.getByPlaceholder('Search notes and tags').fill(`#über-${id}`)
    const found = page.getByRole('region', { name: 'Search results' })
    await expect(found.getByRole('listitem')).toHaveCount(1)
    await found.getByRole('button', { name: 'Show folders' }).click()
    await expect(page.getByRole('tree')).toBeVisible()
  })

  test('deleting a folder says where its notes go, and they are there', async ({ page }) => {
    const { id, a } = await start(page)
    await row(page, `${a}, 2 inside`).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete, and move its 2 notes to Inbox…' }).click()
    const dialog = page.getByRole('dialog', { name: `Delete the folder ${a}?` })
    await expect(dialog).toContainText('Its 2 notes move to the Inbox')
    await dialog.getByRole('button', { name: 'Delete folder, keep the notes' }).click()
    await expect(page.getByText(`Deleted the folder ${a}. Moved 2 to Inbox.`)).toBeVisible()
    await expect(row(page, new RegExp(`^${a},`))).toHaveCount(0)
    await expect(editor(page, `Inbox/Plan ${id}.md`)).toBeVisible()
  })

  test('two windows: a move in one leaves the newer text of the other alone', async ({
    page,
    context,
  }) => {
    const { id, a, b } = await start(page)
    const other = await context.newPage()
    await other.goto(`/b/knowledge?note=${encodeURIComponent(`${a}/Links ${id}.md`)}`)
    await editor(other, `${a}/Links ${id}.md`).click()
    await other.keyboard.press('Control+End')
    await other.keyboard.insertText('\nwritten in the other window\n')
    await page.getByLabel('Folder', { exact: true }).selectOption(b)
    await expect(editor(page, `${b}/Plan ${id}.md`)).toBeVisible()
    // Either the text came first and the link in it was rewritten, or the window asks. It is never gone.
    await expect
      .poll(async () => {
        const saved = (await read(page, `${a}/Links ${id}.md`)).body.includes('the other window')
        return saved || (await other.getByTestId('conflict').isVisible())
      })
      .toBe(true)
    await expect(editor(other, `${a}/Links ${id}.md`)).toContainText('written in the other window')
  })
})

test.describe('with the keyboard', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('arrows, Enter, the menu key and the property Folder do all that dragging does', async ({
    page,
  }) => {
    const { id, a, b } = await start(page)
    await row(page, `Plan ${id}`).focus()
    await page.keyboard.press('ArrowLeft')
    await expect(row(page, `${a}, 2 inside`)).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(row(page, `Plan ${id}`)).toHaveCount(0)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(row(page, `Links ${id}`)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(editor(page, `${a}/Links ${id}.md`)).toBeVisible()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Shift+F10')
    await expect(page.getByRole('menuitem').first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.getByLabel('Folder', { exact: true }).focus()
    await page.getByLabel('Folder', { exact: true }).selectOption(b)
    await expect(editor(page, `${b}/Links ${id}.md`)).toBeVisible()

    // Agents may: what is set here is what the server keeps.
    await page.getByLabel('Agents may').selectOption('Not see it')
    await expect.poll(async () => (await read(page, `${b}/Links ${id}.md`)).access).toBe('none')
  })
})

test.describe('with a finger', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the tree fills the page, ‹ Files leads back, properties are a sheet, targets are 44 px', async ({
    page,
  }) => {
    const { id, a, b } = await start(page, false)
    const nav = page.getByRole('navigation', { name: 'Library notes' })
    expect((await nav.boundingBox())!.width).toBeGreaterThan(330)
    await row(page, `${a}, 2 inside`).tap()
    await expect(row(page, `Plan ${id}`)).toBeVisible()
    await page.getByRole('button', { name: `#old-${id}, 1 note` }).scrollIntoViewIfNeeded()
    const small = await nav
      .locator('button:visible, [role="treeitem"]:visible')
      .evaluateAll((all) =>
        all
          .map((one) => ({ name: one.textContent, box: one.getBoundingClientRect() }))
          .filter(({ box }) => box.height < 43.5 || box.width < 43.5)
          .map(({ name, box }) => `${name} ${box.width}×${box.height}`),
      )
    expect(small).toEqual([])

    await row(page, `Plan ${id}`).tap()
    await expect(editor(page, `${a}/Plan ${id}.md`)).toBeVisible()
    await expect(nav).toBeHidden()
    await page.getByRole('button', { name: 'Properties', exact: true }).tap()
    const sheet = page.getByRole('dialog', { name: 'Properties' })
    await sheet.getByLabel('Folder', { exact: true }).selectOption(b)
    await expect(editor(page, `${b}/Plan ${id}.md`)).toBeVisible()
    if (await sheet.isVisible()) await sheet.getByRole('button', { name: 'Close' }).tap()
    await page.getByRole('button', { name: '‹ Files' }).tap()
    await expect(row(page, `${b}, 1 inside`)).toBeVisible()
    await page.getByRole('button', { name: `#old-${id}, 1 note` }).tap()
    await expect(page.getByRole('region', { name: `Notes with #old-${id}` })).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0)
  })
})
