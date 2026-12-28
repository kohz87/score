import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { api, removeCodingAgent } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { setScorePassword } from './score-worker.ts'

// Two coding agents for the specs of goals, played by the made-up programs.

/** The pictures for the design check, when asked for (SCORE_GOAL_SHOTS=<folder>). */
export async function shot(page: Page, name: string) {
  const folder = process.env['SCORE_GOAL_SHOTS']
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`) })
}
export const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)

export async function withAgents(
  page: Page,
  tag: string,
  work: (ids: string[]) => Promise<void>,
  second: 'claude-code' | 'codex' = 'claude-code',
) {
  const ids = ['atlas', 'birch'].map((name) => `${name}-${tag}-${Date.now().toString(36)}`)
  await pair(page, 'score-agent')
  await setScorePassword(page)
  await withLock('roster', async () => {
    try {
      await page.goto('/b/agents')
      for (const [n, id] of ids.entries())
        await api(page, 'coding-agents', {
          ...{
            id,
            name: n ? 'Birch' : 'Atlas',
            runtime: n ? second : 'claude-code',
            permission: 'workspace-write',
          },
          acknowledgeReads: true,
          style: { color: n ? '#FFB61E' : '#19C39A', shape: 'triangle' },
        })
      await work(ids)
    } catch (error) {
      // The agents may still be at work then. Its own failure is what the test has to show.
      for (const [n, id] of ids.entries())
        await removeCodingAgent(page, id, n ? 'Birch' : 'Atlas').catch(() => {})
      throw error
    }
    for (const [n, id] of ids.entries()) await removeCodingAgent(page, id, n ? 'Birch' : 'Atlas')
  })
}
