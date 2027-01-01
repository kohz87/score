import { expect, test } from '@playwright/test'
import { pair } from './pair.ts'

// Settings › Devices, "New versions of the app" (decision 282). What GitHub would have said is made up in the browser: fake mode asks nobody.
// SCORE_APP_SHOTS=<folder> takes the pictures.
test.use({ reducedMotion: 'reduce' })
const shots = process.env.SCORE_APP_SHOTS
const PATH = '/api/settings/devices/app'

const at = '2027-01-01T10:00:00.000Z'
const none = { on: true, setUp: true, checkedAt: at, ready: null, held: null, lastProblem: null }
const ready = { version: '0.4.1', build: 10 }
const STATES = {
  'not-set-up': { ...none, setUp: false, checkedAt: null },
  'up-to-date': none,
  ready: { ...none, ready },
  'needs-newer-score': { ...none, ready, held: { version: '0.5.0', build: 12 } },
  'github-not-reached': { ...none, ready, lastProblem: 'Couldn’t reach GitHub. Score tries again by itself.' }, // prettier-ignore
}

for (const width of [390, 1440, 1920])
  for (const colorScheme of ['light', 'dark'] as const)
    test(`the card stays as it is whatever a look finds, ${width} ${colorScheme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme })
      await pair(page)
      let now: object = none
      await page.route(`**${PATH}`, (route) => route.fulfill({ json: now }))
      await page.route(`**${PATH}/check`, async (route) => {
        await new Promise((done) => setTimeout(done, 300))
        await route.fulfill({ json: now })
      })
      const card = page.getByRole('region', { name: 'New versions of the app' })
      const boxes: string[] = []
      for (const [name, state] of Object.entries(STATES)) {
        now = state
        await page.goto('/b/settings/devices')
        await expect(
          card.getByRole('checkbox', { name: /^Look for new app versions/ }),
        ).toBeChecked()
        const button = card.getByRole('button')
        await expect(button).toBeEnabled({ enabled: state.setUp })
        const size = async () => JSON.stringify([(await card.boundingBox())!.height, (await button.boundingBox())!.width]) // prettier-ignore
        boxes.push(await size())
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0) // prettier-ignore
        if (width === 390) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        if (shots) {
          await card.scrollIntoViewIfNeeded()
          await page.screenshot({ path: `${shots}/${name}-${width}-${colorScheme}.png` })
        }
        if (!state.setUp) continue
        await button.click()
        await expect(button).toHaveText('Checking…')
        boxes.push(await size())
        await expect(button).toHaveText('Check now')
      }
      expect(new Set(boxes).size, boxes.join(' ')).toBe(1)
    })
