import { baseURL, prototype } from './11.6b-config.mjs'

export async function openPrototypeReplay(page) {
  await page.goto(prototype, { waitUntil: 'domcontentloaded' })
  await page.locator('.top .word').waitFor()
  // The replay opens from the prototype's bench, on its screen.
  await page.evaluate(() => {
    globalThis.document.querySelector('[data-a="bench"][data-v="screen"]')?.click()
  })
  await page.locator('.term').waitFor()
  await page.evaluate(() => {
    globalThis.document.querySelector('[data-a="go"][data-v="replay"]')?.click()
  })
  await page.locator('.page .step').first().waitFor()
  await page.evaluate(() => globalThis.document.fonts.ready)
}

export async function appScreen(page) {
  await page.goto(`${baseURL}/b/screen/builder`)
  await page.getByRole('heading', { name: 'builder’s screen' }).waitFor({ timeout: 20_000 })
  await page.locator('.bold-screen-step').first().waitFor({ timeout: 20_000 })
  await page.waitForFunction(() => globalThis.document.fonts.status === 'loaded')
}
