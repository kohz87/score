import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { from, say } from './coding-helpers.ts'
import { noSideScroll, withAgents } from './goal-helpers.ts'
import { makeRoom } from './rooms.ts'

// Decision 273: a coding agent's reply names pictures of the folder of its room, which are real files there; the chat draws them.

const WIDTHS = (process.env['SCORE_PICTURE_WIDTHS'] ?? '1440,390').split(',').map(Number)
const HEIGHT: Record<number, number> = { 1920: 1080, 1440: 900, 1000: 800, 390: 844 }

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of WIDTHS)
    test(`the pictures of a reply, in ${colorScheme} at ${width}px`, async ({ browser }) => {
      test.setTimeout(180_000)
      const page = await browser.newPage({
        ...{ colorScheme, reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
        viewport: { width, height: HEIGHT[width] ?? 900 },
      })
      page.setDefaultTimeout(20_000)
      /** The pictures for the design check, when asked for (SCORE_PICTURE_SHOTS=<folder>). */
      const shot = async (what: string) => {
        const folder = process.env['SCORE_PICTURE_SHOTS']
        if (folder) await page.screenshot({ path: join(folder, `${what}-${width}-${colorScheme}.png`) }) // prettier-ignore
      }
      const elsewhere: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('pictures.invalid')) elsewhere.push(request.url())
      })
      await withAgents(page, `pic${colorScheme}${width}`, async (ids) => {
        const project = join(process.env['SCORE_E2E_HOME']!, `pictures-${colorScheme}-${width}`)
        for (const name of ['feedback', 'out']) mkdirSync(join(project, name), { recursive: true })
        const own = await browser.newPage({ viewport: { width: 1280, height: 800 } })
        await own.setContent('<body style="background:#dbe7ff;font:40px sans-serif"><h1>Start page</h1><p>Orders today: 12</p>') // prettier-ignore
        await own.screenshot({ path: join(project, 'feedback/start.png') })
        await own.screenshot({ path: join(project, 'out/mark.png'), clip: { x: 0, y: 0, width: 48, height: 48 } }) // prettier-ignore
        await own.setViewportSize({ width: 390, height: 844 })
        await own.screenshot({ path: join(project, 'out/on a phone.png') })
        await own.close()

        const headers = { 'x-score-client': 'web' }
        const made = await page.request.post('/api/workspaces', { headers, data: { name: `Pictures ${colorScheme} ${width}`, path: project } }) // prettier-ignore
        expect(made.ok(), await made.text()).toBe(true)
        const { id: workspaceId } = (await made.json()) as { id: string }
        const room = await makeRoom(page, 'pic', ['lead', ids[0]!])
        const put = await page.request.put(`/api/rooms/${room.id}/workspace`, { headers, data: { workspaceId } }) // prettier-ignore
        expect(put.ok(), await put.text()).toBe(true)

        // Slow pictures, so that the page can be measured before they are there.
        let letGo = () => {}
        const held = new Promise<void>((resolve) => (letGo = resolve))
        await page.route('**/workspace/picture?*', async (route) => {
          await held
          await route.continue()
        })
        await page.goto(`/b?room=${encodeURIComponent(room.id)}`)
        const main = page.locator('main')
        await expect(main.getByRole('combobox', { name: /^Message/ })).toBeVisible()
        await say(main, `@${ids[0]} [fixture:pictures] show me the pages`)
        const reply = from(main, 'Atlas').last()
        await expect(reply.getByText('That was all.')).toBeVisible({ timeout: 60_000 })
        const names = [
          'The start page',
          'On a phone',
          'The same by its whole path',
          'A small mark',
          'an icon',
          'In a table',
        ]
        const frames = names.map((name) => reply.locator('.chat-md-frame', { has: page.getByRole('button', { name: `Open the picture: ${name}`, includeHidden: true }) })) // prettier-ignore
        for (const frame of frames) await expect(frame).toHaveCount(1)
        /** Where each stands in the reply, how large its place is, and the cells and words around them. */
        const places = () =>
          reply.locator('.chat-md').evaluate((all) => {
            const from = all.getBoundingClientRect()
            const each = [...all.querySelectorAll('.chat-md-frame, td, p')]
            // Those that can't be shown come last: there the words take the place of the frame.
            const last = each.findIndex((one) => one.textContent.includes('Another host'))
            return each.slice(0, last + 1).map((one) => {
              const { x, y, width, height } = one.getBoundingClientRect()
              const isFrame = one.className.includes('frame')
              // The last one's beginning counts, not its height.
              return [isFrame ? 'frame' : one.tagName, x - from.x, y - from.y, width, one === each[last] ? 0 : height].map((n) => (typeof n === 'number' ? Math.round(n) : n)) // prettier-ignore
            })
          })
        const before = await places()
        letGo()
        for (const frame of frames) {
          await frame.scrollIntoViewIfNeeded()
          // An SVG is painted in a closed frame (decision 284).
          const drawn = () => frame.evaluate((one: HTMLElement) => one.querySelector('img')?.naturalWidth ?? Number('drawn' in one.dataset)) // prettier-ignore
          await expect.poll(drawn).toBeGreaterThan(0)
        }
        expect(await places()).toEqual(before)
        const sizes = await Promise.all(
          frames.map(async (frame) => {
            const [place, picture] = [await frame.boundingBox(), await frame.locator('img, .chat-md-drawing').boundingBox()] // prettier-ignore
            return { height: place!.height, left: picture!.x - place!.x, shown: picture!.height, wide: picture!.width } // prettier-ignore
          }),
        )
        const [start, , , mark, icon, inTable] = sizes
        expect(start!.height).toBe(Math.min(240, width * 0.6))
        // At the edge of the text, no larger than it is (with its line around it), and in a sentence no higher than the line.
        for (const { left, height, shown } of sizes) {
          expect(left).toBe(0)
          expect(shown).toBeLessThanOrEqual(height + 0.5)
        }
        expect(mark).toMatchObject({ shown: 50, wide: 50 })
        expect(icon!.height).toBeLessThan(25)
        const line = await reply.getByText('stands in a sentence').boundingBox()
        expect(line!.height).toBeLessThan(35)
        expect(inTable!.height).toBe(150)

        const words = reply.locator('.chat-md')
        await expect(words).toContainText('Another host (Score shows only pictures from the agent’s folder, nothing from other addresses)') // prettier-ignore
        await expect(words).toContainText('one that is missing (This picture isn’t there)')
        await expect(words).toContainText('One in /tmp (This picture isn’t in the folder that the agent worked in)') // prettier-ignore
        await expect(words.locator('img')).toHaveCount(6)
        expect(elsewhere).toEqual([])
        await noSideScroll(page)
        await reply
          .getByText('That was all.')
          .evaluate((one) => one.scrollIntoView({ block: 'end' }))
        await shot('places-end')
        await frames[0]!.evaluate((one) => one.scrollIntoView({ block: 'center' }))
        await shot('places')

        const opens = frames[0]!.getByRole('button')
        await opens.click()
        const large = page.getByRole('dialog', { name: 'The start page' })
        await expect(large.locator('img')).toBeVisible()
        await expect(large.locator('img')).toBeInViewport({ ratio: 1 })
        await shot('places-large')
        await page.keyboard.press('Escape')
        await expect(large).toHaveCount(0)
        await expect(opens).toBeFocused()
      })
      await page.close()
    })
