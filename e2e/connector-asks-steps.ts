import { expect, type Locator, type Page } from '@playwright/test'
import { join } from 'node:path'

// Steps of the specs in which a connector asks the person (RT.R3-31). Gmail is made up inside the server and signed in already.

const web = { 'x-score-client': 'web' }
const out = process.env.SCORE_ELICIT_OUT

/** Gives Gmail to the agent; what moves to the trash asks, or runs without Score asking. */
export async function giveGmail(
  page: Page,
  agentId: string,
  trash: 'ask' | 'run',
  password: string,
) {
  const given = await page.request.put('/api/mcp-servers/gmail/agents', {
    headers: web,
    data: { agentIds: [agentId] },
  })
  expect(given.ok(), await given.text()).toBe(true)
  const { items } = (await (await page.request.get('/api/mcp-servers')).json()) as {
    items: { id: string; tools: { name: string; digest: string }[] }[]
  }
  const tools = items.find(({ id }) => id === 'gmail')!.tools
  for (const [name, level] of [
    ['search_threads', 'run'],
    ['trash_thread', trash],
  ] as const) {
    const { digest } = tools.find((tool) => tool.name === name)!
    const set = await page.request.put(`/api/mcp-servers/gmail/tools/${name}`, {
      headers: web,
      data: { level, digest, ...(level === 'run' ? { password } : {}) },
    })
    expect(set.ok(), await set.text()).toBe(true)
  }
}

/**
 * The page at the three widths, in both looks; nothing may be wider than the window. `of`: the card, which is also taken whole,
 * from its first word to its last, with the window as high as that needs.
 */
export async function askPictures(page: Page, name: string, of?: Locator) {
  for (const width of [1440, 1920, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('[data-ui="bold"]').first()).toHaveAttribute(
        'data-look',
        colorScheme,
      )
      const wide = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(wide, `${name} ${width}`).toBeLessThanOrEqual(width)
      // No button of the card reaches over its edge.
      if (of) {
        const over = await of.evaluate((card) =>
          [...card.querySelectorAll('button')]
            .filter((one) => one.getBoundingClientRect().right > card.getBoundingClientRect().right)
            .map((one) => one.textContent),
        )
        expect(over, `${name} ${width}`).toEqual([])
      }
      if (!out) continue
      const path = (part: string) => join(out, `${name}-${width}-${colorScheme}${part}.png`)
      await page.screenshot({ path: path('') })
      if (!of) continue
      await of.scrollIntoViewIfNeeded()
      const { height } = (await of.boundingBox())!
      await page.setViewportSize({ width, height: Math.ceil(height) + 700 })
      await of.screenshot({ path: path('-card') })
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
}

/** On a phone: all nine lines are in the page, none in a box of its own that scrolls, and "Allow 9" stands under the last. */
export async function listScrollsWithTheChat(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 })
  const list = page.locator('.score-approval-list').filter({ visible: true }).first()
  const [last, allow] = await Promise.all([
    list.locator('li').nth(8).boundingBox(),
    page.getByRole('button', { name: 'Allow 9' }).filter({ visible: true }).first().boundingBox(),
  ])
  expect(allow!.y).toBeGreaterThan(last!.y + last!.height)
  const boxes = await list.evaluate((element) => {
    const found: string[] = []
    for (let one: Element | null = element; one?.closest('.bold-approval'); one = one.parentElement)
      if (one.scrollHeight > one.clientHeight + 1 && getComputedStyle(one).overflowY !== 'visible')
        found.push(one.className)
    return found
  })
  expect(boxes).toEqual([])
  await page.setViewportSize({ width: 1440, height: 900 })
}

/** Gmail's card with the tick: a wrong password keeps nothing, the right one answers all `count` and keeps the question. */
export async function answerGmailForGood(page: Page, count: number, password: string) {
  const card = page.locator('.bold-approval').filter({ visible: true, hasText: 'Gmail asks:' }).first() // prettier-ignore
  await expect(card).toBeVisible({ timeout: 20_000 })
  const tick = card.getByRole('checkbox', { name: /^Next time, my Allow in Score/ })
  await expect(tick).not.toBeChecked()
  await askPictures(page, '2b-gmail-asks-once', card)
  await tick.check()
  const allow = card.getByRole('button', { name: `Allow once (${count})` })
  await expect(allow).toBeDisabled()
  await askPictures(page, '2c-for-good', card)
  for (const word of ['not the password', password]) {
    await tick.setChecked(true)
    await card.getByLabel('Security password').fill(word)
    await allow.click()
    if (word !== password) await expect(card.getByRole('alert')).toBeVisible({ timeout: 20_000 })
  }
}
