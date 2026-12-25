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

const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone
/** Looking around and the brief of today, made up: no model is asked. */
async function looks(page: Page) {
  const now = new Date()
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: HERE, dateStyle: 'short' }).format(now)
  const line = (id: string, text: string, count = 1) => ({
    ...{ id, text, count, link: '/b/tasks', agentId: 'builder', over: false },
  })
  const model = { providerId: 'p', model: 'small' }
  const suggestion = (id: string, action: object, outside: boolean) => ({
    ...{ id, action, outside, digest: id, at: now.toISOString(), title: 'Answer Mei' },
    why: 'She asked on Monday whether the upgrade needs a backup.',
    source: { kind: 'connector', label: 'Re: Upgrade', link: 'https://mail.example/1' },
  })
  const main = {
    agentId: 'lead',
    look: {
      ...{ on: true, everyHours: 1, from: '08:00', to: '20:00', timezone: HERE, usdPerDay: 0.5 },
      ...{ model, sources: ['lists', 'mcp:mail'] },
    },
    brief: { on: true, at: '08:00', days: 'every', timezone: HERE, telegram: true },
    ...{ usedToday: 0.12, lookedAt: now.toISOString(), running: false },
    ...{ problem: null, limitReached: false, telegramLinked: true },
    today: {
      ...{ day, at: now.toISOString(), timezone: HERE, opening: 'Have a look at Mail.' },
      since: new Date(now.getTime() - 86_400_000).toISOString(),
      waits: [
        line('w1', 'builder waits for your approval in Release.', 3),
        ...['Queue', 'Search', 'Upgrade', 'Notes'].map((chat) =>
          line(chat, `builder asks something in ${chat}.`),
        ),
      ],
      failed: [line('f1', 'Nightly copy: it didn’t run')],
      done: [line('d1', 'Wrote the release notes for 2.4'), line('d2', 'Queue examples')],
      today: [
        { time: '09:30', text: 'Team call', link: null, minutes: 30, meeting: true },
        { time: null, text: 'Pay the invoice', link: '/b/tasks', minutes: null, meeting: false },
      ],
      ...{ more: { waits: 2, failed: 0, done: 0, today: 0 }, missing: ['Couldn’t read Mail.'] },
      unread: [],
    },
    suggestions: [
      suggestion('s1', { do: 'give', agentId: 'builder', title: 'Answer', text: 'Yes.' }, true),
      suggestion('s2', { do: 'task', title: 'Write to Mei', text: 'Yes: a backup first.' }, false),
    ],
  }
  await page.route('**/api/home/looking', (route) => route.fulfill({ json: { asOfSeq: 1, main } }))
  const sources = [
    { id: 'lists', label: 'Tasks, rooms, boards and apps' },
    { id: 'notes', label: 'Notes' },
    { id: 'mcp:mail', label: 'Mail' },
  ]
  await page.route('**/api/home/looking/choices', (route) =>
    route.fulfill({
      json: { models: [{ ...model, connection: 'First', own: true }], cheapest: model, sources },
    }),
  )
}
async function brief(page: Page) {
  await looks(page)
  await home(page)
  const block = page.locator('.bold-brief')
  await expect(block).toBeVisible()
  await block.getByRole('button', { name: 'Give to builder…' }).click()
  await expect(block.getByLabel('All that is used')).toBeVisible()
}

/** Settings › Rules with a main agent, and the password asked for. */
async function rules(page: Page) {
  await looks(page)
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
  await expect(page.getByLabel('At most a day')).toBeVisible()
}

export const homePlaces: Place[] = [
  { name: 'home', open: (page) => home(page) },
  { name: 'home-waiting', open: (page) => home(page, true) },
  { name: 'home-brief', open: brief },
  { name: 'settings-rules-main', open: rules, frame: 'settings' },
  { name: 'home-choose', open: (page) => titled(page, 'Choose your main agent'), frame: 'page' },
]
