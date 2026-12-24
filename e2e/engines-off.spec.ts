import { mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { removeCodingAgent } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'

// RT.E1: an agent of an engine this version of Score doesn't start, as an older database may hold it. It can't be added any
// more, so it is written straight into the run's own throwaway database. Its page keeps it, says why it is off and offers
// only Remove.
test('an OpenCode agent from before shows as turned off', async ({ page }) => {
  test.setTimeout(90_000)
  const id = `off-${Date.now().toString(36)}`
  const home = process.env['SCORE_E2E_HOME']
  if (!home) throw new Error('SCORE_E2E_HOME is not set')
  const workspace = join(home, 'home', 'off-workspace')
  mkdirSync(workspace, { recursive: true })
  await pair(page)
  await withLock('roster', async () => {
    const db = new DatabaseSync(join(home, 'home', 'score.db'))
    try {
      db.exec('PRAGMA busy_timeout = 5000')
      db.prepare(
        `INSERT INTO coding_agents (id, name, role, runtime, workspace, permission, color, shape, created_at)
         VALUES (?, ?, '', 'opencode', ?, 'read-only', '#19C39A', 'hexagon', ?)`,
      ).run(id, id, workspace, new Date().toISOString())
    } finally {
      db.close()
    }
    try {
      // The team list is what publishes an agent Score didn't add through its own form.
      await expect(async () => {
        const list = (await (await page.request.get('/api/agents')).json()) as {
          items: { id: string }[]
        }
        expect(list.items.map((agent) => agent.id)).toContain(id)
      }).toPass({ timeout: 30_000 })
      await page.goto(`/b/agents/${encodeURIComponent(id)}`)
      const card = page.locator('.bold-coding')
      await expect(card).toContainText('OpenCode · Turned off')
      await expect(card.getByRole('region', { name: 'Needs attention' })).toContainText(
        'OpenCode is turned off in this version of Score.',
      )
      await expect(card.getByRole('button', { name: 'Change model' })).toHaveCount(0)
      await expect(card.getByRole('button', { name: 'Change access' })).toHaveCount(0)
      await expect(card.getByRole('heading', { name: 'Limits left' })).toHaveCount(0)
      await expect(page.getByRole('menuitem', { name: 'Open live session' })).toHaveCount(0)
      const menu = page.getByRole('navigation', { name: 'Sections' })
      await expect(menu.getByRole('link', { name: 'Safety' })).toHaveCount(0)
      await expect(menu.getByRole('link', { name: 'Work' })).toBeVisible()
      await expect(menu.getByRole('button', { name: `Remove ${id}` })).toBeVisible()

      // Add agent offers no turned-off tool.
      await page.goto('/b/agents?add=agent')
      const dialog = page.getByRole('dialog', { name: 'Add an agent' })
      await expect(dialog.getByLabel('Engine').getByRole('option')).toHaveText([
        ...['Score runtime', 'Codex', 'Claude Code', 'Antigravity', 'Hermes'],
      ])
    } finally {
      await removeCodingAgent(page, id)
    }
  })
})
