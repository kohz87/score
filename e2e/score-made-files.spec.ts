import { expect, test, type Page } from '@playwright/test'
import { streamOf } from './bold-chat-helpers.ts'
import { openWorker, send } from './score-worker.ts'
import { panel } from './v2-panel-helpers.ts'

// RT.U1-22: a file that an agent makes with a command is in the chat's Files and Results, and its path in the text opens it.
// On the server of Score's own agents, where `[fake:save …]` runs a made-up command that writes real files.

test.use({ viewport: { width: 1440, height: 900 } })
const tab = (page: Page, name: string) => panel(page).getByRole('tab', { name }).click()
const row = (page: Page, name: RegExp) => panel(page).getByRole('treeitem', { name })

test('NEW U1-22a: a page saved by a command is listed while the chat is open, and its path opens it', async ({
  page,
}) => {
  await openWorker(page)
  await tab(page, 'Files')
  await expect(panel(page).getByText('Nothing made in this chat yet.')).toBeVisible()
  await send(page, 'Save a page [fake:save coffee.html notes.md]')
  await expect(row(page, /coffee\.html/)).toBeVisible({ timeout: 20_000 })
  await expect(row(page, /notes\.md/)).toBeVisible()
  await tab(page, 'Results')
  const listed = panel(page).getByTestId('files-results')
  await expect(listed.getByRole('link', { name: /coffee\.html/ })).toBeVisible()

  // The path as the agent wrote it; one that isn't there stays words.
  await expect(streamOf(page).getByText('not-there.html').last()).toBeVisible()
  await expect(streamOf(page).getByRole('link', { name: /not-there/ })).toHaveCount(0)
  await streamOf(page).getByRole('link', { name: '/workspace/coffee.html' }).last().click()
  await expect(page.getByTestId('panel-file')).toBeVisible()
  await expect(page.getByTestId('panel-file').locator('iframe')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/b')
})

test('U22-l: of very many files Results lists the few to open and leads to Files for the rest', async ({
  page,
}) => {
  await openWorker(page)
  const many = Array.from({ length: 38 }, (_, index) => `part-${index}.js`)
  await send(page, `Build it [fake:save index.html ${many.join(' ')}]`)
  await tab(page, 'Results')
  const more = panel(page).getByRole('button', { name: '38 more files' })
  await expect(more).toBeVisible({ timeout: 20_000 })
  await more.click()
  await expect(row(page, /index\.html/)).toBeVisible()
  await expect(row(page, /part-37\.js/)).toBeVisible()
})

test('a chat that made nothing says what the agent’s folder holds, and one press shows it', async ({
  page,
}) => {
  const id = await openWorker(page)
  for (const path of ['a.html', 'b.md', 'c.csv'])
    expect(
      (
        await page.request.put(`/api/agents/${id}/workspace/file?path=${path}`, {
          headers: { 'x-score-client': 'web' },
          data: { content: 'x', etag: null },
        })
      ).ok(),
    ).toBe(true)
  await tab(page, 'Files')
  await expect(panel(page).getByText(/’s folder has 3 files\.$/)).toBeVisible()
  await expect(row(page, /a\.html/)).toHaveCount(0)
  await panel(page)
    .getByRole('button', { name: /^Open .*’s folder$/ })
    .click()
  await expect(row(page, /b\.md/)).toBeVisible()
})
