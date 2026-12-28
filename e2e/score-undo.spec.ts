import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { openWorker, send } from './score-worker.ts'

// RT.U4-12: what a real run of Score's own agent wrote is undone from its chat, byte for byte, and brought back. On the server of
// Score's own agents, where `[fake:write …]` reads, writes and edits real files. SCORE_CODE_OUT=<folder> keeps the pictures.

const out = process.env.SCORE_CODE_OUT
const web = { 'x-score-client': 'web' }
const WRITTEN = '# Final\n\nWritten by an agent.\n'
const MINE = 'My own notes.\r\n\r\nWith a second line.\r\n'

const isChanges = (url: URL | string) =>
  /^\/api\/code\/messages\/[^/]+\/changes$/.test(new URL(url).pathname)
const addressOf = (id: string, path: string) => `/api/agents/${id}/workspace/file?path=${path}`
async function put(page: Page, id: string, path: string, content: string, etag: string | null) {
  const data = { content, etag }
  const answer = await page.request.put(addressOf(id, path), { headers: web, data })
  expect(answer.ok(), await answer.text()).toBe(true)
}
/** Null: there is no such file. */
async function read(page: Page, id: string, path: string) {
  const answer = await page.request.get(addressOf(id, path), { headers: web })
  if (answer.status() === 404) return null
  return {
    content: (await answer.body()).toString('utf8'),
    etag: answer.headers()['etag']!.replaceAll('"', ''),
  }
}

for (const width of [390, 1440])
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 } })
    const card = (page: Page) => page.getByRole('region', { name: 'Changed files' }).last()
    async function look(page: Page, name: string) {
      await card(page).scrollIntoViewIfNeeded()
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(wide).toBe(0)
      if (!out) return
      mkdirSync(out, { recursive: true })
      await page.screenshot({ path: join(out, `undo-${name}-${width}.png`) })
    }

    test('NEW U4-12a: a run writes over a file and makes one: undo puts both back, Redo brings them again', async ({
      page,
    }) => {
      const id = await openWorker(page)
      await put(page, id, 'notes.md', MINE, null)
      await send(page, 'Write it [fake:write notes.md made.md]')
      await expect(card(page)).toContainText('Changed 2 files', { timeout: 30_000 })
      expect((await read(page, id, 'notes.md'))?.content).toBe(WRITTEN)
      const undo = card(page).getByRole('button', { name: 'Undo these changes' })
      await expect(undo).toBeVisible({ timeout: 20_000 })
      await look(page, 'stands')
      await undo.click()
      await expect(card(page)).toContainText('Changes undone')
      expect((await read(page, id, 'notes.md'))?.content).toBe(MINE)
      expect(await read(page, id, 'made.md')).toBeNull()
      await look(page, 'undone')
      await card(page).getByRole('button', { name: 'Redo' }).click()
      await expect(undo).toBeVisible()
      expect((await read(page, id, 'notes.md'))?.content).toBe(WRITTEN)
      expect((await read(page, id, 'made.md'))?.content).toBe(WRITTEN)

      // The person goes on with it: nothing of theirs is written over.
      const now = await read(page, id, 'made.md')
      // The card hears of it by itself, and then has no button any more: here the press comes before that.
      const pressed = page.waitForRequest((one) => one.method() === 'POST' && isChanges(one.url()))
      await page.route(isChanges, async (route) => {
        if (route.request().method() === 'GET') await pressed
        await route.continue()
      })
      await put(page, id, 'made.md', 'Mine now.\n', now!.etag)
      await undo.click()
      await expect(card(page)).toContainText('Changed since. Look in Code.')
      expect((await read(page, id, 'made.md'))?.content).toBe('Mine now.\n')
      expect((await read(page, id, 'notes.md'))?.content).toBe(WRITTEN)
      await look(page, 'since')
    })

    test('NEW U4-12e: of a file that may hold a key there is no copy, and the card says so', async ({
      page,
    }) => {
      const id = await openWorker(page)
      await put(page, id, 'notes.md', MINE, null)
      await send(page, 'Write it [fake:write-key notes.md]')
      await expect(card(page)).toContainText(
        'Can’t be undone here: “notes.md” may hold a key, so Score kept no copy of it.',
        { timeout: 30_000 },
      )
      await expect(card(page).getByRole('button')).toHaveCount(0)
      await look(page, 'key')
    })
  })
