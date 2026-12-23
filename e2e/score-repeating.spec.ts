import { expect, test, type Page } from '@playwright/test'
import { makeWorker } from './score-worker.ts'

// Repeating jobs that Score keeps and runs with its own agents, in fake mode (RT.R5-7).
test.use({ reducedMotion: 'reduce', actionTimeout: 10_000 })

const web = { 'x-score-client': 'web' }
async function post(page: Page, url: string, data: object) {
  const response = await page.request.post(url, { headers: web, data })
  expect(response.ok(), `${url}: ${await response.text()}`).toBe(true)
}

interface Job {
  id: string
  agentId: string
  enabled: boolean
  lastFire: { outcome: string; jobId: string | null } | null
}
const jobOf = async (page: Page, title: string) =>
  (
    (await (await page.request.get('/api/routines')).json()) as {
      items: (Job & { title: string })[]
    }
  ).items.find((job) => job.title === title)

for (const width of [1280, 390])
  test(`a job runs now, works in its chat, is turned off and moved, at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 844 })
    const [one, two] = [await makeWorker(page), await makeWorker(page)]
    const title = `Summary ${one.slice(-6)}`
    await page.goto(`/b/workflows/scheduled?new=1&agent=${one}`)
    const form = page.locator('.bold-rj-panel-body')
    await form.getByLabel('What it does').fill('Sum up yesterday')
    await form.getByLabel('Title').fill(title)
    await form.getByRole('radio', { name: 'Weekdays' }).click()
    await expect(form.getByText('The agent remembers earlier runs in this chat.')).toBeVisible()
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('button', { name: `Run ${title} now` })).toBeVisible()
    const made = (await jobOf(page, title))!
    expect(made).toMatchObject({ agentId: one, enabled: true, lastFire: null })
    expect(made.id).toMatch(/^rj_/)

    await page.goto('/b/workflows/scheduled')
    await page.getByRole('button', { name: `Run ${title} now` }).click()
    await expect
      .poll(async () => (await jobOf(page, title))?.lastFire?.outcome, { timeout: 30_000 })
      .toBe('started')
    await page.goto(`/b?with=${one}`)
    await expect(page.getByText('Sum up yesterday').first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('This is a made-up reply.').first()).toBeVisible({
      timeout: 30_000,
    })

    await page.goto('/b/workflows/scheduled')
    await expect(page.getByRole('listitem', { name: title })).toContainText('Ran today')
    await page.getByRole('switch', { name: `Turn ${title} on or off` }).click()
    await expect.poll(async () => (await jobOf(page, title))?.enabled).toBe(false)
    await post(page, `/api/routines/${made.id}/move`, { agentId: two })
    await expect.poll(async () => (await jobOf(page, title))?.agentId).toBe(two)
    // Moved whole: the same job, with what it has done.
    expect((await jobOf(page, title))!.id).toBe(made.id)
  })
