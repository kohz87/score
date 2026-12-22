import { expect, test, type Page } from '@playwright/test'
import { makeTeam, roomJobs } from './one-job-helpers.ts'
import { pair } from './pair.ts'

// PLAN 11.10c: every kind of start on the fake adapter, at both review sizes. The seeded demo moves on over time, so
// each test only looks at the job, run, routine or trigger it created itself.
test.use({ reducedMotion: 'reduce' })

const web = { 'x-score-client': 'web' }
const sizes = [
  { name: '1440×900', viewport: { width: 1440, height: 900 } },
  { name: '390×844', viewport: { width: 390, height: 844 } },
] as const

function tag(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

// 3.28.0: each test starts in a team room of its own (the seeded one holds two jobs, so it refuses a third).
async function openStart(page: Page, from: 'link' | 'room', roomId: string) {
  if (from === 'link') await page.goto(`/b?room=${roomId}&start=job`)
  else {
    // 3.24.0: the header's "+ Job" and the phone job list are gone; the composer's + menu starts a run for this chat.
    await page.goto(`/b?room=${roomId}`)
    await page.getByRole('button', { name: 'Attach, voice and commands' }).click()
    await page.getByRole('button', { name: 'Start a run…' }).click()
  }
  const dialog = page.getByRole('dialog', { name: 'Start a job' })
  await expect(dialog).toBeVisible()
  return dialog
}

async function fillAndAcknowledge(page: Page, what: string) {
  const dialog = page.getByRole('dialog', { name: 'Start a job' })
  // A saved recipe takes no free-text "what" (its inputs say what to do).
  const field = dialog.getByLabel('What should the team do?')
  if (await field.isVisible().catch(() => false)) await field.fill(what)
  // Agents other specs added to the shared fake server are not team members for the lead's preflight: allow only the
  // seeded ones, as the person would.
  const picker = dialog.getByRole('group', { name: 'Agents allowed' })
  if (await picker.isVisible().catch(() => false))
    for (const box of await picker.getByRole('checkbox').all()) {
      const name = (await box.locator('xpath=ancestor::label').innerText()).trim()
      if (!['builder', 'reviewer', 'designer'].includes(name)) await box.uncheck()
    }
  await dialog.getByRole('checkbox', { name: /Score controls the work it starts/ }).check()
  const start = dialog.getByRole('button', { name: 'Start the job' })
  await expect(start).toBeEnabled({ timeout: 30_000 })
  return { dialog, start }
}

async function createWorkflow(page: Page, name: string): Promise<string> {
  const response = await page.request.post('/api/workflows', {
    headers: web,
    data: {
      definition: {
        name,
        description: 'A recipe for the Start a job e2e.',
        inputs: [],
        nodes: [
          {
            id: 'work',
            kind: 'agent',
            label: 'Do the work',
            agentId: 'builder',
            instruction: 'Write a short release note.',
            retries: 0,
            onFailure: 'fail_run',
          },
          { id: 'done', kind: 'end', label: 'Done' },
        ],
        edges: [{ id: 'work_done', from: 'work', port: 'ok', to: 'done' }],
      },
    },
  })
  expect(response.status()).toBe(201)
  return ((await response.json()) as { workflowId: string }).workflowId
}

for (const size of sizes) {
  test.describe(`Start a job at ${size.name}`, () => {
    test.use({ viewport: size.viewport })

    test('lead decides starts a job in the team room with an orchestration', async ({ page }) => {
      await pair(page)
      const team = await makeTeam(page, 'Crew')
      const title = tag('Lead job')
      const dialog = await openStart(page, 'link', team.id)
      expect(await dialog.getAttribute('data-protected')).toBe('block')
      const { start } = await fillAndAcknowledge(page, title)
      await start.click()

      await expect(dialog.getByRole('heading', { name: 'Started' })).toBeVisible()
      await expect(dialog).toContainText(title)
      await expect(dialog).toContainText('The lead is planning it in an orchestration.')
      await expect
        .poll(async () => (await roomJobs(page, team.id)).some((job) => job.title === title))
        .toBe(true)
      const runs = await page.request.get('/api/orchestrations')
      expect(runs.ok()).toBe(true)
      const body = (await runs.json()) as { items: { id: string; title: string }[] }
      const run = body.items.find((item) => item.title === title)
      expect(run).toBeDefined()
      // The team-room job is linked to the orchestration it started (11.10c contract).
      const job = (await roomJobs(page, team.id)).find((item) => item.title === title)
      expect(job?.recipe).toEqual({ kind: 'orchestration', ref: run!.id })
      // Decision 197: no turn limit unless the person set one.
      expect(job).toMatchObject({
        jobTurnLimit: null,
        exchangeBudget: null,
        subagents: { maxTotal: null },
      })
      const summary = await page.request.get(`/api/orchestrations/${run!.id}`)
      expect(JSON.stringify(await summary.json())).toContain('"maxLeadTurns":null')
    })

    test('without "Keep going" a job still has no turn limit the person did not set', async ({
      page,
    }) => {
      await pair(page)
      const team = await makeTeam(page, 'Crew')
      const title = tag('No limit')
      const dialog = await openStart(page, 'link', team.id)
      await dialog.getByRole('checkbox', { name: 'Keep going until I stop it' }).uncheck()
      const turns = dialog.locator('#start-turns')
      await expect(turns).toHaveValue('')
      await expect(turns).toHaveAttribute('placeholder', 'No limit')
      const { start } = await fillAndAcknowledge(page, title)
      const sent = page.waitForRequest(
        (request) => request.method() === 'POST' && request.url().endsWith('/api/orchestrations'),
      )
      await start.click()
      const body = (await sent).postDataJSON() as { topic: object }
      expect(body).toMatchObject({ maxLeadTurns: null })
      expect(body.topic).not.toHaveProperty('exchangeBudget')
      await expect(dialog.getByRole('heading', { name: 'Started' })).toBeVisible()
      const job = (await roomJobs(page, team.id)).find((item) => item.title === title)
      expect(job).toMatchObject({ exchangeBudget: null, subagents: { maxTotal: null } })
    })

    test('None starts a plain job in the team room from the composer + menu', async ({ page }) => {
      await pair(page)
      const team = await makeTeam(page, 'Crew')
      const title = tag('Plain job')
      const dialog = await openStart(page, 'room', team.id)
      await dialog.getByRole('radio', { name: 'None' }).click()
      // Decision 197: no turn limit, with a way to set one; a spend cap is suggested, not required.
      await expect(dialog.getByText('No turn limit', { exact: true })).toBeVisible()
      await expect(dialog.getByRole('checkbox', { name: 'Set a turn limit' })).not.toBeChecked()
      const { start } = await fillAndAcknowledge(page, title)
      await start.click()

      await expect(dialog.getByRole('heading', { name: 'Started' })).toBeVisible()
      await expect(dialog).toContainText('It is waiting in the team room for you.')
      await expect
        .poll(async () => (await roomJobs(page, team.id)).some((job) => job.title === title))
        .toBe(true)
    })

    test('a saved recipe starts a workflow run', async ({ page }) => {
      await pair(page)
      const team = await makeTeam(page, 'Crew')
      const name = tag('Workflow')
      const workflowId = await createWorkflow(page, name)
      const dialog = await openStart(page, 'link', team.id)
      await dialog.getByRole('radio', { name }).click()
      await expect(dialog).toContainText('version 1')
      const { start } = await fillAndAcknowledge(page, `${name} run`)
      await start.click()

      await expect(dialog.getByRole('heading', { name: 'Started' })).toBeVisible()
      await expect(dialog).toContainText('The workflow is running in its own room.')
      const runs = await page.request.get('/api/workflow-runs')
      expect(runs.ok()).toBe(true)
      const body = (await runs.json()) as { items: { workflowId: string; title: string }[] }
      expect(body.items.some((run) => run.workflowId === workflowId)).toBe(true)
    })

    test('a schedule creates a routine that appears as a scheduled job', async ({ page }) => {
      await pair(page)
      const team = await makeTeam(page, 'Crew')
      const title = tag('Scheduled job')
      const dialog = await openStart(page, 'link', team.id)
      await dialog.getByRole('radio', { name: 'On a schedule' }).click()
      // People pick the label; the routine gets the value Hermes' scheduler takes (asserted below).
      await expect(dialog.getByRole('combobox', { name: 'Schedule' })).toHaveValue(
        'Every weekday at 9:00',
      )
      const { start } = await fillAndAcknowledge(page, title)
      await start.click()

      await expect(dialog.getByRole('heading', { name: 'Scheduled' })).toBeVisible()
      await expect(dialog).toContainText('It repeats every weekday at 9:00.')
      const routines = await page.request.get('/api/agents/lead/routines')
      expect(routines.ok()).toBe(true)
      const body = (await routines.json()) as { items: { title: string; schedule: string }[] }
      expect(body.items.find((routine) => routine.title === title)?.schedule).toBe('0 9 * * 1-5')

      await dialog.getByRole('button', { name: 'Done' }).click()
      const reopened = await openStart(page, 'room', team.id)
      const scheduled = reopened.getByRole('region', { name: 'Scheduled' })
      await expect(scheduled).toContainText(title, { timeout: 30_000 })
      await expect(scheduled).toContainText('lead · Every weekday at 9:00')
    })

    test('a webhook creates a trigger and shows its address and secret once', async ({ page }) => {
      await pair(page)
      const team = await makeTeam(page, 'Crew')
      const title = tag('Webhook job')
      const triggerName = tag('New ticket')
      const dialog = await openStart(page, 'link', team.id)
      await dialog.getByRole('radio', { name: 'When another app calls' }).click()
      await dialog.getByLabel('Trigger name').fill(triggerName)
      await dialog.getByLabel('The app it comes from').fill('Tickets app')
      const { start } = await fillAndAcknowledge(page, title)
      await start.click()

      await expect(dialog.getByRole('heading', { name: 'Trigger created' })).toBeVisible()
      const secretCard = dialog.locator('.start-secret')
      await expect(secretCard).toHaveAttribute('data-protected', 'block')
      const codes = secretCard.locator('code')
      await expect(codes.nth(0)).toContainText('/hooks/trg_')
      const address = await codes.nth(0).textContent()
      const secret = await codes.nth(1).textContent()
      expect(address).toMatch(/^https?:\/\/.+\/hooks\/trg_[a-z0-9]+$/i)
      expect(secret).toMatch(/^whsec_/)

      const triggers = await page.request.get('/api/triggers')
      expect(triggers.ok()).toBe(true)
      const body = (await triggers.json()) as { items: { id: string; name: string; url: string }[] }
      const made = body.items.find((trigger) => trigger.name === triggerName)
      expect(made).toBeDefined()
      expect(made!.url).toBe(address)

      await dialog.getByRole('button', { name: 'Done' }).click()
      const reopened = await openStart(page, 'room', team.id)
      await expect(reopened.getByText(secret!, { exact: true })).toHaveCount(0)
    })
  })
}
