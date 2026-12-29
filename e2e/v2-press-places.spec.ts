import { expect, test } from '@playwright/test'
import { at, sizes, type Json } from './bold-needs-you-helpers.ts'
import { allow, bell, cards, question, request } from './press-bell.ts'
import { pressReady } from './press-ready.ts'
import { mockThemes } from './themes-fixtures.ts'
import { layoutThemes } from './themes-layout-fixtures.ts'

// NEW LW-s-32: an answered request goes and what waits below comes up under the pointer, from another chat or of another
// kind. The second press of a double click must not answer it.

test.use({ reducedMotion: 'reduce' })

for (const viewport of sizes)
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport })

    test('a double click answers one request, not the one of the next chat', async ({ page }) => {
      const { sent } = await bell(page, [
        request('tests', 'crew', 30),
        request('notes', 'docs', 20),
      ])
      const box = (await allow(page).boundingBox())!
      await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
      await expect(cards(page)).toHaveCount(1)
      // It did come under the pointer, and it can be answered once it has been seen.
      expect(Math.abs((await allow(page).boundingBox())!.y - box.y)).toBeLessThan(box.height / 2)
      expect(sent).toEqual(['tests'])
      await allow(page).click()
      await expect(cards(page)).toHaveCount(0)
      expect(sent).toEqual(['tests', 'notes'])
    })

    test('nor the question that comes up there', async ({ page }) => {
      // Where the question's answers will be once the request above them is gone.
      const pill = page.getByRole('button', { name: 'main', exact: true })
      await bell(page, [], [question('branch', 'docs', 20)])
      const later = (await pill.boundingBox())!
      const { sent } = await bell(
        page,
        [request('tests', 'crew', 30)],
        [question('branch', 'docs', 20)],
      )
      const now = (await allow(page).boundingBox())!
      const left = Math.max(now.x, later.x)
      const right = Math.min(now.x + now.width, later.x + later.width)
      const top = Math.max(now.y, later.y)
      const bottom = Math.min(now.y + now.height, later.y + later.height)
      expect(right - left).toBeGreaterThan(2)
      expect(bottom - top).toBeGreaterThan(2)
      await page.mouse.dblclick((left + right) / 2, (top + bottom) / 2)
      await expect(cards(page)).toHaveCount(1)
      expect(sent).toEqual(['tests'])
      await pill.click()
      await expect(cards(page)).toHaveCount(0)
      expect(sent).toEqual(['tests', 'branch'])
    })

    test('two quick Enters answer one request', async ({ page }) => {
      const { sent } = await bell(page, [
        request('tests', 'crew', 30),
        request('notes', 'docs', 20),
      ])
      await allow(page).focus()
      await page.keyboard.press('Enter')
      await page.keyboard.press('Enter')
      await expect(cards(page)).toHaveCount(1)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(200)
      expect(sent).toEqual(['tests'])
    })

    test('a list that is always busy stays ready: only what comes where another just stood is grey', async ({
      page,
    }) => {
      const some = Array.from({ length: 7 }, (_, n) => request(`old-${n}`, 'crew', 10 + n))
      // What the server has, in step with what it tells.
      const has = [some[0]!]
      const { tell } = await bell(page, has)
      let seq = 1000
      const comes = async (one: Json) => {
        has.push(one)
        await tell('approval.requested', one, (seq += 1))
      }
      for (const n of [1, 2, 3, 4, 5, 6]) await comes(some[n]!)
      await cards(page).getByRole('button', { name: '6 more', exact: true }).click()
      const rows = page.getByRole('list', { name: 'Other requests' }).getByRole('listitem')
      await expect(rows).toHaveCount(6)
      await page.waitForTimeout(700)
      // How long each of them is grey, looked at with every picture.
      await page.evaluate(() => {
        const grey: Record<string, number> = {}
        Object.assign(window, { grey })
        let last = performance.now()
        const frame = () => {
          const now = performance.now()
          for (const one of document.querySelectorAll('.bold-needs-panel [data-settling]')) {
            const id = one.getAttribute('data-request') ?? one.getAttribute('data-pin-key') ?? 'ask'
            grey[id] = (grey[id] ?? 0) + now - last
          }
          last = now
          requestAnimationFrame(frame)
        }
        frame()
      })
      for (const n of [2, 3, 4, 5, 6]) {
        Object.assign(some[n]!, {
          ...{ phase: 'decided', status: 'approved', actionable: false, delivery: 'applied' },
          decision: { choice: 'once', by: 'you', at: at(50) },
        })
        await tell('approval.updated', some[n]!, (seq += 1))
      }
      await expect(rows).toHaveCount(1)
      for (let n = 0; n < 7; n += 1) {
        await page.waitForTimeout(300)
        await comes(request(`new-${n}`, 'crew', 40 + n))
      }
      await expect(rows).toHaveCount(8)
      const grey = await page.evaluate(() => (window as unknown as { grey: object }).grey)
      // Those that came up into the places of the five wait, and the first new one. What stood where it stands, the button for
      // all, and everything that came later never did.
      const may = ['old-2', 'old-3', 'old-4', 'old-5', 'old-6', 'new-0', 'new-1']
      expect(Object.keys(grey).filter((id) => !may.includes(id))).toEqual([])
      expect(Object.keys(grey)).toContain('new-0')
      for (const time of Object.values(grey)) expect(time).toBeLessThan(900)
    })
  })

test('a custom look shows it too, and a press on what is grey does nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { sent } = await bell(page, [request('tests', 'crew', 30), request('notes', 'docs', 20)])
  const theme = layoutThemes.glassCover!
  await mockThemes(page, [theme], { active: theme.id, mode: 'light' })
  await page.goto('/b/needs-you')
  await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
  await expect(cards(page)).toHaveCount(2)
  await page.waitForTimeout(1600)
  await pressReady(allow(page))
  // What a person sees of the button that comes there, with the first picture of it.
  const looks = page.evaluate(
    () =>
      new Promise<{ seen: number; through: boolean }>((done) => {
        const frame = () => {
          const button = document.querySelector('.bold-needs-panel [data-settling] button')
          if (!button) return requestAnimationFrame(frame)
          let seen = 1
          for (let at: Element | null = button; at; at = at.parentElement)
            seen *= Number(getComputedStyle(at).opacity)
          done({ seen, through: getComputedStyle(button).pointerEvents === 'none' })
        }
        frame()
      }),
  )
  await allow(page).dblclick()
  expect(await looks).toEqual({ seen: 0.55, through: true })
  await expect(cards(page)).toHaveCount(1)
  expect(sent).toEqual(['tests'])
  await pressReady(allow(page))
  await allow(page).click()
  await expect(cards(page)).toHaveCount(0)
  expect(sent).toEqual(['tests', 'notes'])
})
