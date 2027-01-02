import { expect, test, type Page } from '@playwright/test'
import { sampleCode } from '../apps/web/src/bold/code/code-test-server.ts'
import { at, type Json } from './bold-needs-you-helpers.ts'
import { serveCode, showPart } from './code-app.ts'
import { pair } from './pair.ts'
import { allow, bell, cards, request } from './press-bell.ts'

// NEW LW-s12: what looks ready counts, in any rhythm, and nothing else does. In the bell, in two windows, by a held key, and on
// the other pages that show requests.

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })

/**
 * Presses in one spot, with the click count that Chrome gives; how many of them began on an Allow that looked ready. On a
 * busy computer the card can still be drawn at the next press: one on a request whose answer has left asks for nothing more.
 */
async function pressOn(page: Page, gap: number, times: number, button = allow(page)) {
  await page.evaluate(() => {
    const looked: boolean[] = []
    const left = new Set<string | undefined>()
    const send = window.fetch
    const fetch = (...[to, how]: Parameters<typeof send>) => {
      left.add(
        /approvals\/([^/]+)\/decision/.exec(to instanceof Request ? to.url : String(to))?.[1],
      )
      return send(to, how)
    }
    Object.assign(window, { looked, fetch })
    window.addEventListener(
      'pointerdown',
      ({ target }) => {
        // What the browser hit, by the last picture: the guard may take the grey away at this very press.
        const under = target instanceof Element ? target.closest('button') : null
        const asks = under?.closest('.bold-approval')?.textContent ?? ''
        looked.push(
          /^(Allow|Approve)$/.test(under?.textContent ?? '') &&
            !under!.closest('[data-settling]') &&
            !left.has(/step-\d+/.exec(asks)?.[0]),
        )
      },
      true,
    )
  })
  const box = (await button.boundingBox())!
  for (let n = 1; n <= times; n += 1) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down({ clickCount: n })
    await page.mouse.up({ clickCount: n })
    await page.waitForTimeout(gap)
  }
  return page.evaluate(
    () => (window as unknown as { looked: boolean[] }).looked.filter(Boolean).length,
  )
}

for (const gap of [150, 300, 420])
  test(`pressed every ${gap} ms, each press on an Allow that looks ready counts, and no other`, async ({
    page,
  }) => {
    const { sent } = await bell(
      page,
      Array.from({ length: 9 }, (_, n) => request(`step-${n}`, 'crew', 10 + n)),
    )
    const ready = await pressOn(page, gap, 20)
    await expect.poll(() => sent.length).toBe(ready)
    expect(ready).toBeGreaterThan(2)
    expect(ready).toBeLessThan(9)
    expect(new Set(sent).size).toBe(sent.length)
  })

test('a row that looks ready counts while the card around it waits', async ({ page }) => {
  const { sent } = await bell(
    page,
    [1, 2, 3, 4, 5].map((n) => request(`step-${n}`, 'crew', 10 + n)),
  )
  const card = cards(page)
  await card.getByRole('button', { name: '4 more', exact: true }).click()
  for (let n = 0; n < 3; n += 1) await card.getByRole('button', { name: 'Next request' }).click()
  await expect(card).toHaveAttribute('data-pin-key', 'approval:step-4')
  await page.waitForTimeout(1200)
  const row = card.getByRole('button', { name: /^Allow .*step-1$/ })
  await allow(page).click()
  await expect(card).toHaveAttribute('data-pin-key', 'approval:step-5')
  const box = (await row.boundingBox())!
  const looks = await card.evaluate((one) => [
    one.hasAttribute('data-settling'),
    one.querySelector('[data-request="step-1"]')!.hasAttribute('data-settling'),
  ])
  expect(looks).toEqual([true, false])
  // Each button is grey exactly when the nearest request around it has the mark.
  const differ = await card.evaluate(
    (one) =>
      [...one.querySelectorAll('button')].filter((button) => {
        let grey = false
        for (let at: Element | null = button; at && at !== one; at = at.parentElement)
          grey ||= getComputedStyle(at).opacity === '0.55'
        const own = button.closest('li[data-request], .bold-queue-ask')
        const owner = own ?? (button.closest('.bold-queue-row') ? null : one)
        return grey !== !!owner?.hasAttribute('data-settling')
      }).length,
  )
  expect(differ).toBe(0)
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect.poll(() => sent).toEqual(['step-4', 'step-1'])
})

test('answered in another window, the next one that comes under the pointer waits here too', async ({
  page,
  context,
}) => {
  const all = [request('tests', 'crew', 30), request('notes', 'docs', 20)]
  const here = await bell(page, all)
  const other = await context.newPage()
  const there = await bell(other, all)
  const box = (await allow(page).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await allow(other).click()
  await expect.poll(() => there.sent).toEqual(['tests'])
  await here.tell('approval.updated', all[0]!, 1001)
  // As soon as the next one is drawn: a press before that answers the one that still stands there.
  await page.waitForFunction(() =>
    document.querySelector('.bold-needs-panel [data-pin-key]')?.textContent?.includes('notes'),
  )
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(cards(page)).toHaveCount(1)
  expect(here.sent).toEqual([])
  await allow(page).click()
  await expect.poll(() => here.sent).toEqual(['notes'])
})

test('Space that went down on one request answers no other when it comes up', async ({ page }) => {
  const all = [request('tests', 'crew', 30), request('more', 'crew', 31)]
  const { sent, tell } = await bell(page, all)
  await allow(page).focus()
  await page.keyboard.down('Space')
  Object.assign(all[0]!, {
    ...{ phase: 'decided', status: 'approved', actionable: false, delivery: 'applied' },
    decision: { choice: 'once', by: 'you', at: at(50) },
  })
  await tell('approval.updated', all[0]!, 1001)
  await expect(cards(page)).toContainText('pnpm run more')
  for (let n = 0; n < 4; n += 1) await page.keyboard.down('Space')
  await page.waitForTimeout(700)
  await page.keyboard.up('Space')
  await page.waitForTimeout(200)
  expect(sent).toEqual([])
  await allow(page).focus()
  await page.keyboard.press('Space')
  await expect.poll(() => sent).toEqual(['more'])
})

/** The server as it runs, with these requests waiting in it. */
async function waiting(page: Page, requests: Json[]) {
  const sent: string[] = []
  await page.route(/\/api\/approvals(\?|\/|$)/, (route) => {
    const id = /approvals\/([^/]+)\/decision/.exec(route.request().url())?.[1]
    if (!id) return route.fulfill({ json: { asOfSeq: 1, items: requests, nextCursor: null } })
    sent.push(id)
    const found = requests.find((one) => one['id'] === id)!
    Object.assign(found, {
      ...{ phase: 'decided', status: 'approved', actionable: false, delivery: 'applied' },
      decision: { choice: 'once', by: 'you', at: at(50) },
    })
    return route.fulfill({ json: found })
  })
  return sent
}
const several = (over: Json = {}) =>
  Array.from({ length: 9 }, (_, n) => ({ ...request(`step-${n}`, '', 10 + n), refs: [], ...over }))

for (const { name, open, over } of [
  { name: 'an agent’s screen', open: '/b/screen/builder', over: {} },
  {
    name: 'the shared browser',
    open: '/b/screens/shared-browser',
    over: { sandbox: { kind: 'shared-desk', network: true, folder: null } },
  },
  { name: 'the chat beside Code', open: '/b/code/project%3Ascore', over: {} },
])
  test(`the same on the page of ${name}`, async ({ page }) => {
    await pair(page)
    const sent = await waiting(page, several(over))
    // What other specs say in the same chat would move the card away between the pointer's down and up.
    await page.route('**/api/stream*', () => {})
    if (/Code/.test(name)) {
      await serveCode(page, sampleCode().code)
      await showPart(page, 'agent')
    }
    await page.route('**/api/settings/shared-browser', (route) =>
      route.fulfill({ json: { on: true, note: 'Made up.', readers: [] } }),
    )
    await page.goto(open)
    const button = page.getByRole('button', { name: /^(Allow|Approve)$/ }).first()
    await expect(button).toBeVisible()
    await button.scrollIntoViewIfNeeded()
    await page.waitForTimeout(1600)
    const ready = await pressOn(page, 300, 12, button)
    await expect.poll(() => sent.length).toBe(ready)
    expect(ready).toBeGreaterThan(1)
    expect(new Set(sent).size).toBe(sent.length)
  })
