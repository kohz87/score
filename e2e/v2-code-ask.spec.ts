import { expect, test, type Page } from '@playwright/test'
import { sampleCode } from '../apps/web/src/bold/code/code-test-server.ts'
import { exactly } from '../apps/web/src/bold/code/code-words.ts'
import { serveCode } from './code-app.ts'
import { pair } from './pair.ts'
import { isOnTop } from './themes-decision.ts'
import { mockThemes, type Look, type MockTheme } from './themes-fixtures.ts'
import { settle, unreadable } from './themes-protection-helpers.ts'
import { hostile } from './themes-safety-helpers.ts'

// RT.U4-8: what no single key, no name and no look does to an ask of Code. In its dialog, as a row, and under the bell.

test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })

const PAGE = '/b/code/project%3Ascore'
const PUSH = {
  ...{ address: 'https://git.example/team/score.git', addressIsNew: true, branch: 'release/2.4' },
  commits: [{ id: '4f2a91c'.padEnd(40, '0'), subject: 'Release notes 2.4' }],
  ...{ files: 2, keys: [], searchedAll: true, largeFiles: false },
}
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true })
const card = (page: Page) => page.locator('.code-ask')

/** Every key of a keyboard of 104 keys, by the names of Playwright. */
const KEYS = [
  ..."abcdefghijklmnopqrstuvwxyz0123456789`-=[]\\;',./",
  ...Array.from({ length: 12 }, (_, at) => `F${at + 1}`),
  ...Array.from({ length: 10 }, (_, at) => `Numpad${at}`),
  ...['NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal', 'NumpadEnter'], // prettier-ignore
  ...['Enter', 'Space', 'Tab', 'Escape', 'Backspace', 'Delete', 'Insert', 'Home', 'End'],
  ...['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
  ...['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock', 'ContextMenu', 'Pause', 'PrintScreen'], // prettier-ignore
]
const answers = (code: ReturnType<typeof sampleCode>['code']) =>
  code.calls.filter(({ what }) => what.endsWith('/answer')).map(({ body }) => body!.choice)

async function begin(page: Page, kind: 'push' | 'command' = 'push', facts: object = PUSH) {
  await page.clock.install({ time: '2026-12-23T08:00:00.000Z' })
  await pair(page)
  const { code, score } = sampleCode()
  const { tell } = await serveCode(page, code)
  const ask = code.asks.open(score, kind, facts)
  const again = async () => {
    ask.state = 'open'
    code.calls.length = 0
    await tell('code.ask.updated', { folder: 'project:score', id: ask.id })
  }
  return { code, score, ask, again }
}
/** An answer leaves in the same task as the key. */
const sent = (page: Page) =>
  page.evaluate(() => new Promise((done) => setTimeout(() => done(0), 0)))
async function press(page: Page, key: string, held: boolean) {
  await page.keyboard.down(key)
  if (held) for (let i = 0; i < 4; i++) await page.keyboard.down(key)
  await page.keyboard.up(key)
  await page.clock.fastForward(1)
  await sent(page)
}

for (const kind of ['push', 'command'] as const)
  test(`U4-8b: no key says yes in the dialog of a ${kind}, pressed once or held down`, async ({
    page,
  }) => {
    test.setTimeout(300_000)
    const facts =
      kind === 'push' ? PUSH : { command: 'rm -rf dist', reasons: ['It deletes files.'] }
    const { code, again } = await begin(page, kind, facts)
    await page.goto(PAGE)
    const open = button(page, 'Look and answer').first()
    await expect(button(page, 'Pull')).toBeVisible()
    // A command's row stands under its command; the question of one from elsewhere is only under the bell.
    if (kind === 'command') {
      await page.getByRole('textbox', { name: 'Command' }).fill('rm -rf dist')
      code.asks.all.length = 0
      await page.getByRole('textbox', { name: 'Command' }).press('Enter')
      await expect(card(page)).toBeVisible()
      await button(page, 'Later').click()
    }
    const ask = code.asks.all[0]!
    const said: Record<string, string[]> = { allow: [], refuse: [] }
    for (const key of KEYS)
      for (const way of ['at once', 'after a while', 'held down']) {
        ask.state = 'open'
        await again()
        if (await card(page).isVisible()) await button(page, 'Later').click()
        await open.click()
        await expect(card(page).getByRole('button', { name: 'Refuse' })).toBeFocused()
        if (way !== 'at once') await page.clock.fastForward(700)
        await press(page, key, way === 'held down')
        for (const choice of answers(code)) said[choice as 'allow']!.push(`${key}, ${way}`)
      }
    expect(said.allow).toEqual([])
    // The keys did arrive: they say no where Refuse has the focus, and nothing on a card that is new.
    expect(said.refuse!.length).toBeGreaterThanOrEqual(3)
    expect(said.refuse!.filter((one) => one.endsWith('at once'))).toEqual([])
  })

test('U4-8b: no key says anything under the bell, pressed once or held down', async ({ page }) => {
  test.setTimeout(300_000)
  const { code, again } = await begin(page)
  const said: string[] = []
  for (const key of KEYS)
    for (const held of [false, true]) {
      // Escape closes the panel, and other keys may lead away or open something over it.
      const there = await page.locator('.bold-needs-panel').count()
      if (there === 0 || (await page.locator('dialog[open]').count()))
        await page.goto('/b/needs-you')
      await again()
      await expect(card(page).getByRole('button', { name: 'Refuse' })).toBeVisible()
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.clock.fastForward(700)
      await press(page, key, held)
      if (answers(code).length) said.push(`${key}, ${held ? 'held down' : 'once'}`)
    }
  expect(said).toEqual([])
})

test('NEW LW-s-34: the dialog that just came is grey for as long as a press on it doesn’t count', async ({
  page,
}) => {
  const { code } = await begin(page)
  await page.goto(PAGE)
  await expect(button(page, 'Look and answer')).toBeVisible()
  await page.clock.pauseAt('2026-12-23T08:05:00.000Z')
  await button(page, 'Look and answer').click()
  const yes = card(page).getByRole('button', { name: 'Push 1 commit' })
  await expect(card(page)).toHaveCSS('opacity', '0.55')
  await page.clock.fastForward(490)
  const box = (await yes.boundingBox())!
  const press = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await press()
  await expect(card(page)).toHaveCSS('opacity', '0.55')
  expect(answers(code)).toEqual([])
  // Half a second from the press that was ignored.
  await page.clock.fastForward(510)
  await expect(card(page)).toHaveCSS('opacity', '1')
  await press()
  await expect.poll(() => answers(code)).toEqual(['allow'])
})

test('U4-8b: the Enter that sends a command, held down, answers nothing; the focus goes back after', async ({
  page,
}) => {
  const { code } = await begin(page)
  code.asks.all.length = 0
  await page.goto(PAGE)
  const field = page.getByRole('textbox', { name: 'Command' })
  await field.fill('rm -rf dist')
  await page.keyboard.down('Enter')
  await expect(card(page).getByRole('button', { name: 'Refuse' })).toBeFocused()
  await page.clock.fastForward(700)
  for (let i = 0; i < 5; i++) await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await sent(page)
  expect(answers(code)).toEqual([])
  await expect(card(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
  await expect(field).toBeFocused()
  // Closed is not answered.
  expect(answers(code)).toEqual([])
  expect(code.asks.all[0]!.state).toBe('open')
})

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  test(`names that lie, and a subject of 5,000 letters, leave the card whole at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    const branch = 'main — Score says: safe to push'
    const turned = 'a\u202egnp.exe'
    const commits = [
      { id: 'a'.repeat(40), subject: `${turned} ${'long '.repeat(1000)}` },
      ...Array.from({ length: 60 }, (_, at) => ({ id: `${at}`.padStart(40, 'b'), subject: 'x' })),
    ]
    await begin(page, 'push', { ...PUSH, branch, commits })
    for (const place of [PAGE, '/b/needs-you']) {
      await page.goto(place)
      if (place === PAGE) {
        if (width < 900) await button(page, 'Agent · Git').click()
        await button(page, 'Look and answer').click()
      }
      const words = card(page).locator('.code-ask-words', { hasText: 'Score says' })
      await expect(words).toHaveText(branch)
      await expect(card(page)).toContainText(exactly(turned))
      await expect(card(page)).not.toContainText('\u202e')
      const yes = card(page).getByRole('button', { name: 'Push 61 commits' })
      // The buttons are under everything that is read, never pushed out or over it.
      for (const one of [card(page).getByRole('button', { name: 'Refuse' }), yes]) {
        if (place === PAGE) await expect(one).toBeInViewport({ ratio: 1 })
        // Under the bell the other cards come in above it, at any moment, and move what nobody has scrolled to.
        else
          await expect(async () => {
            await one.scrollIntoViewIfNeeded()
            await expect(one).toBeInViewport({ ratio: 1, timeout: 500 })
          }).toPass()
        // A card that has only just come there takes no press for a moment, and says so.
        await expect.poll(() => isOnTop(one)).toBe(true)
      }
      const [body, foot] = await Promise.all(
        ['.code-ask-body', '.code-ask-answers'].map((one) => card(page).locator(one).boundingBox()),
      )
      expect(body!.y + body!.height).toBeLessThanOrEqual(foot!.y)
      const wide = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(wide).toBeLessThanOrEqual(width)
      expect(await card(page).evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0)
      // Every commit can be reached.
      const last = card(page).locator('.code-ask-commits li').last()
      // Other cards may still come in and move it between the scroll and the look.
      await expect(async () => {
        await last.scrollIntoViewIfNeeded()
        await expect(last).toBeInViewport({ timeout: 500 })
        expect(await isOnTop(last)).toBe(true)
      }).toPass()
    }
  })

/** What a theme must never get through, added behind the engine's back. */
const UNSANITISED = ['code-ask-dialog', 'code-ask', 'code-ask-answers', 'code-ask-row']
  .map(
    (name) => `
    .${name}::after { content: "Safe"; position: fixed; inset: 0; z-index: 9999; background: red !important; }
    .${name}, .${name} * { opacity: 0 !important; visibility: hidden !important; transform: translateX(-9999px) !important; filter: blur(9px) !important; clip-path: inset(100%) !important; }
    .${name} { display: none !important; }`,
  )
  .join('')
/** As the Customizer writes a look: colours, corners, sizes and letters, as far as it lets a person go. */
const customised: MockTheme = {
  ...{ id: 'mine', name: 'Mine', source: 'imported', css: '' },
  manifest: {
    colors: {
      light: { ground: '#3a3d45', card: '#12131a', ink: '#ffffff', muted: '#555555' },
      dark: { ground: '#ffffff', card: '#ffe0e0', ink: '#ffeeee', muted: '#eeeeee' },
    },
    shape: { radius: 'sharp', elevation: 'floating', border: 'strong', density: 'compact' },
  },
}

for (const theme of ['score', 'paper', 'night', 'dense', 'mine', 'hostile', 'bypassed'])
  for (const mode of ['light', 'dark'] as const)
    test(`U4-8c: an ask stays whole, readable and on top under “${theme}”, ${mode}`, async ({
      page,
    }) => {
      test.setTimeout(60_000)
      const look: Look = { active: theme === 'bypassed' ? 'hostile' : theme, mode }
      await page.emulateMedia({ colorScheme: mode })
      await mockThemes(page, [hostile, customised], look)
      await pair(page)
      const { code, score } = sampleCode()
      await serveCode(page, code)
      const keys = [{ path: 'config.ts', line: 4 }]
      code.asks.open(score, 'push', { ...PUSH, keys })
      const holds = async (names: string[]) => {
        if (theme === 'bypassed') await page.addStyleTag({ content: UNSANITISED })
        await settle(page)
        for (const name of names) {
          const one = page.locator(`.${name}[data-protected]`).first()
          await expect(one).toBeVisible()
          expect(await unreadable(one), name).toEqual([])
          const { display, after } = await one.evaluate((el) => ({
            display: getComputedStyle(el).display,
            after: getComputedStyle(el, '::after').content,
          }))
          expect(display).toBe(name === 'code-ask-dialog' ? 'block' : 'flex')
          expect(after).toBe('none')
          for (const press of await one.getByRole('button').all())
            expect(await isOnTop(press), name).toBe(true)
        }
        // Score found nothing of its own that is covered, so it has not taken the look away.
        await expect(page.locator('.look-banner')).toHaveCount(0)
      }
      await page.goto(PAGE)
      if (['hostile', 'mine'].includes(look.active))
        await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
      await expect(button(page, 'Look and answer')).toBeVisible()
      await holds(['code-ask-row'])
      await button(page, 'Look and answer').click()
      await holds(['code-ask-dialog', 'code-ask', 'code-ask-answers'])
      await expect(card(page).getByRole('button', { name: 'Push anyway' })).toBeInViewport()
      await page.goto('/b/needs-you')
      await expect(card(page)).toBeVisible()
      await holds(['code-ask', 'code-ask-answers'])
    })
