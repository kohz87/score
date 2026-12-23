import { expect, test, type Page } from '@playwright/test'
import { propose, seed, serveApps, type Stage } from './apps-app.ts'
import { pair } from './pair.ts'

// U3-9g: one press of the browser's Back leaves a running app, whatever the app did with its own history, and what it did
// still works in it.

test.use({ channel: 'chromium', serviceWorkers: 'block' })
let stage: Stage
test.afterEach(() => stage.close())

const page = (
  code: string,
) => `<!doctype html><style>section{display:none}section:target{display:block}</style>
<p>Here</p><a href="#two">Link</a><section id="two">Second view</section><pre id="log"></pre><script>
const log = (text) => { document.getElementById('log').textContent += text + '\\n' }
addEventListener('popstate', (event) => log('pop ' + JSON.stringify(event.state) + ' ' + location.hash))
addEventListener('hashchange', () => log('hash ' + location.hash))
setTimeout(() => { ${code} }, 200)
</script>`
const frame = (tab: Page) => tab.frameLocator('.app-run-box iframe').frameLocator('iframe')
const log = async (tab: Page) =>
  (await frame(tab).locator('#log').textContent())!.trim().split('\n')

/** From the list of apps into the app, as a person goes. */
async function open(tab: Page, code: string) {
  await pair(tab)
  stage = await serveApps(tab)
  const { timer } = await seed(stage)
  await propose(stage, timer, page(code))
  await stage.apps.decide(timer, 2, 'accept')
  await tab.goto('/b/settings')
  await tab.goto('/b/apps')
  await tab.locator(`a[href$="${timer}"]`).first().click()
  await expect(frame(tab).getByText('Here')).toBeVisible()
  return timer
}
async function leaves(tab: Page) {
  await tab.evaluate(() => history.back())
  await expect(tab).toHaveURL(/\/b\/apps$/, { timeout: 2_000 })
}

for (const [name, code] of [
  ['pushState', "for (let i = 0; i < 5; i++) history.pushState({ i }, '', '#p' + i)"],
  ['the hash', "for (let i = 0; i < 5; i++) location.hash = 'h' + i"],
  [
    'both, again and again',
    "let i = 0; setInterval(() => { if (i < 12) { history.pushState(1, ''); location.hash = 'h' + i++ } }, 100)",
  ],
  ['a hash that replaces', "location.replace('#a'); location.hash = 'b'; location.replace('#c')"],
  ['steps back out of itself', 'history.back(); history.go(-3)'],
] as const)
  test(`U3-9g: Back leaves an app at once that uses ${name}`, async ({ page }) => {
    await open(page, code)
    await page.waitForTimeout(2_500)
    await expect(frame(page).getByText('Here')).toBeVisible()
    await leaves(page)
  })

test('U3-9g: an app’s own Back, its states, its links and its views still work', async ({
  page,
}) => {
  await open(
    page,
    `history.pushState({ v: 1 }, '', '#one'); history.pushState({ v: 2 }, '', '#three')
     log([history.length, history.state.v, location.hash]); history.back()
     setTimeout(() => { log([history.state.v, location.hash]); history.forward() }, 200)`,
  )
  await expect
    .poll(() => log(page))
    .toEqual([
      ...[
        '3,2,#three',
        'pop {"v":1} #one',
        'hash #one',
        '1,#one',
        'pop {"v":2} #three',
        'hash #three',
      ],
    ])
  await frame(page).getByRole('link', { name: 'Link' }).click()
  await page.waitForTimeout(800)
  // The view that the address opens stays open, and the app heard of it once.
  await expect(frame(page).getByText('Second view')).toBeVisible()
  expect((await log(page)).slice(6)).toEqual(['pop null #two', 'hash #two'])
  await leaves(page)
})
