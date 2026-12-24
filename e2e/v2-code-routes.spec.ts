import { expect, test, type Page } from '@playwright/test'
import { pair } from './pair.ts'

// RT.U4-9: Code behind the running server, in plain fake mode. Files work; what needs a box says so, and nothing hangs.
const button = (page: Page) => page.getByRole('button', { name: 'Git', exact: true })
const SENTENCE = 'Score has no sandbox in its fake mode.'

test('from the rail to a file of an agent, saved, and one sentence where a box is needed', async ({
  page,
}) => {
  await pair(page)
  await page.goto('/b')
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Code', exact: true })
    .click()
  await expect(page).toHaveURL(/\/b\/code$/)
  await button(page).click()
  await expect(page.getByText(SENTENCE).first()).toBeVisible()

  await page.goto('/b/code/agent%3Areviewer?path=notes%2Ftodo.md&line=2')
  const text = page.getByRole('textbox', { name: 'Text of notes/todo.md' })
  await expect(text).toBeVisible()
  // The address leads there once.
  await expect(page).toHaveURL(/\/b\/code\/agent%3Areviewer$/)
  await text.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.insertText('- [ ] a line from Code\n')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByRole('tab', { name: 'todo.md', exact: true })).toBeVisible()
  const file = '/api/agents/reviewer/workspace/file?path=notes%2Ftodo.md'
  await expect.poll(async () => (await page.request.get(file)).text()).toContain('a line from Code')
  await expect(page.getByRole('textbox', { name: 'Command' })).toHaveCount(0)
})

test('a folder that isn’t there any more says so', async ({ page }) => {
  await pair(page)
  await page.goto('/b/code/project%3Anothing')
  await expect(page.getByRole('heading', { name: 'Code' })).toBeAttached()
  await expect(page.locator('.code-page')).toContainText(/removed|isn’t|find/)
})
