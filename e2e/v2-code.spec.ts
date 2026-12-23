import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import {
  FEED_PATH,
  FILES,
  sampleCode,
  TestCode,
  TestFolder,
} from '../apps/web/src/bold/code/code-test-server.ts'
import { checkCards, checkEdges, checkGaps, checkLists, checkRows } from './alignment-checks.ts'
import { exceptions } from './alignment-exceptions.ts'
import { installGeometry } from './alignment-geometry.ts'
import { buildWithCode, dropBuild } from './apps-build.ts'
import { serveCode } from './code-app.ts'
import { pair } from './pair.ts'

// RT.U4-7: Code in the browser people have: its columns and sheets, the keyboard, and a text that waits for its save.
// SCORE_CODE_OUT=<folder> keeps the pictures.

test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })
let built: string
test.beforeAll(async () => {
  built = await buildWithCode()
})
test.afterAll(() => dropBuild(built))
const out = process.env.SCORE_CODE_OUT
const PAGE = '/b/code/project%3Ascore'

async function start(page: Page, path: string | null = FEED_PATH, sample = sampleCode()) {
  await pair(page)
  const { tell } = await serveCode(page, sample.code, built)
  await page.goto(path === null ? PAGE : `${PAGE}?path=${encodeURIComponent(path)}`)
  if (path) await expect(text(page, path)).toBeVisible()
  const changed = () => tell('code.folder.changed', { folder: 'project:score' })
  return { ...sample, tell, changed }
}
const text = (page: Page, path = FEED_PATH) =>
  page.getByRole('textbox', { name: `Text of ${path}` })
const command = (page: Page) => page.getByRole('textbox', { name: 'Command' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function replace(page: Page, words: string) {
  await text(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(words)
}

async function lines(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(installGeometry, exceptions)
  const found: string[] = []
  for (const check of [checkCards, checkLists, checkRows, checkGaps, checkEdges])
    found.push(...(await page.evaluate(check)))
  return found
}

for (const [width, height, tree, side] of [
  [1440, 900, 220, 320],
  [1280, 800, 220, 280],
  [1180, 800, 180, 280],
  [900, 800, null, null],
  [390, 844, null, null],
] as const)
  for (const scheme of ['dark', 'light'] as const)
    test(`every state stands on its lines at ${width} px, ${scheme}`, async ({ page }) => {
      test.setTimeout(120_000)
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme })
      await page.clock.setFixedTime('2026-12-23T08:00:00.000Z')
      const { score, tell, changed } = await start(page)
      const all: Record<string, string[]> = {}
      const look = async (name: string) => {
        let found = await lines(page)
        await expect(async () => {
          const before = found
          found = await lines(page)
          expect(found).toEqual(before)
        }).toPass({ timeout: 15_000, intervals: [300] })
        // The page is one screen, and nothing sticks out of it.
        const { size, under } = await page.evaluate(() => {
          const { scrollWidth, scrollHeight } = document.documentElement
          const field = document.querySelector('.code-term-field')!
          const { left, bottom } = field.getBoundingClientRect()
          const top = document.elementFromPoint(left + 40, bottom - 8)
          const sheet = document.querySelector('dialog[open]')
          return { size: [scrollWidth, scrollHeight], under: !sheet && !field.contains(top) }
        })
        if (under) found.push('something lies over the field of the terminal')
        if (size[0]! > width || size[1]! > height) found.push(`${size.join(' by ')} px large`)
        if (found.length) all[name] = found
        if (out) await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) })
      }
      const box = async (name: string) =>
        (await page.getByRole('complementary', { name }).boundingBox())!
      const sheet = async (name: 'Files' | 'Git', run: () => Promise<void>) => {
        if (tree !== null) return run()
        await button(page, name).click()
        await expect(page.getByRole('dialog', { name })).toBeVisible()
        await run()
      }
      const away = async (name: 'Files' | 'Git') => {
        if (tree === null) await page.getByRole('dialog', { name }).getByRole('button', { name: 'Close' }).click() // prettier-ignore
      }
      await expect(page.getByText('is in this file')).toBeVisible()
      await expect(page.getByText('1 commit ago')).toBeVisible()
      await look('file')
      if (tree !== null) {
        expect((await box('Files')).width).toBe(tree)
        expect((await box('Git')).width).toBe(side)
        expect((await page.locator('.code-term').boundingBox())!.height).toBe(190)
      }
      await sheet('Files', () => look('tree'))
      // A name four folders deep is still whole in the narrowest column.
      const cut = await page
        .locator('.code-row .code-ell')
        .evaluateAll((names) => names.filter((one) => one.scrollWidth > one.clientWidth).length)
      expect(cut).toBe(0)
      await page.getByRole('treeitem', { name: 'feed.ts, changed' }).hover()
      await button(page, 'More for feed.ts').click()
      await expect(page.getByRole('menuitem', { name: 'Rename…' })).toBeFocused()
      await look('menu')
      await page.getByRole('menuitem', { name: 'Rename…' }).click()
      await look('rename')
      await button(page, 'Cancel').click()
      await away('Files')
      await sheet('Git', () => look('git'))
      await away('Git')

      await button(page, `Folder: score`).click()
      await look('folders')
      await page.keyboard.press('Escape')

      await replace(page, FILES[FEED_PATH]!.replace('a.seq - b.seq', 'a.id - b.id'))
      await expect(page.getByRole('tab', { name: 'feed.ts, not saved' })).toBeVisible()
      await look('not-saved')
      await button(page, 'Close feed.ts').click()
      await look('close')
      await button(page, 'Cancel').click()
      score.files.set(FEED_PATH, FILES[FEED_PATH]!.replace('a.seq', 'a.number'))
      await changed()
      await expect(page.getByText('builder changed this file since you opened it.')).toBeVisible()
      await look('conflict')
      await button(page, 'Compare').click()
      await look('compare')
      await button(page, 'Take theirs').click()
      score.files.delete(FEED_PATH)
      await changed()
      await expect(button(page, 'Save again as a new file')).toBeVisible()
      await look('gone')
      await button(page, 'Save again as a new file').click()
      await expect(button(page, 'Save again as a new file')).toHaveCount(0)

      await page.locator('.cm-lineNumbers .cm-gutterElement', { hasText: /^3$/ }).click()
      await page.getByRole('textbox', { name: 'Comment on line 3' }).fill('What is a room here?')
      await look('comment')
      await button(page, 'Add comment').click()
      await expect(page.getByText('Sent to builder')).toBeVisible()
      await look('comments')

      const run = async (line: string) => {
        await command(page).fill(line)
        await command(page).press('Enter')
      }
      await run('pnpm build')
      await expect(button(page, 'Stop')).toBeVisible()
      Object.assign(score.commands.at(-1)!, { output: 'building…\n' })
      await tell('code.command.updated', { folder: 'project:score', id: 'command-2' })
      await expect(page.getByText('building…')).toBeVisible()
      await look('running')
      await button(page, 'Stop').click()
      await expect(page.getByText('You stopped it.')).toBeVisible()
      await run('rm -rf dist')
      await expect(button(page, 'Refuse')).toBeFocused()
      await look('asks')
      await button(page, 'Later').click()
      await expect(page.getByText('Command waits for your answer.')).toBeVisible()
      await look('asks-row')
      expect(all).toEqual({})
    })

for (const width of [1440, 390])
  for (const scheme of ['dark', 'light'] as const)
    test(`places without a file, a box or a folder at ${width} px, ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: scheme })
      const off = { state: 'off', reason: 'Docker isn’t ready on this computer.' } as const
      const missing = 'That folder doesn’t exist on this machine.'
      const score = new TestFolder({
        ...{ ref: 'project:score', name: 'score', box: off, writable: false },
      })
      score.other.set('demo.mp4', { size: 81_234_567, reason: 'too_large' })
      const closed = new TestFolder({
        ...{ ref: 'agent:builder', name: 'builder', root: null, box: off, writable: false },
        git: { state: 'refused', reason: missing },
      })
      const code = new TestCode([closed, score])
      await start(page, null, { code, score })
      const all: Record<string, string[]> = {}
      const look = async (name: string) => {
        const found = await lines(page)
        if (found.length) all[name] = found
        if (out) await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) })
      }
      await expect(page.getByText('Choose a file to read or change it.')).toBeVisible()
      await look('no-file')
      await page.goto(`${PAGE}?path=demo.mp4`)
      await expect(page.getByText('This file is too large to open here (77.5 MB).')).toBeVisible()
      await look('too-large')
      await page.goto(`${PAGE}?path=package.json`)
      await expect(page.getByText(/so you can only read here/)).toBeVisible()
      await look('read-only')
      await page.goto('/b/code/agent%3Abuilder')
      await expect(page.getByText(missing).first()).toBeVisible()
      await look('no-folder')
      await page.goto('/b/code/project%3Agone')
      await expect(page.getByText(/isn’t there any more/)).toBeVisible()
      await look('gone-folder')
      code.folders.splice(0)
      await page.goto('/b/code')
      await expect(page.getByText(/No folders yet/)).toBeVisible()
      await look('no-folders')
      expect(all).toEqual({})
    })

test('the keyboard goes from the tree into the text, on to the terminal, and back', async ({
  page,
}) => {
  await start(page, null)
  const row = (name: string) => page.getByRole('treeitem', { name, exact: true })
  await row('apps').focus()
  await page.keyboard.press('ArrowDown')
  await expect(row('docs')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(row('upgrade-2.4.md')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  const doc = text(page, 'docs/upgrade-2.4.md')
  await expect(doc).toBeFocused()
  const before = await doc.innerText()
  await page.keyboard.press('Tab')
  await expect(doc).toBeFocused()
  await expect(page.getByRole('tab', { name: /not saved/ })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => doc.innerText()).toBe(before)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Tab')
  await expect(doc).not.toBeFocused()
  const until = async (key: string, there: ReturnType<typeof row>) => {
    for (let i = 0; i < 20; i++) {
      if (await there.evaluate((one) => one === document.activeElement)) return
      await page.keyboard.press(key)
    }
    await expect(there).toBeFocused()
  }
  await until('Tab', command(page))
  await until('Shift+Tab', doc)
  await page.keyboard.press('Escape')
  await until('Shift+Tab', row('upgrade-2.4.md'))
  // The menu of the row, by key, and back to the row.
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Rename…' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(row('upgrade-2.4.md')).toBeFocused()
})

test('a text that isn’t saved is there after a reload, and Ctrl+S saves it', async ({ page }) => {
  const { score } = await start(page)
  await replace(page, 'mine')
  await page.reload()
  await expect(text(page)).toHaveText('mine')
  await text(page).click()
  await page.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => score.files.get(FEED_PATH)).toBe('mine')
  await expect(page.getByRole('tab', { name: 'feed.ts', exact: true })).toBeVisible()
})

test('the place stays when the file changes under the reader', async ({ page }) => {
  const sample = sampleCode()
  const long = Array.from({ length: 400 }, (_, at) => `line ${at + 1}`).join('\n')
  sample.score.files.set(FEED_PATH, long)
  const { score, changed } = await start(page, FEED_PATH, sample)
  const scroller = page.locator('.cm-scroller')
  await scroller.evaluate((one) => (one.scrollTop = 3000))
  await expect.poll(() => scroller.evaluate((one) => one.scrollTop)).toBe(3000)
  score.files.set(FEED_PATH, `${long}\nand one more`.replace('line 170\n', 'line 170 is another\n'))
  await changed()
  await expect(page.getByText('line 170 is another')).toBeVisible()
  expect(await scroller.evaluate((one) => one.scrollTop)).toBe(3000)
})
