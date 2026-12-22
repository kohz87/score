import { copyFileSync, mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { api, from, openRoom, removeCodingAgent, say } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'

// Coding agents (PLAN 7.2) against the fake adapter and a fake CLI script that prints hand-made fixtures: no model is
// called and no real CLI is started. Only Codex can be added (RT.E1; turned-off agents: engines-off.spec.ts). Each test
// puts a coding agent on the shared team for a moment, so it holds the roster lock (bold-team.spec.ts counts the team,
// locks.ts).

// Where the quota-meter screenshots go, when asked for (SCORE_QUOTA_SHOTS=<folder>).
async function shot(target: Locator, name: string): Promise<void> {
  const folder = process.env['SCORE_QUOTA_SHOTS']
  if (folder) await target.screenshot({ path: join(folder, name) })
}

/** Codex reads its model list from a file in its home: the run's own throwaway one, never ~/.codex. */
function seedCodexModels(): void {
  const home = join(process.env['SCORE_E2E_HOME']!, 'codex-home')
  mkdirSync(home, { recursive: true })
  copyFileSync(
    'apps/server/test/fixtures/coding/codex-models-cache.json',
    join(home, 'models_cache.json'),
  )
}

async function openAdd(page: Page): Promise<Locator> {
  await page.goto('/b/agents?add=agent')
  const dialog = page.getByRole('dialog', { name: 'Add an agent' })
  await dialog.getByRole('radio', { name: /A coding tool/ }).click()
  return dialog
}

test('add a coding agent, give it work in a room, stop one turn, see it in Usage and on its screen', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000)
  const id = `coder-${Date.now().toString(36)}`
  await pair(page)
  await withLock('roster', async () => {
    try {
      seedCodexModels()
      // Team › Add an agent › A coding tool. Only Codex is offered.
      const dialog = await openAdd(page)
      await expect(dialog.getByRole('radiogroup', { name: 'Which tool' })).toHaveText('Codex')
      await expect(dialog.getByRole('radio', { name: 'Codex' })).toBeChecked()
      await expect(dialog).toContainText('Uses your ChatGPT plan quota')
      await expect(dialog).toContainText('Codex can read every file your user can')
      // Model picker (PLAN 8.5): Codex's list is its own cache file, with CLI default first and Other… last.
      const model = dialog.getByRole('combobox', { name: 'Model' })
      await expect(model).toContainText('GPT-6.1 Sol')
      await expect(model.locator('option').first()).toHaveText('CLI default')
      await expect(model.locator('option').last()).toHaveText('Other…')
      await expect(model).toHaveValue('')
      await model.selectOption('__other__')
      await dialog.getByLabel('Model name').fill('some-other-model')
      await model.selectOption('gpt-6.1-sol')
      await expect(dialog.getByLabel('Model name')).toHaveCount(0)
      await dialog.getByLabel('Name').fill(id)
      await dialog.getByRole('radio', { name: /Full access/ }).check()
      await expect(dialog.getByText(/turns the CLI’s own sandbox off/)).toBeVisible()
      await dialog.getByRole('radio', { name: /Workspace write/ }).check()
      const add = dialog.getByRole('button', { name: 'Add coding agent' })
      await expect(add).toBeDisabled()
      await dialog.getByRole('checkbox', { name: /can read any file/ }).check()
      await dialog.screenshot({ path: testInfo.outputPath('coding-add.png') })
      await add.click()
      await expect(dialog.getByRole('heading', { name: `${id} joined the team` })).toBeVisible()
      await dialog.getByRole('link', { name: /^Open / }).click()
      const card = page.locator('.bold-coding')
      await expect(card).toContainText('Codex 0.160.1 · Ready')
      await expect(page.getByRole('tab', { name: 'Skills' })).toHaveCount(0)
      await page.screenshot({ path: testInfo.outputPath('coding-overview.png') })

      // The chosen model is the agent's setting; an unknown one comes back as Other… with its name.
      await card.getByRole('button', { name: 'Change model' }).click()
      const settingsModel = card.getByRole('combobox', { name: 'Model' })
      await expect(settingsModel).toHaveValue('gpt-6.1-sol')
      await settingsModel.selectOption('__other__')
      await card.getByLabel('Model name').fill('retired-model-1')
      const saved = page.waitForResponse(
        (response) =>
          response.url().endsWith(`/api/coding-agents/${id}`) &&
          response.request().method() !== 'GET',
      )
      await card.getByRole('button', { name: 'Save' }).click()
      // A reload before the answer would cut the save off.
      expect((await saved).ok()).toBe(true)
      await expect(async () => {
        await page.reload()
        await expect(page.getByRole('region', { name: 'Runs on' })).toContainText('retired-model-1')
      }).toPass({ timeout: 15_000 })

      // The team room, an @mention, a streamed reply with tool cards.
      const room = await openRoom(page, 'coding')
      await say(room, `@${id} please add a greeting`)
      const reply = from(room, id).filter({ hasText: 'Updated notes.txt and added new.txt.' })
      await expect(reply).toBeVisible({ timeout: 30_000 })
      await expect(reply).toContainText('bash -lc ls')
      await page.screenshot({ path: testInfo.outputPath('coding-room.png') })

      // Stop a long turn.
      await say(room, `@${id} [fixture:slow] take your time`)
      // Codex's messages reach the reply when its turn ends, so the running reply is found by its Stop button.
      const stop = from(room, id).getByRole('button', { name: /^Stop reply from/ })
      await expect(stop).toBeVisible({ timeout: 30_000 })
      await stop.click()
      await expect(from(room, id).filter({ hasText: 'This run was stopped.' })).toBeVisible({
        timeout: 30_000,
      })

      // Usage (the old Reports) lists the agent.
      await page.goto('/b/reports')
      await expect(page.getByRole('row', { name: new RegExp(`^${id} `) }).first()).toBeVisible({
        timeout: 15_000,
      })

      // Its screen (the old Watch): frames came from the parsed events.
      await page.goto(`/b/screen/${encodeURIComponent(id)}`)
      await expect(page.getByText(/Ran .*ls/).first()).toBeVisible({ timeout: 15_000 })

      // Quota meters (PLAN 8.1): the run's own log, as "% left" with when Score saw it.
      await page.goto(`/b/agents/${encodeURIComponent(id)}`)
      const meters = page.locator('.bold-coding').getByRole('group', { name: 'Codex limits' })
      await expect(meters.getByRole('meter', { name: '5 hours left' })).toHaveAttribute(
        'aria-valuenow',
        '88',
      )
      await expect(meters).toContainText('As of')
    } finally {
      // Clean up so other specs see the usual team.
      await removeCodingAgent(page, id)
    }
  })
})

test('Codex: the meters come from the log of the run Score started, and say nothing before the first reply', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const id = `cx-${Date.now().toString(36)}`
  await pair(page)
  await withLock('roster', async () => {
    try {
      const created = await api(page, 'coding-agents', {
        id,
        name: id,
        runtime: 'codex',
        style: { color: '#19C39A', shape: 'hexagon' },
        permission: 'read-only',
        acknowledgeReads: true,
      })
      expect(created).toMatchObject({ id })
      await page.goto(`/b/agents/${encodeURIComponent(id)}`)
      const card = page.locator('.bold-coding')
      await expect(card).toContainText('Codex reports its limits after its first reply')
      const room = await openRoom(page, 'codex')
      await say(room, `@${id} look around`)
      await expect(
        from(room, id).filter({ hasText: 'Updated notes.txt and added new.txt.' }),
      ).toBeVisible({ timeout: 30_000 })
      await page.goto(`/b/agents/${encodeURIComponent(id)}`)
      const meters = card.getByRole('group', { name: 'Codex limits' })
      await expect(meters.getByRole('meter', { name: '5 hours left' })).toHaveAttribute(
        'aria-valuenow',
        '88',
      )
      await expect(meters.getByRole('meter', { name: 'week left' })).toHaveAttribute(
        'aria-valuenow',
        '59',
      )
      await shot(meters, 'meters-codex.png')
    } finally {
      await removeCodingAgent(page, id)
    }
  })
})

test('Release: a coding agent held for programs Score can’t attribute is released on its page, with an audit row and nothing signalled', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const id = `held-${Date.now().toString(36)}`
  await pair(page)
  await withLock('roster', async () => {
    try {
      const dialog = await openAdd(page)
      await dialog.getByLabel('Name').fill(id)
      await dialog.getByRole('checkbox', { name: /can read any file/ }).check()
      await dialog.getByRole('button', { name: 'Add coding agent' }).click()
      await expect(dialog.getByRole('heading', { name: `${id} joined the team` })).toBeVisible()
      await dialog.getByRole('link', { name: /^Open / }).click()
      const card = page.locator('.bold-coding')
      await expect(card).toContainText('Ready')
      await expect(card.getByRole('button', { name: 'Release agent' })).toHaveCount(0)

      // What a restart leaves behind when leftover programs can't be tied to the run: a held record, marked unclear.
      // The pid is far beyond any real one and is never signalled (Release only deletes the record).
      const home = process.env['SCORE_E2E_HOME']
      if (!home) throw new Error('SCORE_E2E_HOME is not set')
      const db = new DatabaseSync(join(home, 'home', 'score.db'))
      try {
        db.exec('PRAGMA busy_timeout = 5000')
        const now = new Date().toISOString()
        db.prepare(
          `INSERT INTO runs (id, profile, origin, score_turn_id, status, started_at, updated_at, runtime)
           VALUES (?, ?, 'score', ?, 'interrupted', ?, ?, 'codex')`,
        ).run(`cr_${id}`, id, `turn-${id}`, now, now)
        db.prepare(
          `INSERT INTO coding_processes (run_id, pid, pgid, start_time, boot_id, created_at, unresolved, unobservable)
           VALUES (?, 2147483000, 2147483000, '5', 'b', ?, 1, 1)`,
        ).run(`cr_${id}`, now)
        await page.reload()
        const release = card.getByRole('button', { name: 'Release agent' })
        await expect(release).toBeVisible({ timeout: 15_000 })
        await expect(card).toContainText('Score can’t tell whether these programs are its own')
        await expect(card).toContainText('ps -o pid,pgid,args -g 2147483000')
        await release.click()
        await expect(release).toHaveCount(0, { timeout: 15_000 })
        const rows = db.prepare('SELECT agent_id, run_id, pgid FROM coding_releases').all()
        expect(rows).toContainEqual({ agent_id: id, run_id: `cr_${id}`, pgid: 2147483000 })
        expect(db.prepare('SELECT 1 FROM coding_processes WHERE run_id = ?').get(`cr_${id}`)).toBe(
          undefined,
        )
      } finally {
        db.close()
      }
    } finally {
      await removeCodingAgent(page, id)
    }
  })
})
