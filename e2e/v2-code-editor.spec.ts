import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { FEED_PATH, FILES, sampleCode } from '../apps/web/src/bold/code/code-test-server.ts'
import { checkCards, checkEdges, checkGaps, checkLists, checkRows } from './alignment-checks.ts'
import { exceptions } from './alignment-exceptions.ts'
import { installGeometry } from './alignment-geometry.ts'
import { serveCode } from './code-app.ts'
import { pair } from './pair.ts'

// RT.U4-13: Code is an editor, and it shows: find and replace, going to a file or a line, the search in all files, and the keys.
// SCORE_CODE_OUT=<folder> keeps the pictures.

test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })
const out = process.env.SCORE_CODE_OUT
const PAGE = '/b/code/project%3Ascore'

async function start(page: Page, path = FEED_PATH, sample = sampleCode()) {
  await pair(page)
  await serveCode(page, sample.code)
  await page.goto(`${PAGE}?path=${encodeURIComponent(path)}`)
  await expect(text(page, path)).toBeVisible()
  return sample
}
const text = (page: Page, path = FEED_PATH) =>
  page.getByRole('textbox', { name: `Text of ${path}` })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const find = (page: Page) => page.getByRole('search', { name: 'Find in this file' })
const options = (page: Page) => page.getByRole('listbox', { name: 'Files' }).getByRole('option')
const chosen = (page: Page) => page.evaluate(() => getSelection()?.toString())
/** Every key on its own, as from a hand. */
const type = (page: Page, words: string) => page.keyboard.type(words)
/** Save is off while it writes too: what the file holds is asked with `expect.poll`. */
const saved = async (page: Page) => {
  await page.keyboard.press('ControlOrMeta+s')
  await expect(button(page, 'Save')).toBeDisabled()
}
/** What stands off its line, sticks out of the page, or is too small for a finger. */
async function wrong(page: Page, width: number) {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(installGeometry, exceptions)
  const found: string[] = []
  for (const check of [checkCards, checkLists, checkRows, checkGaps, checkEdges])
    found.push(...(await page.evaluate(check)))
  found.push(
    ...(await page.evaluate((small) => {
      const { scrollWidth, scrollHeight, clientWidth, clientHeight } = document.documentElement
      const bad = scrollWidth > clientWidth || scrollHeight > clientHeight ? ['the page scrolls'] : [] // prettier-ignore
      const shell = document.querySelector('.bold-shell')!
      if (shell.scrollTop !== 0) bad.push('the frame moved')
      if (!small) return bad
      const ours = '.code-bar button, .code-find button, .code-find input, .code-quick button, .code-quick input, .code-quick-row, .code-views button, .code-search button, .code-search input' // prettier-ignore
      for (const one of document.querySelectorAll<HTMLElement>(ours)) {
        const { width, height, left, right } = one.getBoundingClientRect()
        const name = one.ariaLabel ?? one.textContent
        if (height === 0) continue
        if (height < 44 || width < 44) bad.push(`${name}: ${width} by ${height}`)
        if (left < 0 || right > innerWidth) bad.push(`${name} sticks out`)
      }
      return bad
    }, width <= 900)),
  )
  return found
}

for (const [width, height] of [
  [1920, 1080],
  [1440, 900],
  [1000, 800],
  [390, 844],
] as const)
  for (const scheme of ['dark', 'light'] as const)
    test(`the editor stands on its lines at ${width} px, ${scheme}`, async ({ page }) => {
      test.setTimeout(90_000)
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme })
      await page.clock.setFixedTime('2026-12-23T08:00:00.000Z')
      const sample = sampleCode()
      sample.score.files.set('scripts/feed.py', 'import json\n\n\ndef load_feed(room: str) -> list:\n    """The newest first."""\n    return json.loads(room) if room else []\n') // prettier-ignore
      sample.score.fixed.set('package.json', 'link')
      await start(page, FEED_PATH, sample)
      const all: Record<string, string[]> = {}
      const look = async (name: string) => {
        const found = await wrong(page, width)
        if (found.length) all[name] = found
        if (out) await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) })
      }
      await expect(page.getByText('is in this file')).toBeVisible()
      await expect(button(page, 'Save')).toBeDisabled()
      await look('editor')
      await button(page, 'Find').click()
      await find(page).getByRole('textbox', { name: 'Find' }).fill('rows')
      await expect(find(page).getByText('1 of 2')).toBeVisible()
      await look('find')
      await find(page).getByRole('button', { name: 'Replace', exact: true }).first().click()
      await expect(find(page).getByRole('textbox', { name: 'Replace with' })).toBeVisible()
      await look('replace')
      await find(page).getByRole('button', { name: 'Close' }).click()
      await text(page).click()
      await page.keyboard.press('ControlOrMeta+End')
      await type(page, 'loa')
      await expect(page.locator('.cm-tooltip-autocomplete li')).toHaveCount(1)
      await expect(button(page, 'Save')).toBeEnabled()
      await look('typed')
      await page.keyboard.press('Escape')
      // A phone has no keyboard, and no list of keys.
      if (width > 600) {
        await button(page, 'Keys').click()
        await look('keys')
        await page.getByRole('dialog', { name: 'Keys' }).getByRole('button', { name: 'Close' }).click() // prettier-ignore
      }
      await page.keyboard.press('Control+p')
      await page.getByRole('combobox', { name: 'Name of a file' }).fill('feed')
      await expect(options(page)).not.toHaveCount(0)
      await look('go-to-file')
      await page.keyboard.press('Escape')
      await page.keyboard.press('ControlOrMeta+Shift+KeyF')
      await page.getByRole('textbox', { name: 'Search in all files' }).fill('loadFeed')
      await expect(page.getByText('3 hits in 2 files')).toBeVisible()
      await look('search')
      if (width <= 900) await page.getByRole('dialog', { name: 'Files' }).getByRole('button', { name: 'Close' }).click() // prettier-ignore
      await page.keyboard.press('Control+p')
      await page.getByRole('combobox', { name: 'Name of a file' }).fill('feed.py')
      await expect(options(page)).toHaveCount(1)
      await page.keyboard.press('Enter')
      await expect(text(page, 'scripts/feed.py')).toBeVisible()
      // The colours of Python are there.
      await expect.poll(() => page.locator('.cm-line', { hasText: 'def' }).locator('span').count()).toBeGreaterThan(1) // prettier-ignore
      await look('python')
      await page.keyboard.press('Control+p')
      await page.getByRole('combobox', { name: 'Name of a file' }).fill('package.json')
      await page.keyboard.press('Enter')
      await expect(page.getByText(/This file is behind a link/)).toBeVisible()
      await look('read-only')
      expect(all).toEqual({})
    })

for (const width of [1440, 1000, 390])
  test(`by mouse at ${width} px: find, replace, a line, a file and all files`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const { score } = await start(page)
    const before = FILES[FEED_PATH]!
    await button(page, 'Find').click()
    // Some of the text is still there under it, on a phone too.
    expect((await page.locator('.cm-scroller').boundingBox())!.height).toBeGreaterThan(100)
    const panel = find(page)
    await panel.getByRole('textbox', { name: 'Find' }).fill('ROWS')
    await expect(panel.getByRole('status')).toHaveText('1 of 2')
    await panel.getByRole('button', { name: 'Next hit' }).click()
    await expect(panel.getByRole('status')).toHaveText('2 of 2')
    await panel.getByRole('button', { name: 'Match case' }).click()
    await expect(panel.getByRole('status')).toHaveText('Nothing found')
    await panel.getByRole('button', { name: 'Match case' }).click()
    await panel.getByRole('button', { name: 'Regular expression' }).click()
    await panel.getByRole('textbox', { name: 'Find' }).fill('row(s)')
    // Tried in a worker first, under the rules the page has for scripts.
    await expect(panel.getByRole('status')).toHaveText(/of 2|2 hits/)
    await panel.getByRole('button', { name: 'Replace', exact: true }).first().click()
    await panel.getByRole('textbox', { name: 'Replace with' }).fill('line$1')
    await panel.getByRole('button', { name: 'Replace all' }).click()
    await expect(panel.getByRole('status')).toHaveText('Replaced 2')
    await panel.getByRole('button', { name: 'Close' }).click()
    await expect(panel).toHaveCount(0)
    await button(page, 'Save').click()
    await expect.poll(() => score.files.get(FEED_PATH)).toBe(before.replaceAll('rows', 'lines'))
    // One undo for all of them.
    await text(page).focus()
    await page.keyboard.press('ControlOrMeta+z')
    await button(page, 'Save').click()
    await expect.poll(() => score.files.get(FEED_PATH)).toBe(before)

    await page.getByRole('button', { name: /^Line \d+, column/ }).click()
    await page.getByRole('textbox', { name: 'Line' }).fill('9:8')
    await button(page, 'Go').click()
    await expect(button(page, 'Line 9, column 8')).toBeVisible()

    const files = async () => {
      if (width <= 900) await button(page, 'Files').click()
    }
    await files()
    await button(page, 'Go to a file').click()
    await page.getByRole('combobox', { name: 'Name of a file' }).fill('upgrade')
    await options(page).first().click()
    await expect(text(page, 'docs/upgrade-2.4.md')).toBeVisible()
    await files()
    await button(page, 'Search').click()
    await page.getByRole('textbox', { name: 'Search in all files' }).fill('loadfeed(')
    await page.getByRole('button', { name: /^Line\s*4/ }).first().click() // prettier-ignore
    if (width <= 900) await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Line \d+, column/ })).toBeVisible()
    await expect(page.locator('.cm-activeLine')).toContainText('loadFeed(')
  })

for (const width of [1440, 1000, 390])
  test(`by keyboard at ${width} px: the keys one knows`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const sample = sampleCode()
    sample.score.files.set('a.ts', 'one\r\ntwo one\r\nfunction a() {\r\n    return one\r\n}\r\n')
    const { score } = await start(page, 'a.ts', sample)
    const doc = text(page, 'a.ts')
    const disk = () => score.files.get('a.ts')
    await doc.click()
    await page.keyboard.press('ControlOrMeta+Home')
    // A comment, and back.
    await page.keyboard.press('ControlOrMeta+/')
    await saved(page)
    await expect.poll(disk).toMatch(/^\/\/ one\r\ntwo/)
    await page.keyboard.press('ControlOrMeta+/')
    await page.keyboard.press('Alt+ArrowDown')
    await saved(page)
    await expect.poll(disk).toMatch(/^two one\r\none\r\nfunction/)
    await page.keyboard.press('ControlOrMeta+z')
    // The same word twice, typed over at once.
    await page.keyboard.press('ControlOrMeta+Home')
    await page.keyboard.press('ControlOrMeta+d')
    await page.keyboard.press('ControlOrMeta+d')
    await type(page, 'six')
    await saved(page)
    await expect.poll(disk).toBe('six\r\ntwo six\r\nfunction a() {\r\n    return one\r\n}\r\n')
    // Brackets close by themselves, a new line stands under the last one, by the file's own step.
    await page.keyboard.press('Escape')
    await page.keyboard.press('ControlOrMeta+End')
    await type(page, 'if (a')
    await page.keyboard.press('Escape')
    await type(page, ') {')
    await page.keyboard.press('Enter')
    await type(page, 'b')
    await page.keyboard.press('Escape')
    await saved(page)
    await expect.poll(() => disk()!.split('\r\n').slice(5)).toEqual(['if (a) {', '    b', '}'])
    await expect(page.locator('.cm-matchingBracket')).toHaveCount(0)
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('End')
    await expect(page.locator('.cm-matchingBracket')).toHaveCount(2)
    // Folded, and open again.
    await page.keyboard.press('ControlOrMeta+Shift+BracketLeft')
    await expect(page.locator('.cm-foldPlaceholder')).toHaveCount(1)
    await page.keyboard.press('ControlOrMeta+Shift+BracketRight')
    await expect(page.locator('.cm-foldPlaceholder')).toHaveCount(0)
    await page.keyboard.press('Control+g')
    await page.getByRole('textbox', { name: 'Line' }).fill('2')
    await page.keyboard.press('Enter')
    await expect(doc).toBeFocused()
    await expect(button(page, 'Line 2, column 1')).toBeVisible()
    await page.keyboard.press('Control+h')
    await expect(find(page).getByRole('textbox', { name: 'Find' })).toBeFocused()
    await type(page, 'six')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await expect(doc).toBeFocused()
    expect(await chosen(page)).toBe('six')
    // Escape, then Tab, leaves the text.
    await page.keyboard.press('Escape')
    await page.keyboard.press('Tab')
    await expect(doc).not.toBeFocused()
    // A box that is closed gives the keyboard back.
    await doc.focus()
    await page.keyboard.press('Control+p')
    await expect(page.getByRole('combobox', { name: 'Name of a file' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(doc).toBeFocused()
  })

test('an expression without end leaves the page alive', async ({ page }) => {
  const sample = sampleCode()
  sample.score.files.set('a.txt', `${'a'.repeat(40)}!\n`)
  await start(page, 'a.txt', sample)
  await page.keyboard.press('Control+f')
  await find(page).getByRole('button', { name: 'Regular expression' }).click()
  await find(page).getByRole('textbox', { name: 'Find' }).fill('(a+)+$')
  await expect(find(page).getByRole('status')).toHaveText('This expression takes too long')
  await find(page).getByRole('textbox', { name: 'Find' }).fill('a!')
  await expect(find(page).getByRole('status')).toHaveText('1 of 1')
})

test('the search of the real server finds a line and opens it', async ({ page }) => {
  await pair(page)
  await page.goto('/b/code/agent%3Areviewer?path=notes%2Ftodo.md')
  await expect(text(page, 'notes/todo.md')).toBeVisible()
  const word = (await page.locator('.cm-line').first().innerText()).trim()
  await page.keyboard.press('Control+Shift+KeyF')
  await page.getByRole('textbox', { name: 'Search in all files' }).fill(word)
  await page.getByRole('region', { name: 'notes/todo.md' }).getByRole('button').first().click()
  await expect.poll(() => chosen(page)).toBe(word)
  await page.keyboard.press('Control+p')
  await page.getByRole('combobox', { name: 'Name of a file' }).fill('todo')
  await expect(options(page).first()).toContainText('todo.md')
})

test('a file of 20,000 lines is typed in without delay', async ({ page }) => {
  test.setTimeout(90_000)
  const sample = sampleCode()
  const long = Array.from({ length: 20_000 }, (_, at) => `export const value${at} = { at: ${at}, name: 'n${at}' }`) // prettier-ignore
  sample.score.files.set('long.ts', `${long.join('\n')}\n`)
  await start(page, 'long.ts', sample)
  await page.keyboard.press('Control+g')
  await page.getByRole('textbox', { name: 'Line' }).fill('10000')
  await page.keyboard.press('Enter')
  await page.keyboard.press('End')
  await page.waitForTimeout(1500)
  const times = await page.evaluate(async () => {
    const field = document.activeElement!
    const all: number[] = []
    for (let n = 0; n < 60; n++) {
      const from = performance.now()
      document.execCommand('insertText', false, 'xyz '[n % 4])
      field.getBoundingClientRect()
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
      all.push(performance.now() - from)
      await new Promise((done) => setTimeout(done, 30))
    }
    return all.sort((a, b) => a - b)
  })
  const [middle, late] = [times[30]!, times[56]!]
  console.log(`20,000 lines: a key takes ${middle.toFixed(1)} ms, 1 of 20 ${late.toFixed(1)} ms`)
  await expect(page.locator('.cm-activeLine')).toContainText('xyz')
  expect(middle).toBeLessThan(100)
})
