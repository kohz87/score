import { mkdirSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { fixtureNow } from './now-fixture.ts'
import { orchestrationFixtures } from './orchestration-fixtures.ts'
import { pair } from './pair.ts'
import { openFrozenRunInChat } from './recipe-run.ts'
import { from, openRoom, say } from './coding-helpers.ts'
import { acquireLock } from './locks.ts'

// PLAN 8.6: the quota guard in the browser, against the fake adapter. No model is called and no real CLI is started.
// The coding agent's setting runs against the real server and the fake CLI's own rate-limit record; the held step's card
// is put in front of the real live diagram by answering the browser's own requests (the technique of
// coding-workers.spec.ts). The server's side of the guard is covered by the server tests.

const shots = process.env['SCORE_UI_SHOTS']
const shot = async (page: Page, name: string, selector?: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  if (selector)
    await page
      .locator(selector)
      .first()
      .screenshot({ path: `${shots}/${name}.png` })
  else await page.screenshot({ path: `${shots}/${name}.png` })
}

const resetsAt = new Date(Date.parse(fixtureNow) + 3 * 3_600_000 + 40 * 60_000).toISOString()
const held = {
  kind: 'quota_low',
  stepId: 's3',
  agentId: 'reviewer',
  window: '5 hours',
  group: null,
  leftPercent: 6,
  resetsAt,
}

/** The fixture run with s3 held because the reviewer's 5-hour limit is low, and the people-facing card to answer. */
function heldRun() {
  const snapshot = structuredClone(orchestrationFixtures['/api/orchestrations/orch-1']) as {
    orchestration: Record<string, unknown> & {
      needsYou: unknown[]
      stepsList: Record<string, unknown>[]
      gates: unknown[]
    }
  }
  const run = snapshot.orchestration
  run.needsYou = [held]
  run.gates = []
  run.coding = { stepLimit: 10, acceptedUnknownCost: [], workers: [] }
  const s3 = run.stepsList.find((step) => step.id === 's3')!
  Object.assign(s3, {
    agentId: 'reviewer',
    status: 'queued',
    gateId: null,
    disposition: 'quota_low',
    quotaHold: {
      agentId: 'reviewer',
      window: '5 hours',
      group: null,
      leftPercent: 6,
      resetsAt,
      state: 'held',
    },
  })
  const list = structuredClone(orchestrationFixtures['/api/orchestrations']) as {
    items: { needsYou: unknown[] }[]
  }
  list.items[0]!.needsYou = [held]
  return { snapshot, list }
}

async function serveHeldRun(page: Page): Promise<{ answers: { url: string; body: unknown }[] }> {
  const { snapshot, list } = heldRun()
  const answers: { url: string; body: unknown }[] = []
  await page.clock.setFixedTime(new Date(fixtureNow))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // 3.29.0: the run is read in its chat (no run page): the card is a needs-you card there.
  await openFrozenRunInChat(page, {
    recipe: { kind: 'orchestration', ref: 'orch-1' },
    posted: answers,
    reads: {
      ...Object.fromEntries(
        Object.entries(orchestrationFixtures).filter(([key]) =>
          key.startsWith('/api/orchestrations/'),
        ),
      ),
      '/api/orchestrations': list,
      '/api/orchestrations/orch-1': snapshot,
    },
  })
  return { answers }
}

test.describe('a step held for a low limit', () => {
  test.use({ timezoneId: 'UTC', locale: 'en-GB' })

  test('admin view: the card says why, and the card sends each of the three answers', async ({
    page,
  }) => {
    const { answers } = await serveHeldRun(page)
    await page.setViewportSize({ width: 1280, height: 1100 })
    const card = page.getByRole('region', { name: 'reviewer’s limit is low' })
    await expect(card).toBeVisible()
    await expect(card).toContainText('s3 is held:')
    await expect(card).toContainText(/has 6% of its 5-hour limit left, and it resets at [^.]+\./)
    await page
      .getByRole('region', { name: 'Current job' })
      .getByRole('button', { name: 'Job menu' })
      .click()
    await page.getByRole('menuitem', { name: 'Show graph' }).click()
    // 3.29.1: the step diagram was removed (owner): the held text is the needs-you card's (heldNeedsText).
    await expect(card).toContainText(/s3 is held: reviewer(Score)?’s limit is low/)
    await page.evaluate(() => document.fonts.ready)
    await shot(page, 'held', '.orch-live')
    await card.getByRole('button', { name: 'Wait until it resets' }).click()
    await expect.poll(() => answers.length).toBe(1)
    await card.getByRole('button', { name: 'Use it anyway' }).click()
    await card.getByRole('button', { name: 'Stop the run' }).click()
    await expect.poll(() => answers.length).toBe(3)
    expect(answers.map((a) => a.url)).toEqual(
      Array(3).fill('/api/orchestrations/orch-1/steps/s3/quota'),
    )
    expect(answers.map((a) => a.body)).toEqual([
      { answer: 'wait', orchestrationRevision: 9 },
      { answer: 'use_anyway', orchestrationRevision: 9 },
      { answer: 'stop', orchestrationRevision: 9 },
    ])
  })
})

test('coding agent page: the floor is a setting, marked on the limit bars, and it is saved', async ({
  page,
}) => {
  test.setTimeout(120_000)
  // The agent is on the team for a moment (bold-team.spec.ts counts the team): hold the roster lock (locks.ts).
  const release = await acquireLock('roster')
  try {
    await codingAgentPage(page)
  } finally {
    release()
  }
})

async function codingAgentPage(page: Page) {
  const id = `quota-${Date.now().toString(36)}`
  await pair(page)
  const created = await page.request.post('/api/coding-agents', {
    headers: { 'x-score-client': 'web' },
    data: {
      id,
      name: id,
      runtime: 'codex',
      style: { color: '#19C39A', shape: 'hexagon' },
      acknowledgeReads: true,
    },
  })
  expect(created.ok()).toBe(true)
  expect(((await created.json()) as { quotaFloorPercent: number }).quotaFloorPercent).toBe(10)
  // One turn, so the fake CLI's session log gives the page a reading to draw (88% and 59% left).
  const room = await openRoom(page, 'qg')
  await say(room, `@${id} please add a greeting`)
  await expect(
    from(room, id).filter({ hasText: 'Updated notes.txt and added new.txt.' }),
  ).toBeVisible({ timeout: 30_000 })

  await page.goto(`/b/agents/${encodeURIComponent(id)}`)
  const card = page.locator('.bold-coding')
  const meters = card.getByRole('group', { name: 'Codex limits' })
  await expect(meters.getByRole('meter', { name: '5 hours left' })).toHaveAttribute(
    'aria-valuenow',
    '88',
  )
  await expect(meters.locator('.quota-floor')).toHaveCount(2)
  await expect(meters.locator('.quota-floor').first()).toHaveAttribute('style', /left: 10%/)
  await card.getByRole('button', { name: 'Change access' }).click()
  const field = card.getByLabel(/Stop using this agent in runs when a limit is below/)
  await expect(field).toHaveValue('10')
  await field.fill('25')
  // The page has other Save buttons (Personality); this one belongs to the access form.
  await field.locator('xpath=ancestor::form[1]').getByRole('button', { name: 'Save' }).click()
  await expect(meters.locator('.quota-floor').first()).toHaveAttribute('style', /left: 25%/)
  await page.reload()
  await card.getByRole('button', { name: 'Change access' }).click()
  await expect(card.getByLabel(/Stop using this agent in runs when a limit is below/)).toHaveValue(
    '25',
  )
  await page.evaluate(() => document.fonts.ready)
  await shot(page, 'agent', '.bold-coding')

  // Clean up so other specs see the usual team.
  await page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('button', { name: `Remove ${id}` })
    .click()
  await page
    .getByRole('group', { name: `Remove ${id}` })
    .getByRole('button', { name: 'Remove', exact: true })
    .click()
  await expect(page).toHaveURL(/\/b\/agents$/)
}
