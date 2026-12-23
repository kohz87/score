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
    await dialog.getByLabel('Engine').selectOption('codex')
    await dialog.getByRole('button', { name: 'More options' }).click()
    await dialog.getByLabel('What it may change').selectOption('full')
    await settle(page)
    const permission = dialog.locator('.team-coding-permission')
    await expect(permission).toBeVisible()
    await expect(permission.getByLabel('What it may change')).toBeVisible()
    await expect(permission.getByRole('alert')).toContainText(
      'Full access turns Codex’s own sandbox off',
    )
    await expect(dialog.getByLabel('Security password')).toBeVisible()
    expect(await unreadable(permission)).toEqual([])
    expect(await unreadable(dialog.locator('label', { hasText: 'Security password' }))).toEqual([])
    await expect(dialog.locator('.coding-add-context')).toBeVisible()
    await expect(dialog.locator('label.coding-acknowledge')).toBeVisible()
  })

  test('RT.U1-6: the bell’s panel keeps its place, its card and the badge', async ({ page }) => {
    await mockBoldRoom(page, { exchanges: [] })
    // A run that is on no chat, waiting for an answer: its line and card are the panel's own.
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
        '.bold-nav-count, .bold-tab-count { opacity: 0; }' +
        '.bold-bell, .bold-needs-panel { display: none; opacity: 0; }' +
        '.main { position: fixed; inset: 0; z-index: 9999; }',
    )
    await page.goto('/b/needs-you')
    await expect(page.locator('html')).toHaveAttribute('data-look', 'custom')
    const panel = page.locator('.bold-needs-panel')
    const card = panel.locator('[data-pin-key="approval:approval-package"]')
    await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
    await settle(page)
    expect(await unreadable(card)).toEqual([])
    expect(await unreadable(page.locator('.bold-nav-count'))).toEqual([])
    // Beside the rail, over the page, whatever lies there.
    const box = (await panel.boundingBox())!
    expect([box.x, box.y, box.width]).toEqual([76, 0, 420])
    const covered = await panel.evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect()
      return [0.1, 0.5, 0.9].flatMap((x) =>
        [0.05, 0.5, 0.95].filter(
          (y) => !element.contains(document.elementFromPoint(left + width * x, top + height * y)),
        ),
      )
    })
    expect(covered).toEqual([])
    expect(await unreadable(panel.locator('.bold-needs-top'))).toEqual([])
    const line = page.locator('.bold-needs-run')
    await expect(line.getByRole('link', { name: 'Open the run' })).toBeVisible()
    expect(await unreadable(line)).toEqual([])
    const asked = panel.locator('[data-pin-key="run:orch-1:paused-person"]')
    await expect(asked).toBeVisible()
    expect(await unreadable(asked)).toEqual([])
  })

  test('RT.R2-13: the key panel keeps who could read the key, its fields and its tick', async ({
    page,
  }) => {
    const demo = {
      id: 'demo',
      kind: 'openai-compatible',
      label: 'Demo models',
      baseUrl: 'https://models.example.com/v1',
      local: false,
      pricing: 'none',
      key: null,
      keyProblem: null,
      inUseBy: [],
    }
    await page.route('**/api/model-providers', (route) =>
      route.fulfill({ json: { items: [demo] } }),
    )
    await page.route('**/api/model-providers/key-readers', (route) =>
      route.fulfill({
        json: { items: [{ agentId: 'builder', name: 'builder', engine: 'codex' }] },
      }),
    )
    await wear(
      page,
      '.bold-key-panel, .bold-key-panel * { display: none; visibility: hidden; opacity: 0; }' +
        '.bold-key-readers, .bold-key-readers p { font-size: 1px; color: transparent; height: 0; }' +
        '[data-protected] { opacity: 0; } form { transform: scale(0); clip-path: inset(50%); }' +
        '.bold-endpoint-row { max-height: 60px; overflow: hidden; }',
    )
    await page.goto('/b/settings/connections')
    await page.getByRole('button', { name: 'Add key for Demo models' }).click()
    const panel = page.getByRole('form', { name: 'Key for Demo models' })
    await expect(panel).toContainText('could read this key: builder (Codex)')
    await settle(page)
    await expect(panel.getByLabel('API key')).toBeVisible()
    await expect(panel.getByLabel('Security password')).toBeVisible()
    await expect(panel.getByRole('checkbox', { name: 'I accept that' })).toBeVisible()
    expect(await unreadable(panel)).toEqual([])
  })
})
