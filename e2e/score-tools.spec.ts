import { expect, test, type Page } from '@playwright/test'
import { messageWith, streamOf } from './bold-chat-helpers.ts'
import { openWorker, send } from './score-worker.ts'

// A Score agent that runs commands, in fake mode (RT.R3-15): its sandbox is in memory and its model is made up. `[fake:tool]`
// runs `ls`, `[fake:dangerous]` a command that waits for the person. A Score lead with two workers comes with RT.R3-11.

const cardOf = (page: Page) =>
  page
    .locator('[data-protected]')
    .filter({ hasText: 'rm -rf build' })
    .filter({
      has: page.getByRole('button', { name: 'Approve', exact: true }),
    })
const LEFT = 'The command ran: README.md'

for (const width of [1280, 390])
  test(`a command runs, and a dangerous one only after Approve, once, at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width, height: 844 })
    await openWorker(page)
    await send(page, 'Look around [fake:tool]')
    await expect(messageWith(page, LEFT)).toContainText('build', { timeout: 15_000 })

    await send(page, 'Tidy up [fake:dangerous]')
    const card = cardOf(page).first()
    await expect(card).toBeVisible({ timeout: 15_000 })
    // It waits on the server, so a reload shows it again.
    await page.reload()
    await expect(card).toBeVisible({ timeout: 30_000 })
    await expect(streamOf(page)).not.toContainText('Removed')
    await card.getByRole('button', { name: 'Don’t' }).click()
    await expect(streamOf(page)).toContainText("The person didn't allow this.", { timeout: 15_000 })
    await expect(cardOf(page)).toHaveCount(0)

    await send(page, 'Please tidy up now [fake:dangerous]')
    await cardOf(page).first().getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(streamOf(page)).toContainText('Removed 1 file(s) of build.', { timeout: 15_000 })
    // Said once by the agent; the step above it shows the same words as the command's result.
    await expect(streamOf(page).getByText('The command ran: Removed')).toHaveCount(1)
    await expect(cardOf(page)).toHaveCount(0)
  })

test('Stop while a command waits closes its card, and the command never runs', async ({ page }) => {
  test.setTimeout(120_000)
  await openWorker(page)
  await send(page, 'Tidy up [fake:dangerous]')
  await expect(cardOf(page).first()).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: /^Stop/ }).first().click()
  await expect(cardOf(page)).toHaveCount(0, { timeout: 15_000 })
  await send(page, 'What is left? [fake:tool]')
  await expect(messageWith(page, LEFT)).toContainText('build', { timeout: 15_000 })
})
