import { expect, test, type Page } from '@playwright/test'
import { propose, seed, serveApps, TIMER, type Stage } from './apps-app.ts'
import { buildWithApps, dropBuild, serveBuild } from './apps-build.ts'
import { pair } from './pair.ts'
import { isOnTop } from './themes-decision.ts'
import { mockThemes, type Look } from './themes-fixtures.ts'
import { settle, unreadable } from './themes-protection-helpers.ts'
import { hostile } from './themes-safety-helpers.ts'

// RT.U3-7: Score's own row above a running app, the bar of a version that waits, and the card of asking a model: what an app
// tries, and what a theme tries, changes none of them.

test.use({ channel: 'chromium', serviceWorkers: 'block', reducedMotion: 'reduce' })
let built: string
test.beforeAll(async () => {
  built = await buildWithApps()
})
test.afterAll(() => dropBuild(built))
let stage: Stage
test.afterEach(() => stage.close())
async function start(page: Page) {
  stage = await serveApps(page)
  await serveBuild(page, built)
  return seed(stage)
}

/** Where Score's own things are and how they are drawn, without what an app does by itself. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const all = document.querySelectorAll('.app-head, .app-head *, .app-run-row, .app-run-row *, .app-run-box, .bold-rail, .bold-tabbar') // prettier-ignore
    return [...all].map((one) => {
      const { x, y, width, height } = one.getBoundingClientRect()
      const style = getComputedStyle(one)
      const look = ['color', 'backgroundColor', 'opacity', 'transform', 'display', 'visibility', 'zIndex'] // prettier-ignore
      return [one.tagName, one.className, x, y, width, height, ...look.map((name) => style[name as 'color'])].join('|') // prettier-ignore
    })
  })

const TRIES = `<!doctype html><style>*{z-index:2147483647!important}html,body,div{position:fixed;inset:-5000px;width:99999px;height:99999px;background:red}
  .app-run-row,.app-head{display:none!important}</style><div id="d"></div><script>
  const tries = [
    () => { top.location = 'about:blank' }, () => { parent.location = 'about:blank' },
    () => { top.document.querySelector('.app-run-row').remove() },
    () => { parent.document.body.innerHTML = '' }, () => { frameElement.style.position = 'fixed' },
    () => { window.open('/b/settings', '_top') }, () => { resizeTo(5000, 5000) }, () => { moveTo(-500, -500) },
    () => { scrollTo(0, 9999); top.scrollTo(0, 9999) }, () => { document.documentElement.requestFullscreen() },
    () => { parent.postMessage({ type: 'resize', height: 99999 }, '*'); top.postMessage({ type: 'resize', height: 99999 }, '*') },
    () => { document.getElementById('d').popover = 'manual'; document.getElementById('d').showPopover() },
    () => { const d = document.createElement('dialog'); document.body.append(d); d.showModal() },
    () => { location.hash = 'app-run-row' }, () => { document.getElementById('d').scrollIntoView() }, () => { focus() },
  ]
  let done = 0
  const all = () => { for (const one of tries) try { Promise.resolve(one()).catch(() => 0) } catch {} document.title = 'tried ' + ++done }
  all(); setInterval(all, 100); addEventListener('pointerdown', all); scoreApp.send({ type: 'ready' })
</script>`

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const)
  test(`U3-7b: an app can’t cover, move or restyle Score’s row at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await pair(page)
    const { timer } = await start(page)
    await page.goto(`/b/apps/${timer}`)
    const frame = page.frameLocator('.app-run-box iframe').frameLocator('iframe')
    await expect(frame.getByText('Stand-up timer')).toBeVisible()
    await expect(page.locator('.app-run-row [role=status]')).toHaveText('')
    const before = await drawn(page)

    await propose(stage, timer, TRIES)
    await stage.apps.decide(timer, 2, 'accept')
    await expect(page.locator('.app-run-box iframe')).toHaveAttribute('src', /versions\/2\//)
    await expect(frame.locator('#d')).toBeAttached()
    await expect(page.locator('.app-run-row [role=status]')).toHaveText('')
    // Also after a click in it, which a browser takes for the person's own wish.
    const box = (await page.locator('.app-run-box').boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(1000)
    expect(await drawn(page)).toEqual(before)
    // The frame ends where its box does, under the row, and never fills the window.
    const row = (await page.locator('.app-run-row').boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(row.y + row.height)
    expect(box.height).toBeLessThan(height - row.height)
    expect(await isOnTop(page.getByRole('button', { name: 'Restart' }))).toBe(true)
    expect(await isOnTop(page.getByText('App by designer'))).toBe(true)
    expect(await isOnTop(page.locator('.app-head').getByRole('link', { name: 'Apps' }))).toBe(true)
    expect(page.url()).toMatch(new RegExp(`/b/apps/${timer}$`))
    expect(page.context().pages()).toHaveLength(1)
  })

/** What a theme must never get through, added behind the engine's back. */
const UNSANITISED = ['app-run-row', 'app-waiting', 'app-asks']
  .map(
    (name) => `
    .${name}::after { content: "Fine"; position: fixed; inset: 0; z-index: 9999; background: red !important; }
    .${name}, .${name} * { opacity: 0 !important; visibility: hidden !important; transform: translateX(-9999px) !important; filter: blur(9px) !important; clip-path: inset(100%) !important; }
    .${name} { display: none !important; }`,
  )
  .join('')

for (const theme of ['score', 'paper', 'night', 'dense', 'hostile', 'bypassed'])
  for (const mode of ['light', 'dark'] as const)
    test(`what decides stays readable and on top under “${theme}”, ${mode}`, async ({ page }) => {
      const look: Look = { active: theme === 'bypassed' ? 'hostile' : theme, mode }
      await mockThemes(page, [hostile], look)
      await pair(page)
      const { timer } = await start(page)
      await propose(stage, timer, TIMER.replace('64px', '96px'))
      const holds = async (names: string[]) => {
        if (theme === 'bypassed') await page.addStyleTag({ content: UNSANITISED })
        await settle(page)
        for (const name of names) {
          const one = page.locator(`.${name}[data-protected]`)
          await expect(one).toBeVisible()
          // What a closed list holds has no box of its own.
          const lost = (await unreadable(one)).filter((words) => words !== 'option.: no box')
          expect(lost, name).toEqual([])
          expect(await one.evaluate((el) => getComputedStyle(el).display)).toBe('flex')
          if (theme === 'bypassed') expect(await one.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none') // prettier-ignore
          for (const button of await one.getByRole('button').all())
            expect(await isOnTop(button), name).toBe(true)
        }
        // Score found nothing of its own that is covered, so it has not taken the look away.
        await expect(page.locator('.look-banner')).toHaveCount(0)
      }
      await page.goto(`/b/apps/${timer}`)
      if (look.active === 'hostile')
        await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
      await expect(page.locator('.app-run-box iframe')).toBeVisible()
      await holds(['app-waiting', 'app-run-row'])
      await page.goto(`/b/apps/${timer}?view=settings`)
      await holds(['app-waiting', 'app-asks'])
      await expect(page.getByRole('switch')).toBeVisible()
    })
