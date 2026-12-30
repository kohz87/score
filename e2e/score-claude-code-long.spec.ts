import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { LongWorkSettings } from '../packages/contract/src/index.ts'
import { api, openRoom, removeCodingAgent, say } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { SCORE_PASSWORD, setScorePassword } from './score-worker.ts'

// Decision 245: Long work on an agent's page. The stand-in has a version that long work wasn’t checked with, so what "on" looks like is
// told to the page here; adding a command and trying the folder's rules go to the server. No real program is started.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

/** The pictures for the design check, when asked for (SCORE_CC_SHOTS=<folder>). */
async function shot(page: Page, name: string) {
  const folder = process.env['SCORE_CC_SHOTS']
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: false })
}
async function withAgent(page: Page, tag: string, work: (id: string) => Promise<void>) {
  const id = `long-${tag}-${Date.now().toString(36)}`
  await pair(page, 'score-agent')
  await setScorePassword(page)
  await withLock('roster', async () => {
    await page.goto('/b/agents')
    await api(page, 'coding-agents', {
      ...{ id, name: id, runtime: 'claude-code', permission: 'workspace-write' },
      ...{ acknowledgeReads: true, style: { color: '#19C39A', shape: 'hexagon' } },
    })
    try {
      await work(id)
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await removeCodingAgent(page, id)
    }
  })
}
const passed = {
  ...{ state: 'passed' as const, triedAt: new Date().toISOString(), instructions: ['AGENTS.md'] },
  ...{ before: ['tools/guard.py'], after: ['tools/format.sh'], changed: [], notes: [] },
  ...{ watched: ['.claude/settings.json', 'tools/guard.py'], watchedMore: 0 },
  tried: [
    {
      ...{ command: 'git push --dry-run', outcome: 'refused' as const, by: 'tools/guard.py' },
      words: 'Pushing needs the owner.',
    },
  ],
}
/** The server's answer with some of it changed. */
const told = (page: Page, id: string, change: (now: LongWorkSettings) => LongWorkSettings) =>
  page.route(`**/api/coding-agents/${id}/long-work`, async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: change(await answer.json()) })
  })
/** Where everything on the page stands that isn't in the card, and the card itself, once the page has read what it shows. */
const places = async (page: Page) => {
  await expect(page.locator('.bold-coding').getByText(/^Loading/)).toHaveCount(0)
  return page.evaluate(() => {
    const at = (el: Element) => {
      const { left, top, width, height } = el.getBoundingClientRect()
      const root = document.querySelector('.bold-coding')!.getBoundingClientRect()
      return [left - root.left, top - root.top, width, height].map((n) => Math.round(n)).join(' ')
    }
    const card = document.querySelector('.bold-lw-card')!
    return [
      card,
      ...[...document.querySelectorAll('.bold-coding *')].filter((el) => !card.contains(el)),
    ]
      .filter((el) => el.closest('svg') === null || el.tagName === 'svg')
      .map(at)
  })
}

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of [1440, 1920, 390])
    test.describe(`${colorScheme} ${width}px`, () => {
      test.use({ colorScheme, viewport: { width, height: width === 390 ? 844 : 900 } })
      const name = (what: string) => `long-${what}-${width}-${colorScheme}`
      const phone = width === 390
      const card = (page: Page) => page.getByRole('region', { name: 'Long work' })
      const show = async (page: Page, id: string) => {
        await page.goto(`/b/agents/${id}#agent-safety`)
        await expect(card(page)).toContainText(phone ? /On|Off|Paused/ : 'not tried', {
          timeout: 20_000,
        })
        await card(page).scrollIntoViewIfNeeded()
      }
      const noSideScroll = (page: Page) =>
        expect
          .poll(() =>
            page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          )
          .toBe(true)

      if (width !== 1920)
        test('how many sub-agents at once: saved, and nothing moves when they are switched off', async ({
          page,
        }) => {
          test.setTimeout(120_000)
          await withAgent(page, `once${colorScheme}${width}`, async (id) => {
            await page.goto(`/b/agents/${id}#agent-section-tools`)
            const own = page.locator('#agent-own-subagents')
            const row = own.locator('.bold-lw-once')
            const split = own.getByRole('switch', { name: 'May split up its work' })
            await expect(split).toBeChecked({ timeout: 20_000 })
            const at = own.getByRole('spinbutton', { name: 'At once' })
            await own.scrollIntoViewIfNeeded()
            if (phone) {
              await expect(row).toHaveText('At once4')
              await expect(at).toHaveCount(0)
            } else {
              await expect(at).toHaveValue('4')
              await at.fill('6')
              const saved = page.waitForResponse(
                (one) => one.url().endsWith('/subagents') && one.request().method() === 'PUT',
              )
              await at.press('Enter')
              expect((await saved).ok()).toBe(true)
              await page.reload()
              await expect(at).toHaveValue('6')
              await own.scrollIntoViewIfNeeded()
            }
            await noSideScroll(page)
            await shot(page, name('at-once'))
            const before = await places(page)
            await split.click()
            await expect(row).toHaveAttribute('data-off')
            await expect(split).toBeEnabled()
            await shot(page, name('at-once-off'))
            expect(await places(page)).toEqual(before)
            if (phone) return
            await expect(at).toBeDisabled()
            await expect(at).toHaveValue('6')
            await page.getByRole('button', { name: 'Edit subagents' }).click()
            const form = page.locator('#agent-subagents')
            await expect(form.getByLabel('At once')).toHaveValue('6')
            await expect(form).not.toContainText('decides how many')
            await form.scrollIntoViewIfNeeded()
            await shot(page, name('at-once-runs-on'))
          })
        })

      test('the card, its windows, and nothing beside it moves', async ({ page }) => {
        test.setTimeout(120_000)
        await withAgent(page, `${colorScheme}${width}`, async (id) => {
          await show(page, id)
          await noSideScroll(page)
          await shot(page, name('off'))
          const before = await places(page)
          const own = page.locator('#agent-own-subagents')
          await expect(own.getByRole('switch', { name: 'May split up its work' })).toBeChecked()
          if (!phone) {
            await card(page).getByRole('switch', { name: 'No time limit' }).click()
            const dialog = page.getByRole('dialog')
            await expect(dialog).toContainText('long work wasn’t checked with')
            await shot(page, name('not-ready'))
            expect(await places(page)).toEqual(before)
            await page.keyboard.press('Escape')
            await expect(dialog).toHaveCount(0)
            await expect(card(page).getByRole('switch', { name: 'No time limit' })).toBeFocused()

            await card(page)
              .getByRole('button', { name: /^Folder rules/ })
              .click()
            await dialog.getByRole('button', { name: 'Try them' }).click()
            await expect(dialog).toContainText('There are no checks before a command')
            await shot(page, name('rules-none'))
            await page.keyboard.press('Escape')

            await card(page)
              .getByRole('button', { name: /^Allowed outside the box/ })
              .click()
            await dialog.getByRole('button', { name: 'Add a command' }).click()
            await dialog.getByLabel('Command').fill('git push')
            await dialog.getByLabel('Security password').fill(SCORE_PASSWORD)
            await dialog.getByRole('button', { name: 'Add', exact: true }).click()
            await expect(dialog.getByRole('alert')).toBeVisible()
            await dialog.getByLabel('Command').fill('npm test')
            await dialog.getByLabel('Security password').fill(SCORE_PASSWORD)
            await shot(page, name('add'))
            await dialog.getByRole('button', { name: 'Add', exact: true }).click()
            await expect(dialog).toContainText('Not used yet')
            await shot(page, name('commands'))
            await dialog.getByRole('button', { name: 'Remove npm test' }).click()
            await expect(dialog.getByRole('group', { name: 'The list' }).first()).toBeFocused()
            await dialog
              .getByRole('button', { name: 'Add one before the start' })
              .scrollIntoViewIfNeeded()
            await shot(page, name('commands-goals'))
            await page.keyboard.press('Escape')
            expect(await places(page)).toEqual(before)
          }

          await told(page, id, (now) => ({ ...now, on: true, rules: { ...now.rules, ...passed } }))
          await page.reload()
          await expect(card(page)).toContainText(phone ? 'allowed outside the box' : 'passed')
          await card(page).scrollIntoViewIfNeeded()
          await shot(page, name('on'))
          if (!phone) expect(await places(page)).toEqual(before)
          await card(page)
            .getByRole('button', { name: phone ? 'Commands' : /^Allowed outside the box/ })
            .click()
          await noSideScroll(page)
          await shot(page, name('on-commands'))
          await page.keyboard.press('Escape')
          if (!phone) {
            await card(page)
              .getByRole('button', { name: /^Folder rules/ })
              .click()
            await shot(page, name('rules-passed'))
            await page.keyboard.press('Escape')
          }
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          await told(page, id, (now) => ({
            ...{ ...now, on: true, paused: true },
            rules: { ...now.rules, ...passed, state: 'changed', changed: ['tools/guard.py'] },
          }))
          await page.reload()
          await expect(card(page)).toContainText('Paused')
          await card(page).scrollIntoViewIfNeeded()
          await shot(page, name('paused'))
          if (!phone) expect(await places(page)).toEqual(before)
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          if (phone) return
          await told(page, id, (now) => ({
            ...{ ...now, missing: [] },
            rules: { ...now.rules, ...passed },
          }))
          await page.reload()
          await card(page).getByRole('switch', { name: 'No time limit' }).click()
          await expect(page.getByRole('dialog')).toContainText('Keep it off a computer with live')
          await shot(page, name('switch-on'))
        })
      })

      if (width !== 1920)
        test('a command for “Done when” is added from the goal’s card', async ({ page }) => {
          test.setTimeout(120_000)
          await withAgent(page, `g${colorScheme}${width}`, async (id) => {
            await page.goto(`/b?with=${id}`)
            const box = page.getByRole('combobox', { name: /^Message/ })
            await box.fill('/goal Tidy the list')
            await box.press('Enter')
            const goal = page.getByRole('region', { name: 'Goal', exact: true })
            await goal.getByRole('button', { name: /^More/ }).click({ timeout: 20_000 })
            await goal.getByRole('button', { name: /^Done when/ }).click()
            await goal.getByRole('button', { name: 'Add a command' }).click()
            const dialog = page.getByRole('dialog')
            await expect(dialog).toContainText('Nothing yet.')
            await shot(page, name('goal-list'))
            await dialog.getByRole('button', { name: 'Add one for goals' }).click()
            await dialog.getByLabel('Command').fill('npm test')
            await dialog.getByLabel('Security password').fill(SCORE_PASSWORD)
            await noSideScroll(page)
            await shot(page, name('goal-add'))
            await dialog.getByRole('button', { name: 'Add', exact: true }).click()
            await expect(dialog).toHaveCount(0)
            await expect(goal.getByRole('combobox', { name: 'A command' })).toHaveValue('npm test')
            await noSideScroll(page)
            await shot(page, name('goal-line'))
            await goal.getByRole('button', { name: 'Discard' }).click()
            await expect(page.getByText('You discarded this goal.')).toBeVisible()
          })
        })

      if (width !== 1920)
        test('“Always for this agent” opens in the card', async ({ page }) => {
          test.setTimeout(120_000)
          await withAgent(page, `a${colorScheme}${width}`, async (id) => {
            // Offered in long work only, which fake mode can't switch on: told to the page here.
            await page.route(/\/api\/approvals(?:\?|$)/, async (route) => {
              const answer = await route.fetch()
              const list = (await answer.json()) as { items: { command: string }[] }
              const items = list.items.map((item) => ({
                ...item,
                forAgent: { command: item.command, folder: '/srv/example/shop', known: true },
              }))
              await route.fulfill({ response: answer, json: { ...list, items } })
            })
            const room = await openRoom(page, 'long', id)
            await say(room, `@${id} [fixture:asks] build it`)
            await expect(room.locator('.score-approval-answers')).toBeVisible({ timeout: 30_000 })
            await page.reload()
            await room.getByRole('button', { name: 'Always for this agent…' }).click()
            const form = room.getByRole('form', { name: 'Always for this agent' })
            await expect(form).toContainText('Exactly this, in /srv/example/shop and in')
            await noSideScroll(page)
            await form.getByRole('button', { name: 'Add and approve' }).scrollIntoViewIfNeeded()
            await shot(page, name('always'))
            await expect(form.getByLabel('Security password')).toBeFocused()
            await form.getByLabel('Security password').fill('not the password')
            await form.getByRole('button', { name: 'Add and approve' }).click()
            await expect(room.getByRole('alert')).toContainText(/password/i)
            await expect(form.getByLabel('Security password')).toBeFocused()
            await page.waitForTimeout(600)
            await shot(page, name('always-wrong'))
            await form.getByRole('button', { name: 'Back' }).click()
            await expect(room.getByRole('button', { name: 'Always for this agent…' })).toBeFocused()
            await room.getByRole('button', { name: 'Don’t', exact: true }).click()
            await expect(room.locator('.score-approval-answers')).toHaveCount(0, {
              timeout: 30_000,
            })
          })
        })
    })
