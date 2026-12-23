import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const web = { 'x-score-client': 'web' }

type Listed = { id: string; runtime?: string; lifecycle?: { state?: string } }

/**
 * Takes an agent off the shared server if a test left it there; does nothing when it is gone. For `afterEach`: that still
 * runs, with the page open, after a test ran out of time, while the `finally` of such a test finds the page closed. Specs
 * that count the team would find the agent, and the run would fail at its end (global-teardown.ts).
 */
export async function removeLeftAgent(page: Page, id: string): Promise<void> {
  const live = async () => {
    const response = await page.request.get('/api/agents')
    if (!response.ok()) return undefined
    const { items } = (await response.json()) as { items: Listed[] }
    return items.find((agent) => agent.id === id && agent.lifecycle?.state !== 'removed')
  }
  const agent = await live()
  if (!agent) return
  if (agent.runtime && agent.runtime !== 'hermes') {
    const gone = await page.request.delete(`/api/coding-agents/${id}`, { headers: web })
    expect(gone.ok(), await gone.text()).toBe(true)
    return
  }
  // A creation that was still running when the test stopped has to finish before the agent can be deleted; a deletion that
  // was, ends by itself.
  await expect
    .poll(async () => (await live())?.lifecycle?.state ?? 'ready', { timeout: 30_000 })
    .toBe('ready')
  if (!(await live())) return
  const preview = await page.request.post('/api/agents/preview', {
    headers: web,
    data: { kind: 'delete', agentId: id },
  })
  const { hash } = (await preview.json()) as { hash: string }
  const removal = await page.request.delete(`/api/agents/${id}`, {
    headers: { ...web, 'Idempotency-Key': crypto.randomUUID() },
    data: { typedName: id, previewHash: hash },
  })
  expect(removal.ok(), await removal.text()).toBe(true)
  await expect.poll(live, { timeout: 30_000 }).toBeUndefined()
}
