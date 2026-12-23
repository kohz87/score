import { expect, test } from '@playwright/test'
import { pair } from './pair.ts'
import { goTo } from './shell.ts'

// 3.19.0: the Knowledge page against the fake adapter (it has knowledge notes).
test.use({ reducedMotion: 'reduce' })

const sizes = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const

for (const size of sizes) {
  test(`Knowledge from the navigation, open a note, search (${size.width}px)`, async ({ page }) => {
    await page.setViewportSize(size)
    await pair(page)
    await page.goto('/b')
    const phone = size.width < 600
    await goTo(page, 'Knowledge')
    await expect(page).toHaveURL(/\/b\/knowledge$/)
    await expect(page.getByRole('heading', { name: 'Knowledge', level: 1 })).toBeVisible()
    const folders = page.getByRole('group', { name: 'Folders' })
    await expect(folders.getByRole('button', { name: 'All', exact: true })).toBeVisible()

    const list = page.getByRole('navigation', { name: 'Library notes' })
    const first = list.locator('.bold-knowledge-row').first()
    await expect(first).toBeVisible()
    await first.click()
    await expect(page).toHaveURL(/\/b\/knowledge\?note=/)
    const modes = page.getByRole('group', { name: 'How the note is shown' })
    await expect(modes.getByRole('button')).toHaveText(
      phone ? ['Edit', 'Read'] : ['Edit', 'Split', 'Read'],
    )
    if (phone) await page.getByRole('button', { name: 'Note actions' }).click()
    await expect(
      page.getByRole(phone ? 'menuitem' : 'button', { name: 'Share to a chat' }),
    ).toBeVisible()
    if (phone) {
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: /Back to the notes/ }).click()
      await expect(folders).toBeVisible()
    }

    // Typing right after opening a note keeps the text (review: ?note= no longer clears the search box).
    await page.getByPlaceholder('Search knowledge').fill('a')
    await expect(page.getByRole('region', { name: 'Search results' })).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    )
    expect(overflow).toBe(false)
  })
}

test('the page is three columns from top to bottom: list, split note, what is known about it', async ({
  page,
}) => {
  await page.setViewportSize(sizes[0])
  await pair(page)
  await page.goto('/b/knowledge?note=Projects%2FRoadmap.md')
  const read = page.getByRole('region', { name: /, formatted$/ })
  await expect(read).toBeVisible()
  const boxes = []
  for (const part of ['.bold-library-nav', '.kn-edit-area', '.kn-read', '.kn-side'])
    boxes.push((await page.locator(part).boundingBox())!)
  // Side by side without gaps, each reaching the bottom of the window; the page itself never scrolls.
  for (const [index, box] of boxes.entries()) {
    expect(Math.abs(box.y + box.height - sizes[0].height)).toBeLessThanOrEqual(1)
    if (index > 0)
      expect(Math.abs(box.x - (boxes[index - 1]!.x + boxes[index - 1]!.width))).toBeLessThanOrEqual(
        1,
      )
  }
  for (const width of [1440, 1000]) {
    await page.setViewportSize({ width, height: 900 })
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight))
      .toBeLessThanOrEqual(0)
  }
  await page.setViewportSize(sizes[0])

  // Typing left shows formatted right; a list's marks stay inside the column.
  await page.locator('.kn-edit-area .cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n\n- split typing\n')
  const item = read.locator('.cm-lp-item', { hasText: 'split typing' })
  await expect(item).toBeVisible()
  const mark = (await item.locator('.cm-lp-bullet').boundingBox())!
  expect(mark.x).toBeGreaterThanOrEqual((await item.boundingBox())!.x)

  // Read takes the tools away, survives a reload, and Edit brings the live editor over the whole width.
  const mode = (name: string) => page.getByRole('button', { name, exact: true })
  await mode('Read').click()
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toHaveCount(0)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(mode('Read')).toHaveAttribute('aria-pressed', 'true')
  await expect(read.getByText('split typing')).toBeVisible()
  await mode('Edit').click()
  await expect(read).toHaveCount(0)
  await expect(page.locator('.kn-edit-area .cm-lp-h1').first()).toBeVisible()
})

test('a Team address leads to Agents', async ({ page }) => {
  await pair(page)
  await page.goto('/b/team/builder')
  await expect(page).toHaveURL(/\/b\/agents\/builder$/)
})
