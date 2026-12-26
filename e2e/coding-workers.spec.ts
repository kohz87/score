import { mkdirSync } from 'node:fs'
import { ORCH_ACKNOWLEDGEMENT_TEXT } from '../packages/contract/src/index.ts'
import { expect, test, type Page } from '@playwright/test'
import { fixtureNow } from './now-fixture.ts'
import { orchestrationFixtures } from './orchestration-fixtures.ts'
import { api, removeCodingAgent } from './coding-helpers.ts'
import { holdLockPerTest } from './locks.ts'
import { makeTeam } from './one-job-helpers.ts'
import { pair } from './pair.ts'
import { openFrozenRunInChat } from './recipe-run.ts'
import { visualFixtures } from './visual-fixtures.ts'

// PLAN 7.7b, coding agents as workers, in the browser against the fake adapter. No real coding agent is started and no
// model is called. Fake mode has no supervised units and the team has no coding agent, so each test puts one in front of
// the real dialog or diagram by answering the browser's own requests (the technique of the visual baselines).

const shots = process.env.SCORE_UI_SHOTS
const shot = async (page: Page, name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false })
}

const policy = 'c'.repeat(64)
const readyPreflight = {
  ok: true,
  checks: [{ id: 'listener', status: 'ok', message: 'The loopback MCP listener is up' }],
  workers: [
    {
      agentId: '',
      runtime: 'codex',
      readiness: 'ready',
      detail: null,
      policyId: policy,
      reach:
        'Reads any file you can read, not only the ones in /home/example/site. It changes files only inside /home/example/site and temporary folders.',
      reachBeyondWorkspace: true,
    },
  ],
  gatePolicyNotes: {
    'every-step': 'Every step waits for you.',
    'lead-asks': 'Steps start unless the lead asks you first.',
    none: 'Steps start at once.',
  },
  acknowledgementText: ORCH_ACKNOWLEDGEMENT_TEXT,
  defaults: {
    maxSteps: 12,
    maxLeadTurns: 20,
    maxConcurrentSteps: 2,
    leadTurnEstimateUsd: 0.25,
    stepEstimateUsd: 0.5,
    codingSteps: 10,
  },
  reserveBytes: 1000,
}

/**
 * A coding agent in front of the real server's team list, by answering the browser's own request. Making a real one
 * would change the team that the other specs count, which they run in parallel with this one.
 */
async function withCodingAgent(page: Page, id: string) {
  await page.route('**/api/agents', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const body = (await response.json()) as { items: Record<string, unknown>[] }
    body.items.push({
      ...body.items[0],
      id,
      name: id,
      role: 'Codex coding agent',
      runtime: 'codex',
      style: { color: '#19C39A', shape: 'hexagon' },
      status: 'idle',
      activity: null,
      served: true,
    })
    await route.fulfill({ response, json: body })
  })
}

async function openDialog(page: Page, agent: string) {
  // 3.28.0: the seeded team room holds jobs, so a start there asks which chat; this starts in a team of its own.
  const team = await makeTeam(page, 'Coding')
  await page.goto(`/b?room=${team.id}&start=job`)
  const dialog = page.getByRole('dialog', { name: 'Start a job' })
  await expect(dialog).toBeVisible()
  // "lead decides" is the default plan; the lead hands steps only to the agents ticked here.
  await dialog.getByLabel('What should the team do?').fill('Add a changelog page to the site')
  // Every teammate starts ticked: leave only the coding agent, as the old dialog started with none.
  const picker = dialog.getByRole('group', { name: 'Agents allowed' })
  // The team list can still be filling in: set it until only the coding agent is ticked.
  await expect(async () => {
    for (const box of await picker.getByRole('checkbox').all()) {
      const name = (await box.locator('xpath=ancestor::label').innerText()).trim()
      if (name === agent) await box.check()
      else await box.uncheck()
    }
    await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(1)
  }).toPass({ timeout: 15_000 })
  return dialog
}

// The dialog's allowed agents are the whole team: no other spec may add a coding agent while these run.
holdLockPerTest('roster')

test('a coding agent the computer can’t run as a service is refused in plain words', async ({
  page,
}) => {
  const id = `coder-${Date.now().toString(36)}`
  await pair(page)
  await withCodingAgent(page, id)
  // What the real server answers on a computer without supervised services (covered by the server tests).
  await page.route('**/api/orchestrations/preflight*', async (route) => {
    await route.fulfill({
      status: 422,
      json: {
        error: {
          code: 'coding_workers_need_units',
          message: 'Coding agents can take steps only where Score runs them as system services.',
        },
      },
    })
  })
  const dialog = await openDialog(page, id)
  await expect(dialog).toContainText(
    'Coding agents can take steps only where Score runs them as system services',
  )
  await dialog.getByRole('checkbox', { name: /Score controls the work it starts/ }).check()
  await expect(dialog.getByRole('button', { name: 'Start the job' })).toBeDisabled()
})

test('an agent that is removed while the dialog is open doesn’t keep the job from starting', async ({
  page,
  context,
}) => {
  const id = `leaves-${Date.now().toString(36)}`
  await pair(page)
  await api(page, 'coding-agents', {
    ...{ id, name: id, role: 'Worker', runtime: 'codex', acknowledgeReads: true },
    style: { color: '#4C8DFF', shape: 'hexagon' },
  })
  const other = await context.newPage()
  try {
    const team = await makeTeam(page, 'Leaves')
    await page.goto(`/b?room=${team.id}&start=job`)
    const dialog = page.getByRole('dialog', { name: 'Start a job' })
    await dialog.getByLabel('What should the team do?').fill('Add a changelog page to the site')
    await dialog.getByRole('checkbox', { name: /Score controls the work it starts/ }).check()
    const picker = dialog.getByRole('group', { name: 'Agents allowed' })
    await expect(picker.getByRole('checkbox', { name: id })).toBeChecked()
    // The person's own list from here on, with the agent in it.
    await picker.getByRole('checkbox', { name: 'designer' }).uncheck()
    await removeCodingAgent(other, id)
    await expect(picker.getByText(id)).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Start the job' })).toBeEnabled()
    await expect(dialog.getByRole('region', { name: 'Before it starts' })).not.toContainText(id)
  } finally {
    await removeCodingAgent(other, id)
  }
})

test('the start dialog explains what a coding agent can read and asks for one acknowledgement', async ({
  page,
}) => {
  const id = `coder-${Date.now().toString(36)}`
  await pair(page)
  await withCodingAgent(page, id)
  // The agent changes while the person decides: the next read carries another policy.
  let current = policy
  await page.route('**/api/orchestrations/preflight*', async (route) => {
    await route.fulfill({
      json: {
        ...readyPreflight,
        workers: [{ ...readyPreflight.workers[0], agentId: id, policyId: current }],
      },
    })
  })
  let created: Record<string, unknown> | undefined
  await page.route('**/api/orchestrations', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    created = route.request().postDataJSON() as Record<string, unknown>
    current = 'd'.repeat(64)
    await route.fulfill({
      status: 409,
      json: { error: { code: 'policy_changed', message: 'changed', details: { agentId: id } } },
    })
  })
  const dialog = await openDialog(page, id)
  const section = dialog.locator('.start-reach')
  await expect(section).toHaveAttribute('data-protected', 'block')
  await expect(section).toContainText('Reads any file you can read')
  await dialog.getByRole('checkbox', { name: /Score controls the work it starts/ }).check()
  const start = dialog.getByRole('button', { name: 'Start the job' })
  await expect(start).toBeDisabled()
  await section
    .getByRole('checkbox', { name: /I understand what these coding agents can read/ })
    .check()
  await expect(start).toBeEnabled()
  await shot(page, 'start-dialog-coding')
  await start.click()
  await expect(dialog.getByText(/A coding agent changed since you looked/)).toBeVisible()
  // What it can read is read again, and has to be accepted again.
  await expect(
    section.getByRole('checkbox', { name: /I understand what these coding agents can read/ }),
  ).not.toBeChecked({ timeout: 20_000 })
  await expect(start).toBeDisabled()
  expect(created).toMatchObject({
    allowedAgents: [id],
    codingPolicies: { [id]: policy },
    acknowledgeCodingReach: { policyIds: [policy] },
    codingSteps: readyPreflight.defaults.codingSteps,
  })
})

test.describe('a coding step on the Job map', () => {
  test.use({ timezoneId: 'UTC', locale: 'en-GB' })

  test('a blocked step offers its actions', async ({ page }) => {
    await page.clock.setFixedTime(new Date(fixtureNow))
    const agents = structuredClone(visualFixtures['/api/agents']) as {
      items: { id: string; runtime?: string }[]
    }
    for (const agent of agents.items) if (agent.id === 'reviewer') agent.runtime = 'claude-code'
    const snapshot = structuredClone(orchestrationFixtures['/api/orchestrations/orch-1']) as {
      orchestration: Record<string, unknown> & { needsYou: unknown[] }
    }
    snapshot.orchestration.needsYou.push({
      kind: 'policy_changed',
      stepId: 's2',
      agentId: 'reviewer',
      currentPolicyId: policy,
    })
    snapshot.orchestration.coding = { stepLimit: 10, acceptedUnknownCost: [], workers: [] }
    const list = structuredClone(orchestrationFixtures['/api/orchestrations']) as {
      items: { needsYou: unknown[] }[]
    }
    list.items[0]!.needsYou = snapshot.orchestration.needsYou
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1280, height: 1100 })
    // 3.29.0: the run is read in its chat (no run page): the decision is a needs-you card there, the diagram and the log
    // are the Graph tab.
    await openFrozenRunInChat(page, {
      recipe: { kind: 'orchestration', ref: 'orch-1' },
      posted: [],
      reads: {
        ...Object.fromEntries(
          Object.entries(orchestrationFixtures).filter(([key]) =>
            key.startsWith('/api/orchestrations/'),
          ),
        ),
        '/api/agents': agents,
        '/api/orchestrations': list,
        '/api/orchestrations/orch-1': snapshot,
        '/api/orchestrations/preflight': {
          ...readyPreflight,
          workers: [
            {
              ...readyPreflight.workers[0],
              agentId: 'reviewer',
              runtime: 'claude-code',
              reach: 'Reads and edits files in /home/example/site.',
              reachBeyondWorkspace: false,
            },
          ],
        },
      },
    })
    // RT.U1-20: a run's decisions take turns in one place; this one was asked last.
    await page.getByRole('button', { name: 'Previous decision' }).click()
    const card = page.getByRole('region', { name: 'New settings for reviewer' })
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', { name: 'Use the new settings' })).toBeEnabled()
    await page
      .getByRole('region', { name: 'Current job' })
      .getByRole('button', { name: 'Job menu' })
      .click()
    await page.getByRole('menuitem', { name: 'Show graph' }).click()
    // 3.29.1: the step diagram was removed (owner); the job map's worker card names the program instead.
    const map = page.getByRole('region', { name: 'Job map' })
    await expect(map).toBeVisible()
    await expect(
      map.getByRole('button', { name: /^Workers layer: .*\(Claude Code\)/ }).first(),
    ).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.locator('.bold-topic-graph').screenshot({ path: `${shots}/flow-coding-step.png` })
    }
  })
})
