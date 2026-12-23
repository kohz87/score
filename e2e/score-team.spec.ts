import { expect, test, type Page } from '@playwright/test'
import { ORCH_ACKNOWLEDGEMENT_TEXT } from '../packages/contract/src/index.ts'
import { composerOf, messageWith, streamOf } from './bold-chat-helpers.ts'
import { makeTeam } from './one-job-helpers.ts'
import { pair } from './pair.ts'

// Score agents as a team, in fake mode (RT.R3): one leads a job with a Score and a Codex worker, a worker's command is
// allowed in the job's own chat, and two of them talk until a person stops them. No model is asked and nothing is run:
// `[fake:lead]` and the like choose what an agent does (apps/server/src/runtimes/score/fake-tools.ts), and Codex is a script
// under a made-up service manager (score-agent-server.mjs).
const web = { 'x-score-client': 'web' }

async function post<T>(page: Page, url: string, data: object): Promise<T> {
  const response = await page.request.post(url, { headers: web, data })
  expect(response.ok(), `${url}: ${await response.text()}`).toBe(true)
  return (await response.json()) as T
}
async function get<T>(page: Page, url: string): Promise<T> {
  const response = await page.request.get(url)
  expect(response.ok(), url).toBe(true)
  return (await response.json()) as T
}
const unique = (word: string) =>
  `${word}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

/** Score agents with a folder each, on made-up models. */
async function scoreAgents(page: Page, ...words: string[]): Promise<string[]> {
  const providerId = unique('models')
  await post(page, '/api/model-providers', {
    ...{ id: providerId, kind: 'openai-compatible', label: 'Made-up models' },
    ...{ baseUrl: 'http://127.0.0.1:9/v1', local: true, pricing: 'none' },
  })
  const ids: string[] = []
  for (const word of words) {
    const id = unique(word)
    await post(page, '/api/score-agents', {
      ...{ id, name: id, role: 'Works in a team' },
      style: { color: '#19C39A', shape: 'hexagon' },
      model: { providerId, model: 'fake-large' },
    })
    await post(page, `/api/agents/${id}/profile/workspace`, {})
    ids.push(id)
  }
  return ids
}

interface Orchestration {
  status: string
  stepsList: { agentId: string; status: string }[]
}
const jobOf = async (page: Page, id: string) =>
  (await get<{ orchestration: Orchestration }>(page, `/api/orchestrations/${id}`)).orchestration

/** Starts a job in a team of its own, as the person who accepts what preflight shows, and opens its chat. */
async function startJob(page: Page, lead: string, workers: string[], goal: string) {
  const team = await makeTeam(page, 'Job', [lead, ...workers])
  const query = new URLSearchParams({ leadAgentId: lead, allowedAgents: workers.join(',') })
  const preflight = await get<{
    ok: boolean
    workers: { agentId: string; policyId: string; reachBeyondWorkspace: boolean }[]
  }>(page, `/api/orchestrations/preflight?${query.toString()}`)
  expect(preflight).toMatchObject({ ok: true })
  const { orchestration } = await post<{ orchestration: { id: string } }>(
    page,
    '/api/orchestrations',
    {
      ...{ goal, leadAgentId: lead, allowedAgents: workers, gatePolicy: 'none' },
      acknowledgement: { text: ORCH_ACKNOWLEDGEMENT_TEXT },
      codingPolicies: Object.fromEntries(
        preflight.workers.map(({ agentId, policyId }) => [agentId, policyId]),
      ),
      acknowledgeCodingReach: {
        policyIds: preflight.workers.flatMap((worker) =>
          worker.reachBeyondWorkspace ? [worker.policyId] : [],
        ),
      },
      topic: { roomId: team.id, title: goal },
    },
  )
  await page.goto(`/b?room=${team.id}`)
  return orchestration.id
}

test('a Score lead with a Score and a Codex worker finishes a small job', async ({ page }) => {
  test.setTimeout(120_000)
  await pair(page, 'score-agent')
  const [lead, builder] = (await scoreAgents(page, 'lead', 'builder')) as [string, string]
  const coder = unique('coder')
  await post(page, '/api/coding-agents', {
    ...{ id: coder, name: coder, runtime: 'codex', permission: 'workspace-write' },
    ...{ style: { color: '#2F6BFF', shape: 'square' }, acknowledgeReads: true },
  })
  const id = await startJob(page, lead, [builder, coder], 'Write the notes [fake:lead]')
  await expect
    .poll(async () => (await jobOf(page, id)).status, { timeout: 60_000 })
    .toBe('succeeded')
  expect((await jobOf(page, id)).stepsList).toMatchObject([
    { agentId: builder, status: 'succeeded' },
    { agentId: coder, status: 'succeeded' },
  ])
  const run = page.getByRole('region', { name: /^Run: Write the notes/ })
  await expect(run).toContainText('2 of 2 steps done', { timeout: 15_000 })
  await expect(run).toContainText('Succeeded')
})

for (const width of [1280, 390])
  test(`the card of a worker is answered in the job's chat, at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width, height: 844 })
    await pair(page, 'score-agent')
    const [lead, builder] = (await scoreAgents(page, 'lead', 'builder')) as [string, string]
    const id = await startJob(page, lead, [builder], 'Tidy up [fake:lead-asks]')
    const card = page
      .locator('[data-protected]')
      .filter({ hasText: 'rm -rf build' })
      .filter({ has: page.getByRole('button', { name: 'Approve', exact: true }) })
    await expect(card.first()).toBeVisible({ timeout: 30_000 })
    expect((await jobOf(page, id)).status).toBe('running')
    await card.first().getByRole('button', { name: 'Approve', exact: true }).click()
    await expect
      .poll(async () => (await jobOf(page, id)).status, { timeout: 60_000 })
      .toBe('succeeded')
    await expect(card).toHaveCount(0)
  })

test('two Score agents talk in a room without end, until Stop', async ({ page }) => {
  test.setTimeout(120_000)
  await pair(page, 'score-agent')
  const [one, two] = (await scoreAgents(page, 'one', 'two')) as [string, string]
  const team = await makeTeam(page, 'Talk', [one, two])
  await page.goto(`/b?room=${team.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await composerOf(page).fill(`Talk it over [fake:handoff] ${one} ${two}`)
  await composerOf(page).press('Enter')
  const said = messageWith(page, 'Your turn again.')
  // More than any limit there ever was: four hand-overs in a chain, twelve turns in an exchange.
  await expect.poll(() => said.count(), { timeout: 60_000 }).toBeGreaterThan(14)
  await expect(streamOf(page)).not.toContainText(/limit/i)
  // The talk is no job, so its Stop is the one of the reply being written. One press ends the talk, not one reply.
  const stopped = page.waitForResponse(
    (response) => response.url().endsWith('/stop') && response.ok(),
  )
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await stopped
  await page.waitForTimeout(500)
  const after = await said.count()
  await page.waitForTimeout(3000)
  expect(await said.count()).toBe(after)
})

test('the person types and sends while an agent is writing: nothing typed is lost, and each message is answered', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await pair(page, 'score-agent')
  const [one, two] = (await scoreAgents(page, 'one', 'two')) as [string, string]
  const team = await makeTeam(page, 'Typing', [one, two])
  await page.goto(`/b?room=${team.id}`)
  const composer = composerOf(page)
  await expect(composer).toBeEnabled({ timeout: 30_000 })
  await composer.fill('Tell it slowly [fake:slow]')
  await composer.press('Enter')
  await expect(messageWith(page, 'Part 2.')).toBeVisible({ timeout: 20_000 })
  // Letter by letter, while the reply grows above it.
  const words = `@${two} Look at the second half, please`
  await composer.pressSequentially(words, { delay: 60 })
  await expect(composer).toHaveText(words)
  await expect(composer).toBeFocused()
  await expect(streamOf(page)).not.toContainText('Part 20.')
  // The list of names may be open: the first Escape closes it.
  await composer.press('Escape')
  await composer.press('Enter')
  await expect(messageWith(page, 'Look at the second half')).toHaveCount(1)
  await composer.pressSequentially('And without a name', { delay: 30 })
  await composer.press('Enter')
  await expect(messageWith(page, 'And without a name')).toHaveCount(1)
  // The one at work goes on to its end, the other answers beside it, and the unnamed message comes after: a reply each.
  const from = (name: string) => page.getByRole('article', { name: `Message from ${name}` })
  await expect(from(one)).toHaveCount(2, { timeout: 40_000 })
  await expect(from(one).first()).toContainText('Part 20.')
  await expect(from(one).last()).toContainText('No model was asked.', { timeout: 20_000 })
  await expect(from(two)).toHaveCount(1)
  await page.waitForTimeout(1500)
  await expect(from(one)).toHaveCount(2)
  await expect(from(two)).toHaveCount(1)
})
