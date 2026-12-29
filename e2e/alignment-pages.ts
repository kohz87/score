import { expect, type Page } from '@playwright/test'
import { composerOf, makeDirectChat, showInfo, streamOf } from './bold-chat-helpers.ts'
import type { FrameKind } from './alignment-frame.ts'
import { homePlaces } from './alignment-home.ts'
import { reportsGaps } from './alignment-reports.ts'
import { approval, exchange, roomJobs } from './bold-needs-you-helpers.ts'
import { openBoldRoomWith } from './bold-room-fixtures.ts'
import { makeWorker, send } from './score-worker.ts'
import { openSearch } from './shell.ts'
import { panel } from './v2-panel-helpers.ts'

// RT.U1-23: every page of the shell, and how to get there with the made-up data. The first list is on the server of the
// Hermes sample team, the second on the server of Score's own agents (playwright.config.ts).

export interface Place {
  name: string
  open(page: Page): Promise<unknown>
  /** How it stands in the window (alignment-frame.ts). Without it: a chat, a dialog, a screen or the Knowledge columns. */
  frame?: FrameKind
}

const go = (path: string, ready?: (page: Page) => Promise<unknown>) => async (page: Page) => {
  await page.goto(path)
  await ready?.(page)
}
const heading = (name: string | RegExp) => (page: Page) =>
  expect(page.getByRole('heading', { name, level: 1 }).first()).toBeVisible()
/** The page of boards with cards on it. */
const drawn = async (page: Page) => {
  await heading('Boards')(page)
  await expect(page.locator('[data-board-item]').first()).toBeVisible()
}
const web = { 'x-score-client': 'web' }

const at = '2026-10-24T10:20:00.000Z'
const made = (path: string, source: 'handed' | 'written') => ({
  ...{ key: `file:builder/${path}`, source, agentId: 'builder', name: path.split('/').at(-1) },
  ...{ target: { kind: 'workspace', path }, size: null, at },
  draftId: source === 'handed' ? `draft:m1:${path}` : null,
  ...{ fromCommand: false, removed: false },
})
const site = {
  ...{ jobId: 'job-notes', title: 'A small site', isDefault: false, at, more: false, outside: 0 },
  ...{ pages: [], cut: false },
  files: [
    made('site/index.html', 'handed'),
    made('site/README.md', 'written'),
    made('site/data/stops.csv', 'written'),
  ],
}

const blocked = {
  ...{ id: 't-blocked', key: 'T-40', title: 'Send the notes', column: 'needs_you', roomId: null },
  ...{ hermesStatus: 'blocked', assignee: 'builder', reviewer: null, progress: null, note: null },
  ...{ badge: { kind: 'blocked', label: 'Needs a token' }, elapsedSec: 0, updatedAt: at },
}

/** The room of everyone: a conversation, two things that wait, and files that an earlier job made. */
export async function room(page: Page) {
  await openBoldRoomWith(
    page,
    {
      jobs: roomJobs(),
      exchanges: [exchange('exchange-1')],
      approvals: [approval('approval-package', 'May I install a package?')],
    },
    async (frame) => {
      await frame.route('**/api/rooms/team-room/results**', (route) =>
        route.fulfill({ json: { asOfSeq: 1, jobs: [site], nextCursor: null } }),
      )
      await frame.route('**/api/agents/builder/workspace/file**', (route) =>
        route.fulfill({
          headers: { etag: '"1"', 'content-type': 'text/plain; charset=utf-8' },
          body: '# Harbour walk\n\nA page and a map.',
        }),
      )
    },
  )
  await page.goto('/b?job=job-activity')
  await expect(composerOf(page)).toBeVisible()
  await page.waitForLoadState('networkidle')
}
async function tab(page: Page, name: string) {
  const chosen = panel(page).getByRole('tab', { name })
  if (!(await chosen.isVisible().catch(() => false))) await showInfo(page)
  if ((await chosen.getAttribute('aria-selected')) !== 'true') await chosen.click()
}

/** The board with so many tasks done and no others. More than a column shows at first puts “Show more” under them. */
const doneTasks = (count: number) => async (page: Page) => {
  await page.route('**/api/tasks**', async (route) => {
    const json = await (await route.fetch()).json()
    const some = { ...(Object.values(json.columns).flat()[0] as object), column: 'done' }
    for (const id of Object.keys(json.columns)) json.columns[id] = []
    json.columns.done = Array.from({ length: count }, (_, n) => ({ ...some, id: `done-${n}` }))
    await route.fulfill({ json })
  })
  await go('/b/tasks', heading('Tasks'))(page)
  if (count) await expect(page.getByRole('button', { name: /^Show more/ })).toBeVisible()
}
/** A page with nothing on it, by the empty answer of one address. */
const without = (path: string, api: string, json: object, name: string) => async (page: Page) => {
  await page.route(api, (route) => route.fulfill({ json }))
  await go(path, heading(name))(page)
  await expect(page.locator('.page-empty, .board-note').first()).toBeVisible()
}
const empty: Place[] = [
  {
    name: 'apps-unpaired',
    open: async (page) => {
      const json = { error: { code: 'not_paired', message: 'Pair this browser first.' } }
      await page.route('**/api/apps', (route) => route.fulfill({ status: 401, json }))
      await go('/b/apps', heading('Apps'))(page)
      await expect(page.getByText('Pair this browser with Score')).toBeVisible()
    },
    frame: 'page',
  },
  {
    name: 'apps-empty',
    open: without('/b/apps', '**/api/apps', { apps: [], scripts: { run: true } }, 'Apps'),
    frame: 'page',
  },
  {
    name: 'scheduled-empty',
    open: async (page) => {
      await page.route('**/api/recipe-schedules', (route) => route.fulfill({ json: { items: [] } }))
      const none = { items: [], unreadable: [] }
      await without('/b/workflows/scheduled', '**/api/routines', none, 'Workflows')(page)
    },
    frame: 'tool',
  },
  { name: 'tasks-empty', open: doneTasks(0), frame: 'page' },
  {
    name: 'agents-empty',
    open: without('/b/agents', '**/api/agents', { asOfSeq: 1, items: [] }, 'Agents'),
    frame: 'page',
  },
  {
    name: 'boards-empty',
    open: without('/b/boards', '**/api/boards', { boards: [] }, 'Boards'),
    frame: 'tool',
  },
]

const settings = [
  'connections',
  'workspaces',
  'tools',
  'rules',
  'notifications',
  'look',
  'security',
]
  .concat(['devices', 'computer', 'advanced', 'system'])
  .map((section): Place => ({
    name: `settings-${section}`,
    open: go(`/b/settings/${section}`, (page) =>
      expect(page.locator('.setmain').getByRole('heading').first()).toBeVisible(),
    ),
    frame: 'settings',
  }))

export const samplePlaces: Place[] = [
  { name: 'chat-room', open: room },
  ...homePlaces,
  ...['Results', 'Files', 'Activity', 'Info'].map((name): Place => ({
    name: `panel-${name.toLowerCase()}`,
    open: async (page) => {
      await room(page)
      await tab(page, name)
    },
  })),
  {
    name: 'panel-file',
    open: async (page) => {
      await room(page)
      await tab(page, 'Results')
      await panel(page)
        .getByRole('link', { name: /README\.md/ })
        .click()
      await expect(panel(page).getByText('Harbour walk')).toBeVisible()
    },
  },
  { name: 'agents', open: go('/b/agents', heading('Agents')), frame: 'page' },
  {
    name: 'agent-hermes',
    open: go('/b/agents/builder', (page) =>
      expect(page.getByRole('heading', { name: 'Runs on' })).toBeVisible(),
    ),
    frame: 'under',
  },
  {
    name: 'agent-adding',
    open: go('/b/agents?add=agent', (page) =>
      expect(page.getByRole('dialog', { name: 'Add an agent' })).toBeVisible(),
    ),
  },
  { name: 'tasks', open: go('/b/tasks', heading('Tasks')), frame: 'page' },
  { name: 'tasks-many-done', open: doneTasks(11), frame: 'page' },
  {
    name: 'task-new',
    open: async (page) => {
      await page.goto('/b/tasks')
      await page
        .getByRole('button', { name: /New task/ })
        .first()
        .click()
      await expect(page.getByRole('dialog').first()).toBeVisible()
    },
  },
  { name: 'workflows', open: go('/b/workflows', heading('Workflows')), frame: 'tool' },
  { name: 'workflow-new', open: go('/b/workflows/new') },
  {
    name: 'workflows-scheduled',
    open: go('/b/workflows/scheduled', heading('Workflows')),
    frame: 'tool',
  },
  { name: 'workflows-runs', open: go('/b/workflows/runs', heading('Workflows')), frame: 'tool' },
  {
    name: 'needs-you',
    open: async (page) => {
      // A task that waits beside the requests: its card begins with another kind of icon.
      await page.route('**/api/tasks?needsYou=true', async (route) => {
        const snapshot = await (await route.fetch()).json()
        const columns = { ...snapshot.columns, needs_you: [blocked] }
        await route.fulfill({ json: { ...snapshot, columns } })
      })
      await page.goto('/b/needs-you')
      // The chat behind the panel has the same card, when it is drawn by then.
      const waiting = page.getByRole('dialog', { name: 'Needs you' })
      await expect(waiting.getByRole('button', { name: 'Unblock' })).toBeVisible()
    },
  },
  { name: 'knowledge', open: go('/b/knowledge', heading('Knowledge')) },
  {
    name: 'knowledge-note',
    open: async (page) => {
      await page.goto('/b/knowledge')
      await page.getByRole('treeitem', { name: 'Welcome' }).click()
      await expect(page).toHaveURL(/note=/)
    },
  },
  { name: 'boards', open: go('/b/boards', drawn), frame: 'tool' },
  {
    name: 'board',
    open: async (page) => {
      const { boards } = await (await page.request.get('/api/boards')).json()
      const { id } = boards.find((one: { items: number }) => one.items > 0)
      await go(`/b/boards/${id}`, drawn)(page)
    },
    frame: 'tool',
  },
  { name: 'screens', open: go('/b/screens', heading('Screens')), frame: 'page' },
  { name: 'screen', open: go('/b/screen/builder') },
  { name: 'shared-browser', open: go('/b/screens/shared-browser', heading('Shared browser')) },
  { name: 'reports', open: go('/b/reports?range=7d', heading('Reports')), frame: 'page' },
  reportsGaps,
  {
    name: 'reports-journey',
    open: go('/b/reports?tab=journey', heading('Reports')),
    frame: 'page',
  },
  { name: 'connectors', open: go('/b/connectors', heading('Connectors')), frame: 'page' },
  { name: 'search', open: async (page) => (await page.goto('/b'), await openSearch(page)) },
  ...settings,
  ...empty,
  { name: 'first-run', open: go('/b?first=run', heading(/Run a team/)) },
  { name: 'customizer', open: go('/b/settings/look/customize') },
]

const madeUpProgram = (state: 'fetch' | 'approve' | 'ready') => ({
  ...{ id: 'made-up', label: 'Made-up notes', url: 'program://made-up/1', local: true },
  ...{ auth: 'none', headerName: null, hasSecret: false, agentIds: [], tools: [] },
  program: {
    ...{ command: 'npx', args: ['-y', '@example/notes@2.1.0'], env: ['NOTES_TOKEN'], state },
    ...{ network: 'internet', folders: [{ path: '/srv/notes', write: false }], source: null },
    fetches: { from: 'npm', name: '@example/notes', version: '2.1.0' },
    code: state === 'fetch' ? null : { files: 42, bytes: 1_300_000 },
    ...{ digest: 'a'.repeat(64), running: false, problem: null, said: 'A line it wrote.' },
    ...{ changedAt: '2026-12-24T10:00:00.000Z', stored: state === 'approve' },
  },
})

/** The chat has loaded, on a busy machine too: its page can be opened. */
const previewShown = (page: Page) =>
  expect(streamOf(page).getByRole('button', { name: 'Preview', exact: true })).toBeEnabled({
    timeout: 20_000,
  })
let made_: { agent: string; chat: string; coder: string } | null = null
/** One Score agent with a folder and a chat, one coding agent and one connector, made once in a run. */
async function team(page: Page) {
  if (made_) return made_
  const agent = await makeWorker(page)
  const chat = await makeDirectChat(page, agent, 'A page')
  await page.goto(`/b?with=${agent}&chat=${chat.id}`)
  await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
  await send(page, 'Make a page [fake:page]')
  await previewShown(page)
  const coder = `coder-${Date.now().toString(36)}`
  const make = async (path: string, data: object) =>
    expect([200, 201, 409]).toContain(
      (await page.request.post(`/api/${path}`, { headers: web, data })).status(),
    )
  await make('coding-agents', {
    ...{ id: coder, name: coder, runtime: 'codex', acknowledgeReads: true },
    style: { color: '#19C39A', shape: 'hexagon' },
  })
  const url = 'https://mcp.example.com/mcp'
  await make('mcp-servers', { id: 'tickets', label: 'Tickets', url, local: false, auth: 'none' })
  return (made_ = { agent, chat: chat.id, coder })
}
export const own =
  (path: (made: { agent: string; chat: string; coder: string }) => string) => async (page: Page) =>
    page.goto(path(await team(page)))

export const ownPlaces: Place[] = [
  {
    name: 'chat-direct',
    open: async (page) => {
      await own(({ agent, chat }) => `/b?with=${agent}&chat=${chat}`)(page)
      await previewShown(page)
    },
  },
  {
    name: 'chat-empty',
    open: async (page) => {
      await own(({ agent }) => `/b?with=${agent}`)(page)
      await expect(composerOf(page)).toBeEnabled({ timeout: 30_000 })
    },
  },
  ...['Results', 'Files', 'Info'].map((name): Place => ({
    name: `direct-${name.toLowerCase()}`,
    open: async (page) => {
      await own(({ agent, chat }) => `/b?with=${agent}&chat=${chat}`)(page)
      await previewShown(page)
      await tab(page, name)
    },
  })),
  {
    name: 'panel-page',
    open: async (page) => {
      await own(({ agent, chat }) => `/b?with=${agent}&chat=${chat}`)(page)
      await streamOf(page)
        .getByRole('link', { name: 'Open larger', exact: true })
        .or(streamOf(page).getByRole('button', { name: 'Preview', exact: true }))
        .first()
        .click()
      const larger = streamOf(page).getByRole('link', { name: 'Open larger', exact: true })
      await larger.click()
      await expect(panel(page).locator('iframe')).toBeVisible()
    },
  },
  {
    name: 'agent-score',
    open: async (page) => {
      await own(({ agent }) => `/b/agents/${agent}`)(page)
      await expect(page.getByRole('heading', { name: 'Safety', exact: true })).toBeVisible()
    },
    frame: 'under',
  },
  {
    name: 'agent-coding',
    open: async (page) => {
      await own(({ coder }) => `/b/agents/${coder}`)(page)
      await expect(page.getByRole('heading', { name: 'Runs on' })).toBeVisible()
    },
    frame: 'under',
  },
  {
    name: 'agent-adding-score',
    open: async (page) => {
      await own(() => '/b/agents?add=agent')(page)
      await page
        .getByRole('dialog', { name: 'Add an agent' })
        .getByRole('button', { name: 'More options' })
        .click()
    },
  },
  {
    name: 'agent-adding-codex',
    open: async (page) => {
      await own(() => '/b/agents?add=agent')(page)
      const dialog = page.getByRole('dialog', { name: 'Add an agent' })
      await dialog.getByLabel('Engine').selectOption('codex')
      await dialog.getByRole('button', { name: 'More options' }).click()
      await expect(dialog.getByLabel('What it may change')).toBeVisible()
    },
  },
  {
    name: 'connector-new',
    open: async (page) => {
      await own(() => '/b/connectors')(page)
      await page.getByRole('button', { name: 'Add your own' }).click()
      await expect(page.getByRole('form', { name: 'Add a connector' })).toBeVisible()
    },
    frame: 'page',
  },
  {
    name: 'connector-program-new',
    open: async (page) => {
      await own(() => '/b/connectors')(page)
      await page.getByRole('button', { name: 'Add your own' }).click()
      await page.getByRole('button', { name: 'A program on this computer', exact: true }).click()
      const form = page.getByRole('form', { name: 'Add a program' })
      await form.getByLabel('Command').fill('node')
      await form.getByRole('button', { name: 'Add a folder' }).click()
      await page.evaluate(() => scrollTo(0, 0))
    },
    frame: 'page',
  },
  ...(['fetch', 'approve', 'ready'] as const).map((state): Place => ({
    name: `connector-program-${state}`,
    open: async (page) => {
      await page.route('**/api/mcp-servers', async (route) => {
        const { items } = await (await route.fetch()).json()
        await route.fulfill({ json: { items: [...items, madeUpProgram(state)] } })
      })
      await own(() => '/b/connectors?connector=made-up')(page)
      await heading('Made-up notes')(page)
    },
    frame: 'under',
  })),
  {
    name: 'connector',
    open: async (page) => {
      await own(() => '/b/connectors?connector=tickets')(page)
      await heading('Tickets')(page)
    },
    frame: 'under',
  },
  {
    name: 'apps',
    open: async (page) => {
      await own(() => '/b/apps')(page)
      await heading('Apps')(page)
    },
    frame: 'page',
  },
  {
    name: 'settings-connections-own',
    open: own(() => '/b/settings/connections'),
    frame: 'settings',
  },
  { name: 'settings-computer-own', open: own(() => '/b/settings/computer'), frame: 'settings' },
]
