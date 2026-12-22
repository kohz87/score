import { expect, test } from '@playwright/test'
import { runSummary } from '../apps/web/src/bold/BoldShell-run-fixtures.ts'
import { mockBoldRoom } from './bold-room-fixtures.ts'
import { orchestrationEvents, orchestrationSnapshot } from './orchestration-fixtures.ts'
import { holdLockPerTest } from './locks.ts'
import { settle, unreadable, wear } from './themes-protection-helpers.ts'

const asks = { needsYou: [{ kind: 'paused', reason: 'person' }], status: 'paused' }
const looseRun = { ...runSummary, ...asks }
const looseDetail = {
  ...orchestrationSnapshot,
  orchestration: { ...orchestrationSnapshot.orchestration, id: runSummary.id, ...asks },
}

test.describe('every decision surface is protected, not only the approval card', () => {
  holdLockPerTest('roster')

  test('#2: the add-coding-agent form keeps its permission controls, warning and password field', async ({
    page,
  }) => {
    await wear(
      page,
      '.team-coding-permission, .coding-reach, .coding-acknowledge { display: none; }' +
        '[role=dialog] fieldset, [role=dialog] legend, [role=dialog] [role=alert], [role=dialog] [role=note] { display: none; }' +
        '[role=dialog] input[type=password], [role=dialog] input[type=radio] { opacity: 0; }' +
        '[role=dialog] label { visibility: hidden; color: transparent; }',
    )
    await page.goto('/b/agents?add=agent')
    const dialog = page.getByRole('dialog', { name: 'Add an agent' })
    await dialog.getByRole('radio', { name: /A coding tool/ }).check()
    await dialog.getByRole('radio', { name: 'Codex' }).check()
    await dialog.getByRole('radio', { name: /Full access/ }).check()
    await settle(page)
    const permission = dialog.getByRole('group', { name: 'Permission' })
    await expect(permission).toBeVisible()
    await expect(permission.getByRole('radio', { name: /Workspace write/ })).toBeVisible()
    await expect(permission.getByRole('alert')).toContainText(
      'Full access turns the CLI’s own sandbox off',
    )
    await expect(dialog.getByLabel('Security password')).toBeVisible()
    expect(await unreadable(permission)).toEqual([])
    expect(await unreadable(dialog.locator('label', { hasText: 'Security password' }))).toEqual([])
    await expect(dialog.getByRole('note').first()).toBeVisible()
    await expect(dialog.locator('label.coding-acknowledge')).toBeVisible()
  })

  test('RT.U1-6: the Needs you page keeps its card and the badge', async ({ page }) => {
    await mockBoldRoom(page, { exchanges: [] })
    // A run that is on no chat, waiting for an answer: its line and card are the page's own.
    await page.route('**/api/orchestrations', (route) =>
      route.fulfill({ json: { asOfSeq: 12, items: [looseRun], nextCursor: null } }),
    )
    await page.route('**/api/orchestrations/orch-1', (route) =>
      route.fulfill({ json: looseDetail }),
    )
    await page.route('**/api/orchestrations/orch-1/events', (route) =>
      route.fulfill({ json: orchestrationEvents }),
    )
    await wear(
      page,
      '.bold-needs-run, .bold-needs-run * { display: none; visibility: hidden; }' +
        '[data-pin-key], [data-pin-key] * { visibility: hidden; color: transparent; }' +
        '.bold-needs-cards, .bold-needs-slot { display: none; }' +
        '.bold-nav-count, .bold-tab-count { opacity: 0; }',
    )
    await page.goto('/b/needs-you')
    await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
    const card = page.locator('[data-pin-key="approval:approval-package"]')
    await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
    await settle(page)
    expect(await unreadable(card)).toEqual([])
    expect(await unreadable(page.locator('.bold-nav-count'))).toEqual([])
    const line = page.locator('.bold-needs-run')
    await expect(line.getByRole('link', { name: 'Open the run' })).toBeVisible()
    expect(await unreadable(line)).toEqual([])
    const asked = page.locator('[data-pin-key="run:orch-1:paused-person"]')
    await expect(asked).toBeVisible()
    expect(await unreadable(asked)).toEqual([])
  })
})
