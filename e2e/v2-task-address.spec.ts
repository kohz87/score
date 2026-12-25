import { expect, test, type Page } from '@playwright/test'
import { pair } from './pair.ts'

// S5-3: a task has an address (`/b/tasks/:taskId`): a card gives it, Back and a reload keep to it, a link opens it, and one
// that is gone says so.

test.use({ reducedMotion: 'reduce' })
const headers = () => ({ 'x-score-client': 'web', 'Idempotency-Key': crypto.randomUUID() })
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Task details' })

for (const [width, height] of [
  [390, 844],
  [1440, 900],
  [1920, 1080],
] as const)
  test(`a task's address opens it at ${width}, with Back, reload and a word when it is gone`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height })
    await pair(page)
    const title = `Read the guide at ${width}`
    const made = await page.request.post('/api/tasks', { headers: headers(), data: { title } })
    const { id } = (await made.json()) as { id: string }
    const here = new RegExp(`/b/tasks/${id}$`)
    const heading = sheet(page).getByRole('heading', { name: title })

    await page.goto('/b/tasks')
    const card = page.locator(`[data-task-card="${id}"]`).getByRole('button', { name: title })
    await card.click()
    await expect(heading).toBeVisible()
    await expect(page).toHaveURL(here)
    await page.screenshot({ path: info.outputPath(`task-${width}.png`) })
    await page.goBack()
    await expect(sheet(page)).toHaveCount(0)
    await expect(page).toHaveURL(/\/b\/tasks$/)
    await page.goForward()
    await expect(heading).toBeVisible()
    await page.reload()
    await expect(heading).toBeVisible()
    await page.getByRole('button', { name: 'Close task details' }).click()
    await expect(sheet(page)).toHaveCount(0)
    await expect(page).toHaveURL(/\/b\/tasks$/)

    // From a link, with no board before it: closing leaves the board, and Back leads to where the link stood.
    await page.goto('/b/agents')
    await page.goto(`/b/tasks/${id}`)
    await expect(heading).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(page).toHaveURL(/\/b\/tasks$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/b\/agents$/)

    await page.request.post(`/api/tasks/${id}/actions`, {
      ...{ headers: headers(), data: { action: 'archive' } },
    })
    await page.goto(`/b/tasks/${id}`)
    await expect(sheet(page)).toContainText(`“${title}” was archived, so it left the board.`)
    await expect(sheet(page)).toHaveCSS('outline-style', 'none')
    await page.screenshot({ path: info.outputPath(`task-gone-${width}.png`) })
    await page.goto('/b/tasks/st_none')
    await expect(sheet(page)).toContainText('This task isn’t here any more')
    const wide = () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    expect(await page.evaluate(wide)).toBeLessThanOrEqual(0)
    await sheet(page).getByRole('button', { name: 'Show the board' }).click()
    await expect(page.getByRole('region', { name: 'To do' })).toBeVisible()
    await expect(sheet(page)).toHaveCount(0)
  })
