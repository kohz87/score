import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { api, from, openRoom, removeCodingAgent, say } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { setScorePassword } from './score-worker.ts'

// How full the chat of a Claude Code agent is, "Compact now" and the line where it was shortened (decision 276), with the fake
// program: `[size:N]` in a message ends its turn with N tokens (fixtures/coding/fake-context.mjs).

const VIEWS = [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 },
]

/** One chat, looked at in every size and colour: each start of a program counts for all specs of this server. */
test('how full a chat is, compacting it, and the line where it was shortened', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const page = await browser.newPage({
    ...{ colorScheme: 'dark', reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
    viewport: VIEWS[0]!,
  })
  page.setDefaultTimeout(20_000)
  /** Looks at it everywhere, and takes the pictures for the design check when asked for (SCORE_CONTEXT_SHOTS=<folder>). */
  const picture = async (what: string, check?: (width: number) => Promise<void>) => {
    const folder = process.env['SCORE_CONTEXT_SHOTS']
    for (const view of VIEWS) {
      await page.setViewportSize(view)
      await check?.(view.width)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true) // prettier-ignore
      for (const colorScheme of folder ? (['light', 'dark'] as const) : []) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await page.screenshot({ path: join(folder!, `${what}-${view.width}-${colorScheme}.png`) })
      }
    }
    await page.setViewportSize(VIEWS[0]!)
  }
  const tag = Date.now().toString(36)
  const [claude, codex] = [`cc-opus-${tag}`, `astra-${tag}`]
  await pair(page, 'score-agent')
  await setScorePassword(page)
  await withLock('roster', async () => {
    try {
      await page.goto('/b/agents')
      const style = { color: '#19C39A', shape: 'triangle' }
      const both = { permission: 'read-only', acknowledgeReads: true, style }
      await api(page, 'coding-agents', { ...both, id: claude, name: 'cc-opus', runtime: 'claude-code' }) // prettier-ignore
      await api(page, 'coding-agents', { ...both, id: codex, name: 'astra', runtime: 'codex' })
      await inItsChat()
      await inARoom()
    } finally {
      await removeCodingAgent(page, claude, 'cc-opus')
      await removeCodingAgent(page, codex, 'astra')
    }
  })
  await page.close()

  async function inItsChat() {
    const chat = page.locator('main')
    const meter = page.locator('.cx-meter')
    const panel = page.getByRole('dialog', { name: 'cc-opus context details' })
    const press = panel.locator('.chat-ctx-primary')
    const note = panel.getByRole('status')
    const sizes = new Map<number, number[]>()
    /** Every state has one size and place, and nothing leaves the window. */
    const look = (what: string) =>
      picture(what, async (width) => {
        const measure = async () => {
          const at = (await panel.boundingBox())!
          const [button, below] = [(await press.boundingBox())!, (await meter.boundingBox())!]
          return [at.x, at.y, at.width, at.height, button.x, button.y, button.width, below.x, below.width].map(Math.round) // prettier-ignore
        }
        // The page places the panel anew after the window changed its size: measure where it comes to rest.
        let size = await measure()
        await expect(async () => {
          const before = size
          await page.waitForTimeout(100)
          size = await measure()
          expect(size).toEqual(before)
        }).toPass({ timeout: 5_000 })
        const at = (await panel.boundingBox())!
        if (!sizes.has(width)) sizes.set(width, size)
        expect(size, `${what} at ${width}`).toEqual(sizes.get(width))
        expect(at.x).toBeGreaterThanOrEqual(0)
        expect(at.x + at.width).toBeLessThanOrEqual(width)
        expect(at.y).toBeGreaterThanOrEqual(0)
      })
    await page.goto(`/b?with=${claude}`)
    await expect(meter).toHaveText('Context not known')
    await meter.click()
    await expect(note).toHaveText('It is known after the first reply.')
    await expect(press).toBeDisabled()
    await look('not-known')
    await page.keyboard.press('Escape')

    await say(chat, 'Which colours are on the first page? [size:248000]')
    await expect(meter).toHaveText('Context 62%')
    await picture('chat')
    await meter.click()
    await expect(panel).toContainText('248,000 of 400,000 tokens (62%)')
    await expect(panel).toContainText('Shortens by itself at about 92%')
    await look('chat-open')

    // The words go with /compress too. It can be stopped, and nothing was shortened.
    await page.keyboard.press('Escape')
    await say(chat, '/compress the colours we chose [slow]')
    await expect(panel.getByRole('textbox')).toHaveValue('the colours we chose [slow]')
    // The button is Stop then, in the same place; the second press of a double press isn't one.
    await press.dblclick()
    await expect(meter).toHaveText('Compacting…')
    await expect(press).toHaveText('Stop')
    await expect(note).toContainText('cc-opus is summing up.')
    await settled()
    await look('compacting')
    await expect(meter).toHaveText('Compacting…')
    await panel.getByRole('button', { name: 'Stop compacting' }).click()
    await expect(note).toHaveText('Stopped before it was done. The chat is as it was.')
    await expect(meter).toHaveText('Context 62%')
    await look('stopped')
    await settled()

    await panel.getByRole('textbox').fill('the colours we chose')
    await press.click()
    await expect(note).toContainText('62%')
    await expect(meter).toHaveText('Context 18%')
    await expect(panel.getByRole('textbox')).toHaveValue('')
    await look('done')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('note')).toContainText('You shortened the conversation here · 62% → 18%') // prettier-ignore

    await say(chat, 'Look at the form [size:364000]')
    await expect(meter).toHaveText('Context 91%')
    await meter.click()
    await expect(panel).toContainText('Nearly full.')
    await look('full')
    await page.keyboard.press('Escape')
    await say(chat, 'What can go? [shortens] [size:364000]')
    const line = page.getByRole('note').filter({ hasText: 'The conversation was shortened' })
    await expect(line).toContainText('The conversation was shortened here · 91% → 22% · What it kept') // prettier-ignore
    await expect(meter).toHaveText('Context 22%')
    await expect(from(chat, 'cc-opus').last()).toContainText('The form has four pages.')
    await line.scrollIntoViewIfNeeded()
    await picture('line')
    await line.getByRole('button', { name: 'What it kept' }).click()
    const kept = page.getByRole('dialog', { name: 'What it kept' })
    await expect(kept).toContainText('cc-opus goes on with this.')
    await expect(kept.getByText('Loading…')).toHaveCount(0)
    await picture('kept')
    await page.keyboard.press('Escape')
    await expect(kept).toHaveCount(0)
    // It is the server's, not this page's.
    await page.reload()
    await expect(meter).toHaveText('Context 22%')
    await expect(page.getByRole('note')).toHaveCount(2)

    await page.goto(`/b?with=${codex}`)
    await expect(meter).toHaveText('Context not known')
    await meter.click()
    const other = page.getByRole('dialog', { name: 'astra context details' })
    await expect(other).toContainText('Codex doesn’t tell how full this chat is.')
    await expect(other).toContainText('Score can’t ask it to compact.')
    await picture('codex')
  }

  /** Until a press counts again after "Compact now" and "Stop" took each other's place. */
  async function settled() {
    await page.waitForTimeout(1_100)
  }

  async function inARoom() {
    const room = await openRoom(page, 'ctx', claude, codex)
    await say(room, `@${claude} the form [shortens] [size:364000]`)
    await expect(page.getByRole('note')).toContainText('cc-opus: the conversation was shortened here · 91% → 22%') // prettier-ignore
    await page.getByRole('note').scrollIntoViewIfNeeded()
    // The meter is of the agent the message goes to.
    const meter = page.locator('.cx-meter')
    const box = room.getByRole('combobox', { name: /^Message/ })
    await box.fill(`@${claude} `)
    await expect(meter).toHaveText('Context 22%')
    await picture('room')
    await box.fill(`@${codex} `)
    await expect(meter).toHaveText('Context not known')
  }
})
