import { expect, test, type Locator, type Page } from '@playwright/test'
import { frameAt } from './alignment-frame.ts'
import { pair } from './pair.ts'
import { goTo } from './shell.ts'

// 3.16.0: the Tasks board in the bold shell. The board's reads are pinned to contract-shaped fixtures (the fake's
// Kanban board moves over time); the shell, pairing, agents and the stream stay real.
test.use({ reducedMotion: 'reduce' })

const sizes = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const

const at = (minute: number) => `2026-11-02T10:${String(minute).padStart(2, '0')}:00.000Z`

function task(id: string, key: string, patch: Record<string, unknown> = {}) {
  return {
    id,
    key,
    title: `Task ${key}`,
    column: 'working',
    hermesStatus: 'running',
    assignee: 'builder',
    reviewer: 'reviewer',
    roomId: null,
    badge: null,
    progress: null,
    elapsedSec: 840,
    note: null,
    updatedAt: at(10),
    ...patch,
  }
}

const tasks = [
  task('t-plan', 'T-41', { column: 'planned', assignee: 'designer', elapsedSec: null }),
  task('t-work', 'T-38', { progress: 0.6 }),
  task('t-lead', 'T-46', { assignee: 'lead', updatedAt: at(9) }),
  task('t-review', 'T-39', { column: 'in_review', assignee: 'lead', reviewer: 'reviewer' }),
  task('t-block', 'T-40', {
    column: 'needs_you',
    hermesStatus: 'blocked',
    badge: { kind: 'blocked', label: 'Needs a token' },
  }),
  task('t-done', 'T-30', { column: 'done' }),
]

async function mockTasks(page: Page) {
  const posts: { path: string; action: string }[] = []
  await page.route('**/api/tasks**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET' && path === '/api/tasks') {
      const columns: Record<string, unknown[]> = {
        planned: [],
        working: [],
        in_review: [],
        needs_you: [],
        done: [],
      }
      for (const item of tasks) columns[item.column]!.push(item)
      return route.fulfill({ json: { asOfSeq: 1, columns } })
    }
    if (request.method() === 'GET') {
      const id = path.split('/').pop()
      const summary = tasks.find((item) => item.id === id)
      return route.fulfill({
        json: {
          ...summary,
          body: '',
          createdBy: 'you',
          steps: [
            { id: 's1', text: 'Reproduce it', done: true },
            { id: 's2', text: 'Fix it', done: false },
          ],
          activity: [],
          pendingApproval: null,
          dependsOn: [],
          blocks: [],
          runIds: [],
        },
      })
    }
    if (request.method() === 'POST') {
      posts.push({ path, action: (request.postDataJSON() as { action: string }).action })
      return route.fulfill({ json: { ok: true } })
    }
    return route.continue()
  })
  return posts
}

/** With the mouse, from the title: a button that covers the whole card. */
async function dragTo(page: Page, card: Locator, column: Locator) {
  const from = (await card.locator('.bold-tb-card-title').boundingBox())!
  const to = (await column.boundingBox())!
  await page.mouse.move(from.x + 10, from.y + 8)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + 150, { steps: 5 })
  await page.mouse.up()
}

for (const size of sizes) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size })
    const phone = size.width < 600

    test('Tasks opens from the rail: four columns, a task’s details, its place, its chat and the filter', async ({
      page,
    }) => {
      const posts = await mockTasks(page)
      await pair(page)
      await page.goto('/b?open=1')
      await goTo(page, 'Tasks')
      await expect(page).toHaveURL(/\/b\/tasks$/)
      await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible()
      const column = (name: string) => page.getByRole('region', { name, exact: true })
      const card = (key: string) => page.getByRole('article', { name: `Task ${key}` })
      const boxes = await Promise.all(
        ['To do', 'Doing', 'Needs you', 'Done'].map((name) => column(name).boundingBox()),
      )
      for (const box of boxes) {
        expect(Math.abs(box!.width - boxes[0]!.width)).toBeLessThanOrEqual(1)
        expect(Math.abs(box!.y - boxes[0]!.y)).toBeLessThanOrEqual(1)
      }
      await expect(column('Doing').getByText('In review', { exact: true })).toBeVisible()
      await expect(card('T-40')).toHaveAttribute('data-protected', 'flex')
      if (phone) {
        // Needs you stands outside the window: a line above the board says so and goes there.
        const jump = page.getByRole('button', { name: '1 task needs you' })
        await expect(jump).toHaveAttribute('data-protected', 'inline-flex')
        await expect(card('T-40')).not.toBeInViewport()
        await jump.click()
      } else {
        expect(boxes[3]!.x + boxes[3]!.width - boxes[0]!.x).toBe(
          frameAt(size.width).page.right - frameAt(size.width).page.left,
        )
        await expect(column('Needs you').locator('.bold-tb-pill')).toHaveAttribute(
          'data-protected',
          'inline-flex',
        )
      }
      await expect(card('T-40')).toBeInViewport()

      // A press anywhere on the card opens its details; its own controls lie above that.
      await card('T-38').locator('.bold-tb-who').click({ force: true })
      const sheet = page.getByRole('dialog', { name: 'Task details' })
      await expect(sheet).toContainText('Reproduce it')
      await expect(sheet).toContainText('Hermes: running')
      await sheet.getByRole('button', { name: 'Close task details' }).click()
      await expect(sheet).toBeHidden()
      await card('T-40').getByRole('combobox').selectOption('Doing')
      await expect
        .poll(() => posts)
        .toEqual([{ path: '/api/tasks/t-block/actions', action: 'unblock' }])
      if (!phone) {
        await dragTo(page, card('T-41'), column('Done'))
        await expect(card('T-41').getByRole('status')).toContainText('Start it first')
        await dragTo(page, card('T-41'), column('Doing'))
        await expect
          .poll(() => posts.slice(1))
          .toEqual([{ path: '/api/tasks/t-plan/actions', action: 'start' }])
      }
      await page.getByRole('combobox', { name: 'Filter by agent' }).selectOption('lead')
      await expect(card('T-46')).toBeVisible()
      await expect(card('T-38')).toHaveCount(0)
      await card('T-46').getByRole('link', { name: 'Open chat of Task T-46' }).click()
      await expect(page).toHaveURL(/\/b\?with=lead/)
    })

    test('the old /tasks address lands on the board', async ({ page }) => {
      await mockTasks(page)
      await pair(page)
      await page.goto('/tasks')
      await expect(page).toHaveURL(/\/b\/tasks$/)
      await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible()
    })
  })
}
