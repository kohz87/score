import { expect, type Page } from '@playwright/test'
import type { Place } from './alignment-pages.ts'

// RT.U5-1: Home for the alignment checks (alignment-pages.ts).

const AT = '2026-10-24T10:20:00.000Z'
async function titled(page: Page, name: string) {
  await page.goto('/b/home')
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

/** Home with a main agent, whose chat is the direct chat this server has; nobody is chosen for the other specs. */
async function home(page: Page, waiting = false) {
  const answer = await page.request.get('/api/agents/lead/direct')
  const { room: direct, chats } = (await answer.json()) as {
    room: { id: string }
    chats: { id: string; isDefault: boolean }[]
  }
  const sent = {
    ...{ messageId: 's1', agentId: 'builder', roomId: 'r1', text: 'Which blue?', at: AT },
    ...{ state: 'answered', answer: 'The darker one, as in the design.' },
  }
  const main = {
    agentId: 'lead',
    roomId: direct.id,
    jobId: chats.find((chat) => chat.isDefault)!.id,
  }
  const passed = waiting ? [await waits(page, main.roomId, main.jobId)] : []
  await page.route('**/api/home', (route) =>
    route.fulfill({
      json: { asOfSeq: 1, main, candidates: ['lead', 'reviewer'], passed, sent: [sent] },
    }),
  )
  await titled(page, 'lead')
  await expect(page.getByText('The darker one')).toBeVisible()
  if (!waiting) return
  await page.getByRole('button', { name: 'Show the text' }).click()
  await expect(page.getByText('Look at the index first.')).toBeVisible()
}
/** Work that waits for the person, under a reply of this chat. */
async function waits(page: Page, roomId: string, jobId: string) {
  const reply = {
    ...{ id: 'gave', jobId, roomId, author: { kind: 'agent', agentId: 'lead' }, to: [], refs: [] },
    ...{ parts: [{ kind: 'text', text: 'It is ready for builder. Read it and press Start.' }] },
    ...{ createdAt: AT, streaming: false },
  }
  await page.route(`**/api/rooms/${roomId}/messages?**`, (route) =>
    route.fulfill({ json: { asOfSeq: 1, items: [reply], nextCursor: null } }),
  )
  const task = {
    ...{ id: 'waits', key: 'T-1', title: 'Find out why search got slow last week' },
    ...{ column: 'planned', hermesStatus: 'todo', assignee: 'builder', reviewer: null },
    ...{ roomId: null, badge: null, progress: null, elapsedSec: null, note: null, updatedAt: AT },
  }
  await page.route('**/api/tasks', (route) =>
    route.fulfill({
      json: {
        asOfSeq: 1,
        columns: { planned: [task], working: [], in_review: [], needs_you: [], done: [] },
      },
    }),
  )
  await page.route('**/api/tasks/waits', (route) =>
    route.fulfill({
      json: {
        ...task,
        ...{ body: 'Look at the index first.', createdBy: 'lead', steps: [], activity: [] },
        ...{ pendingApproval: null, dependsOn: [], blocks: [], runIds: [] },
      },
    }),
  )
  return { taskId: 'waits', messageId: reply.id, held: true, byRule: false }
}

/** Settings › Rules with a main agent, and the password asked for. */
async function rules(page: Page) {
  const kinds = { read: 'do', draft: 'do', give: 'do', meeting: 'ask' }
  const others = { send: 'ask', publish: 'ask', delete: 'ask', buy: 'never' }
  await page.route('**/api/home/rules', (route) =>
    route.fulfill({
      json: { asOfSeq: 1, main: { agentId: 'lead', rules: { ...kinds, ...others } } },
    }),
  )
  await page.goto('/b/settings/rules')
  await expect(page.getByRole('heading', { name: 'What lead may do' })).toBeVisible()
  const send = page.getByRole('group', { name: 'Send mail or a message' })
  await send.getByRole('button', { name: 'Do it' }).click()
  await expect(page.getByLabel('Security password')).toBeVisible()
}

export const homePlaces: Place[] = [
  { name: 'home', open: (page) => home(page) },
  { name: 'home-waiting', open: (page) => home(page, true) },
  { name: 'settings-rules-main', open: rules, frame: 'settings' },
  { name: 'home-choose', open: (page) => titled(page, 'Choose your main agent'), frame: 'page' },
]
