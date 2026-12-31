import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { makeRoom } from './bold-chat-helpers.ts'
import { pair } from './pair.ts'

// NEW RP-7: a picture that a person attached opens large from the message and from the box, whole first and then in its real size.

const HEIGHT: Record<number, number> = { 1440: 900, 390: 844 }

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of [1440, 390])
    test(`attached pictures open large, in ${colorScheme} at ${width}px`, async ({ browser }) => {
      const height = HEIGHT[width]!
      const page = await browser.newPage({
        ...{ colorScheme, reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
        ...{ viewport: { width, height }, hasTouch: width === 390 },
      })
      page.setDefaultTimeout(20_000)
      /** The pictures for the design check, when asked for (SCORE_PICTURE_SHOTS=<folder>). */
      const shot = async (what: string) => {
        const folder = process.env['SCORE_PICTURE_SHOTS']
        if (folder) await page.screenshot({ path: join(folder, `attached-${what}-${width}-${colorScheme}.png`) }) // prettier-ignore
      }
      const press = (at: Locator, position?: { x: number; y: number }) => {
        const where = position ? { position } : {}
        return width === 390 ? at.tap(where) : at.click(where)
      }
      await pair(page)

      const own = await browser.newPage({ viewport: { width: 1440, height: 5000 } })
      const lines = Array.from({ length: 100 }, (_, n) => `<p style="position:absolute;top:${n * 50}px;left:${(n % 5) * 250 + 20}px">Line ${n + 1}</p>`) // prettier-ignore
      await own.setContent(
        `<body style="margin:0;background:#dbe7ff;font:16px sans-serif">${lines.join('')}`,
      )
      const tall = await own.screenshot()
      const small = await own.screenshot({ clip: { x: 0, y: 0, width: 48, height: 48 } })
      await own.close()
      const headers = { 'x-score-client': 'web' }
      const upload = async (name: string, buffer: Buffer) => {
        const sent = await page.request.post('/api/media', { headers, multipart: { file: { name, mimeType: 'image/png', buffer } } }) // prettier-ignore
        expect(sent.status(), await sent.text()).toBe(201)
        return { mediaId: ((await sent.json()) as { mediaId: string }).mediaId, name }
      }
      const room = await makeRoom(page, 'att')
      const attachments = [await upload('tall.png', tall), await upload('small.png', small)]
      const posted = await page.request.post(`/api/rooms/${room.id}/messages`, { headers, data: { text: 'The whole page', to: ['lead'], attachments } }) // prettier-ignore
      expect(posted.ok(), await posted.text()).toBe(true)
      await page.goto(`/b?room=${encodeURIComponent(room.id)}`)

      const image = (n: number) => page.getByRole('img', { name: `Attached image ${n} of 2` })
      const opens = (n: number) =>
        page.getByRole('button', { name: `Open the attached image ${n} of 2` })
      const drawn = (img: Locator) => () => img.evaluate((one: HTMLImageElement) => one.complete && one.naturalWidth) // prettier-ignore
      await expect.poll(drawn(image(1))).toBe(1440)
      await expect.poll(drawn(image(2))).toBe(48)
      // As before: at most 280 px high, the small one with its line, and the press no wider than the picture.
      const sizeOf = async (one: Locator) => {
        const { width: w, height: h } = (await one.boundingBox())!
        return [Math.round(w), Math.round(h)]
      }
      expect(await sizeOf(image(1))).toEqual(await sizeOf(opens(1)))
      expect((await sizeOf(image(1)))[1]).toBe(280)
      expect(await sizeOf(image(2))).toEqual(await sizeOf(opens(2)))
      await opens(1).scrollIntoViewIfNeeded()
      await shot('message')

      // By keyboard, too.
      await opens(1).focus()
      await page.keyboard.press('Enter')
      const large = page.getByRole('dialog', { name: 'Attached image 1 of 2' })
      const picture = large.getByRole('img')
      const full = large.getByRole('button', { name: 'Full size' })
      await expect(full).toBeVisible()
      await expect(picture).toBeInViewport({ ratio: 1 })
      await shot('fit')
      const close = large.getByRole('button', { name: 'Close' })
      const closeAt = await close.boundingBox()
      // A press three quarters down begins there: that spot stays under the finger.
      const fit = (await picture.boundingBox())!
      const at = { x: fit.width / 2, y: fit.height * 0.75 }
      await press(picture, at)
      const real = (await picture.boundingBox())!
      expect([real.width, real.height]).toEqual([1440, 5000])
      expect(Math.abs(real.y + 5000 * 0.75 - (fit.y + at.y))).toBeLessThan(6)
      if (width === 390) expect(Math.abs(real.x + 720 - (fit.x + at.x))).toBeLessThan(6)
      await shot('full')
      const area = large.locator('.chat-large-area')
      await area.evaluate((one) => one.scrollBy(0, 400))
      expect((await picture.boundingBox())!.y).toBeCloseTo(real.y - 400, 0)
      expect(await close.boundingBox()).toEqual(closeAt)
      // Two fingers still make the page larger.
      expect(await area.evaluate((one) => getComputedStyle(one).touchAction)).toBe('auto')
      expect(await page.locator('meta[name=viewport]').getAttribute('content')).not.toMatch(/scalable|maximum/) // prettier-ignore

      await large.getByRole('button', { name: 'Fit' }).click()
      await expect(picture).toBeInViewport({ ratio: 1 })
      await full.click()
      const top = (await area.boundingBox())!
      expect((await picture.boundingBox())!.y).toBeCloseTo(top.y, 0)
      await page.keyboard.press('Escape')
      await expect(large).toHaveCount(0)
      await expect(opens(1)).toBeFocused()

      await press(opens(2))
      const other = page.getByRole('dialog', { name: 'Attached image 2 of 2' })
      await expect.poll(drawn(other.getByRole('img'))).toBe(48)
      expect(await sizeOf(other.getByRole('img'))).toEqual([48, 48])
      await expect(other.getByRole('button', { name: 'Full size' })).toHaveCount(0)
      await shot('small')
      await page.mouse.click(20, height - 40)
      await expect(other).toHaveCount(0)

      await page.getByTestId('attach-input').setInputFiles({ name: 'tall.png', mimeType: 'image/png', buffer: tall }) // prettier-ignore
      const chips = page.getByRole('list', { name: 'Attachments' })
      await expect(chips.getByRole('button', { name: 'Remove tall.png' })).toBeVisible()
      const thumb = chips.getByRole('button', { name: 'Open the picture tall.png' })
      expect(await sizeOf(thumb)).toEqual([32, 32])
      await shot('box')
      await press(thumb)
      await expect(page.getByRole('dialog', { name: 'tall.png' }).getByRole('img')).toBeInViewport({ ratio: 1 }) // prettier-ignore
      await page.keyboard.press('Escape')
      await expect(chips.getByRole('button', { name: 'Remove tall.png' })).toBeVisible()
      await page.close()
    })
