import { expect, test } from '@playwright/test'
import { openBoldRoom, showAllJobsOnPhone } from './bold-room-fixtures.ts'
import { roomJobs, sizes, workflowRun } from './bold-needs-you-helpers.ts'
import { pressReady } from './press-ready.ts'

test.use({ reducedMotion: 'reduce' })

for (const viewport of sizes) {
  const label = `${viewport.width}×${viewport.height}`

  test.describe(label, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport)
    })

    test(`retry, try again and remap are answered in place at ${label}`, async ({ page }) => {
      const state = await openBoldRoom(page, {
        jobs: roomJobs({ kind: 'workflow', ref: 'wfrun-needs' }),
        approvals: [],
        exchanges: [],
        handle: workflowRun([
          { kind: 'retry', nodeId: 'review', attemptsLeft: 1 },
          { kind: 'refusal_limit', nodeId: 'review', attemptId: 'h-review', refusals: 3 },
          {
            kind: 'remap',
            agentId: 'reviewer',
            frozenIncarnation: 'inc-reviewer-old',
            currentIncarnation: 'inc-reviewer-new',
            nodeIds: ['review'],
            plan: [
              {
                nodeId: 'review',
                retiresAttemptId: null,
                payloadHash: 'review-payload',
                payload: 'Review the draft.',
              },
            ],
          },
        ]),
      })
      await showAllJobsOnPhone(page)
      // RT.U1-20: a run's decisions take turns in one place. A card that has just come can't be pressed for a moment.
      await expect(page.locator('[data-pin-key^="workflow:"]')).toHaveCount(1)

      const retry = page
        .getByRole('article', { name: /A step needs another try/ })
        .filter({ hasText: 'You stopped waiting for Review the draft' })
      await retry.getByLabel(/earlier try may still be running/).check()
      await retry.getByRole('button', { name: 'Retry Review the draft' }).click()
      await expect(retry).toHaveCount(0)
      await pressReady(page)

      const refusal = page
        .getByRole('article', { name: /A step needs another try/ })
        .filter({ hasText: 'Hermes has refused this step 3 times' })
      await refusal.getByRole('button', { name: 'Try again' }).click()
      await expect(refusal).toHaveCount(0)
      await pressReady(page)

      const remap = page.getByRole('article', { name: /An agent was replaced/ })
      await remap.getByRole('button', { name: 'Use the new reviewer for this run' }).click()
      await expect(remap).toHaveCount(0)

      const paths = state.requests
        .filter((request) => request.method === 'POST')
        .map((request) => request.path)
      expect(paths).toEqual(
        expect.arrayContaining([
          '/api/workflow-runs/wfrun-needs/nodes/review/retry',
          '/api/workflow-runs/wfrun-needs/nodes/review/try-again',
          '/api/workflow-runs/wfrun-needs/remap',
        ]),
      )
    })

    test(`a run that can’t be read says so and is tried again in place at ${label}`, async ({
      page,
    }) => {
      const state = await openBoldRoom(page, {
        jobs: roomJobs({ kind: 'workflow', ref: 'wfrun-needs' }),
        approvals: [],
        exchanges: [],
        handle: workflowRun([{ kind: 'paused', reason: 'unreadable' }]),
      })
      await showAllJobsOnPhone(page)
      const card = page.getByRole('article', { name: /A run can’t be read/ })
      await expect(card).toHaveCount(1)
      await expect(card.getByRole('heading', { name: /Score can’t read this run/ })).toBeVisible()
      await expect(card.getByRole('button', { name: 'Stop' })).toBeVisible()
      await pressReady(card)
      await card.getByRole('button', { name: 'Try again' }).click()
      await expect(card).toHaveCount(0)
      expect(state.requests.map((request) => request.path)).toContain(
        '/api/workflow-runs/wfrun-needs/resume',
      )
    })
  })
}
