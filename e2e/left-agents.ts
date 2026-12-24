import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { makeRoom, say } from './rooms.ts'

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

/** Gives the made-up Hermes' agent a piece of work and waits until it is done, for what stands in its runs and steps. */
export async function keeperWorks(page: Page, text: string): Promise<void> {
  const room = await makeRoom(page, 'work', ['keeper'], 'keeper')
  await say(page, room.id, text, 'keeper')
  const runs = async () => {
    const { items } = (await (
      await page.request.get('/api/agents/keeper/history?limit=50')
    ).json()) as { items: { title: string; outcome: string }[] }
    return items.some((run) => run.title.includes(text) && run.outcome === 'completed')
  }
  await expect.poll(runs, { timeout: 30_000 }).toBe(true)
}

/** A second agent of the made-up Hermes, on the server that has one (playwright.config.ts). Ready when this returns. */
export async function makeHermesAgent(page: Page, id: string, role: string): Promise<void> {
  const input = {
    ...{ id, name: id, role, model: 'fake-model' },
    style: { color: '#19C39A', shape: 'triangle' },
  }
  const preview = await page.request.post('/api/agents/preview', {
    headers: web,
    data: { kind: 'create', ...input },
  })
  const { hash } = (await preview.json()) as { hash: string }
  const made = await page.request.post('/api/agents', {
    headers: { ...web, 'Idempotency-Key': crypto.randomUUID() },
    data: { ...input, previewHash: hash },
  })
  expect(made.ok(), await made.text()).toBe(true)
  await expect
    .poll(
      async () => {
        const { items } = (await (await page.request.get('/api/agents')).json()) as {
          items: Listed[]
        }
        return items.find((agent) => agent.id === id)?.lifecycle?.state ?? 'ready'
      },
      { timeout: 30_000 },
    )
    .toBe('ready')
}
