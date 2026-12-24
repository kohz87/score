import { expect, test, type Page } from '@playwright/test'
import { streamOf } from './bold-chat-helpers.ts'
import { pair } from './pair.ts'
import { panel } from './v2-panel-helpers.ts'

// RT.U1-13: a file named in a message or a step opens in the panel, beside the chat. The seeded job's last reply gets the
// words and the step; its files are the seeded ones.

test.use({ reducedMotion: 'reduce' })

const WHOLE = Array.from({ length: 60 }, (_, n) => `ok ${n + 1} the feed keeps it`).join('\n')

async function openJob(page: Page) {
  await pair(page)
  await expect
    .poll(async () => (await page.request.get('/api/team-room')).status(), { timeout: 30_000 })
    .toBe(200)
  const team = (await (await page.request.get('/api/team-room')).json()) as {
    room: { id: string }
    jobs: { id: string; title: string }[]
  }
  const job = team.jobs.find((item) => item.title === 'Activity feed')!
  let reads = 0
  await page.route(/\/api\/rooms\/[^/]+\/messages\/[^/]+\/steps\/7$/, (route) => {
    reads++
    return route.fulfill({ json: { text: WHOLE } })
  })
  await page.route(
    (url) => url.pathname === `/api/rooms/${team.room.id}/messages`,
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const response = await route.fetch()
      const body = (await response.json()) as {
        items: { author: { kind: string; agentId?: string }; jobId: string; parts: unknown[] }[]
      }
      const last = body.items.findLast(
        (item) => item.author.agentId === 'builder' && item.jobId === job.id,
      )
      last?.parts.push(
        {
          kind: 'text',
          text: 'See `api/events.py`, `notes/gone.md` and [the notes](workspace://notes/not-there.md).',
        },
        {
          ...{ kind: 'tool', tool: 'bash', args: 'pnpm test', status: 'ok' },
          ...{ result: WHOLE.slice(0, 500), more: 7 },
        },
      )
      await route.fulfill({ response, json: body })
    },
  )
  await page.goto(`/b?job=${encodeURIComponent(job.id)}`)
  await expect(streamOf(page).getByRole('link', { name: 'the notes' })).toBeVisible({
    timeout: 30_000,
  })
  return { job: job.id, reads: () => reads }
}

for (const size of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test.describe(`${size.width}px`, () => {
    test.use({ viewport: size })

    test('a file’s name opens in the panel, the chat stays, and a missing file says so', async ({
      page,
    }) => {
      const { job } = await openJob(page)
      const file = page.getByTestId('panel-file')
      const stays = () => {
        const url = new URL(page.url())
        expect([url.pathname, url.searchParams.get('job')]).toEqual(['/b', job])
      }
      // A name in the text is a link only when the file is there (RT.U1-22).
      await expect(streamOf(page).getByText('notes/gone.md')).toBeVisible()
      await expect(streamOf(page).getByRole('link', { name: 'notes/gone.md' })).toHaveCount(0)
      const name = streamOf(page).getByRole('link', { name: 'api/events.py' }).last()
      await name.click()
      await expect(file.getByRole('region', { name: 'Code in api/events.py' })).toBeVisible()
      stays()
      const composer = page.getByRole('combobox', { name: /^Message/ })
      if (size.width === 1440) await expect(composer).toBeInViewport()
      await page.keyboard.press('Escape')
      await expect(file).toHaveCount(0)
      if (size.width === 390) {
        // The sheet may still show the results.
        if (await panel(page).isVisible()) await page.keyboard.press('Escape')
        await expect(panel(page)).toBeHidden()
      }

      await streamOf(page).getByRole('link', { name: 'the notes' }).click()
      await expect(file.getByText('This file isn’t there.')).toBeVisible()
      stays()
    })

    test('a step’s whole result is read when the step is opened, once', async ({ page }) => {
      const { reads } = await openJob(page)
      // The step of that very reply: other specs write into this chat of the one server meanwhile.
      const reply = streamOf(page)
        .getByRole('article')
        .filter({ has: page.getByRole('link', { name: 'the notes' }) })
      const step = reply.locator('details.chat-step').last()
      await expect(step).toBeHidden()
      await reply.locator('.chat-step-head').last().click()
      await expect(step).toBeVisible()
      expect(reads()).toBe(0)
      await step.locator('summary').click()
      await step.getByRole('button', { name: 'Show all (60 lines)' }).click()
      await expect(step.getByLabel('Result')).toContainText('ok 60 the feed keeps it')
      await step.locator('summary').click()
      await step.locator('summary').click()
      expect(reads()).toBe(1)
    })
  })
