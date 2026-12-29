import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import {
  orchestrationEvents,
  orchestrationSnapshot,
} from '../../../../../e2e/orchestration-fixtures.ts'
import { workflowFixtures } from '../../../../../e2e/workflow-fixtures.ts'
import { agents, open } from '../BoldShell-helpers.tsx'
import { shellFetch } from '../BoldShell-fetch.ts'
import { runSummary } from '../BoldShell-run-fixtures.ts'
import { approval } from '../room/RoomRequests-helpers.tsx'
import { makeJob } from '../room/room-test-utils.tsx'

// RT.U1-6: one waiting item of every kind. The badge says exactly what the bell's panel shows: cards, those of a run that
// belongs to no chat included.

const room = (id: string, name: string, over: object = {}) => ({
  id,
  name,
  kind: 'room',
  leadAgentId: 'lead',
  members: agents.map((agent) => agent.id),
  unread: 0,
  activeAgents: [],
  channels: [],
  role: 'team',
  routing: 'exchanges',
  ...over,
})
const team = room('team-room', 'Team room')
const crew = room('crew', 'Review crew', { everyone: false })
const release = room('release', 'Release', { role: undefined })
const direct = room('dm-builder', 'builder', {
  kind: 'direct',
  role: 'direct',
  leadAgentId: 'builder',
  members: ['builder'],
})

const at = '2026-10-24T09:00:00.000Z'
const jobs: Record<string, object[]> = {
  crew: [makeJob({ id: 'job-crew', roomId: 'crew', title: 'Review the parser', needsYou: true })],
  release: [
    makeJob({
      id: 'job-report',
      roomId: 'release',
      title: 'Notes',
      state: 'waiting_on_you',
      needsYou: true,
      source: {
        app: 'tickets',
        ref: 'T-1',
        title: null,
        link: null,
        triggerId: 'trg-1',
        missing: [],
      },
      reportBack: { state: 'needs_ok', tool: null, at: null },
    }),
    makeJob({
      id: 'job-run',
      roomId: 'release',
      title: 'Morning brief',
      recipe: { kind: 'workflow', ref: 'wf-run' },
    }),
  ],
}

/** `GET /api/jobs`: the jobs of every room, by the room's id. */
const everyJob = (byRoom: Record<string, object[]>) =>
  Response.json({
    asOfSeq: 1,
    rooms: Object.keys({ 'team-room': [], 'dm-builder': [], ...byRoom }),
    items: Object.values(byRoom).flat(),
  })
const list = (items: unknown[]) => Response.json({ asOfSeq: 1, items, nextCursor: null })
const asks = { needsYou: [{ kind: 'paused', reason: 'person' }], status: 'paused' }
const orphanDetail = () => ({
  ...orchestrationSnapshot,
  orchestration: { ...orchestrationSnapshot.orchestration, id: runSummary.id, ...asks },
})

function fixtures() {
  const base = workflowFixtures['/api/workflow-runs/wfrun-1'] as { run: object }
  const needs = { needsYou: [{ kind: 'paused', reason: 'person' }], status: 'paused' }
  const listed = (workflowFixtures['/api/workflow-runs'] as { items: object[] }).items[0]!
  const workflow = { ...listed, id: 'wf-run', roomId: 'release', briefId: 'brief-wf', ...needs }
  const ref = (roomId: string) => ({ kind: 'room', roomId })
  const approvals = [
    { ...approval, id: 'two-rooms', refs: [ref('crew'), ref('release')] },
    // RT.R3-16: a Score agent's question is drawn and counted like any other.
    {
      ...approval,
      id: 'no-room',
      origin: 'score-agent',
      sandbox: { kind: 'docker', network: false, folder: '/home/you/app' },
    },
  ]
  const question = {
    id: 'q-1',
    agentId: 'builder',
    runId: 'run-1',
    roomId: 'dm-builder',
    jobId: null,
    question: 'Which branch?',
    options: ['main', 'v2'],
    multiSelect: false,
    status: 'pending',
    answer: null,
    answeredBy: null,
    delivery: 'none',
    createdAt: at,
    expiresAt: null,
    answeredAt: null,
  }
  return vi.fn((input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x')
    const path = url.pathname.replace('/api/', '')
    const reply = (response: Response) => Promise.resolve(response)
    if (path === 'approvals') return reply(list(approvals))
    if (path === 'team-room') return reply(Response.json({ asOfSeq: 1, room: team, jobs: [] }))
    if (path === 'team-rooms') return reply(list([team, crew]))
    if (path === 'rooms')
      return reply(Response.json({ asOfSeq: 1, rooms: [release], directs: [direct], projects: [] }))
    if (path === 'jobs') return reply(everyJob(jobs))
    const roomJobs = /^rooms\/([^/]+)\/jobs$/.exec(path)
    if (roomJobs) return reply(list(jobs[roomJobs[1]!] ?? []))
    if (path === 'jobs/job-crew/exchanges')
      return reply(
        list([
          {
            id: 'x-1',
            jobId: 'job-crew',
            roomId: 'crew',
            kind: 'review',
            parentId: null,
            from: 'builder',
            to: 'reviewer',
            state: 'waiting_on_you',
            round: 1,
            turnsUsed: 2,
            budget: 4,
            outcome: null,
            endedReason: null,
            pause: { reason: 'turn_failed', options: ['retry', 'stop'] },
            queuedBehind: null,
            createdAt: at,
            updatedAt: at,
          },
        ]),
      )
    if (path === 'questions') return reply(list([question]))
    if (path === 'questions/q-1/answer')
      return reply(
        Response.json({
          ...question,
          status: 'answered',
          answer: 'main',
          answeredBy: 'you',
          answeredAt: at,
        }),
      )
    if (path === 'tasks')
      return reply(
        Response.json({
          asOfSeq: 1,
          columns: {
            planned: [],
            working: [],
            in_review: [],
            done: [],
            needs_you: [
              {
                id: 't-1',
                key: 'K-1',
                title: 'Pick a timeout',
                column: 'needs_you',
                assignee: 'builder',
                roomId: null,
                reviewer: null,
                hermesStatus: 'blocked',
                badge: null,
                progress: null,
                elapsedSec: null,
                note: null,
                updatedAt: at,
              },
            ],
          },
        }),
      )
    if (path === 'workflow-runs') return reply(list([workflow]))
    if (path === `orchestrations/${runSummary.id}`) return reply(Response.json(orphanDetail()))
    if (path === `orchestrations/${runSummary.id}/events`)
      return reply(Response.json(orchestrationEvents))
    if (path === 'workflow-runs/wf-run')
      return reply(Response.json({ ...base, run: { ...base.run, ...workflow } }))
    if (path === 'workflow-runs/wf-run/events')
      return reply(Response.json(workflowFixtures['/api/workflow-runs/wfrun-1/events']))
    if (path === 'orchestrations')
      return reply(
        list([
          {
            ...runSummary,
            title: 'Nightly check',
            briefId: 'brief-orphan',
            needsYou: [{ kind: 'paused', reason: 'person' }],
          },
        ]),
      )
    if (path === 'orchestrations/fence')
      return reply(
        Response.json({
          fenced: true,
          reason: 'restore',
          untrustedHistory: true,
          revision: 1,
          since: at,
          items: [],
          journal: { ok: true, entries: 1, bytes: 10, sizeAlarm: false },
        }),
      )
    return shellFetch(input)
  })
}

const cards = () => document.querySelectorAll('.bold-needs-panel [data-pin-key]').length
const badge = () => document.querySelector('.bold-nav-count')?.textContent

test('the badge equals the cards on the page, and answering one lowers both', async () => {
  vi.stubGlobal('fetch', fixtures())
  open('/b/needs-you')
  await waitFor(() => expect(badge()).toBe('9'), { timeout: 5000 })
  await waitFor(() => expect(cards()).toBe(9), { timeout: 5000 })
  const sections = [...document.querySelectorAll('.bold-needs-section')].map((section) =>
    section.getAttribute('aria-label'),
  )
  // Newest first (RT.U1-30): by the last thing each began to ask.
  expect(sections).toEqual(['Nightly check', 'Release', 'Review crew', 'Team room', 'builder'])
  // A run on no chat is answered here, with its own card.
  expect(
    document.querySelector('[aria-label="Nightly check"] [data-pin-key^="run:orch-1:"]'),
  ).not.toBeNull()
  // The fence has its own card here, as in the chat behind the panel, so the shell's own notice stays away.
  expect(document.querySelectorAll('.bold-needs-panel [data-pin-key="global-fence"]')).toHaveLength(
    1,
  )
  expect(document.querySelector('.bold-fence-notice')).toBeNull()
  expect(screen.getByRole('button', { name: 'Needs you, 9 waiting' })).toBeDefined()
  expect(screen.getByRole('link', { name: 'Open the run' }).getAttribute('href')).toBe(
    '/b?run=brief-orphan',
  )

  const card = document.querySelector<HTMLElement>(
    '.bold-needs-panel [data-pin-key="question:q-1"]',
  )!
  const answer = within(card).getByRole('button', { name: 'main' })
  answer.focus()
  fireEvent.click(answer)
  await waitFor(() => expect(badge()).toBe('8'))
  expect(cards()).toBe(8)
  // Focus moves to another card, never to the page body.
  await waitFor(() => expect(document.activeElement?.closest('[data-pin-key]')).not.toBeNull())
})

test('a card whose own read fails is still counted, and its chat says how many are missing', async () => {
  const served = fixtures()
  vi.stubGlobal('fetch', (input: RequestInfo | URL) =>
    String(input).includes('/api/workflow-runs/wf-run')
      ? Promise.resolve(new Response('no', { status: 500 }))
      : served(input),
  )
  open('/b/needs-you')
  const note = await screen.findByText('1 more waiting in this chat', {}, { timeout: 5000 })
  expect(note.closest('.bold-needs-section')?.getAttribute('aria-label')).toBe('Release')
  expect(badge()).toBe('9')
  expect(cards()).toBe(8)
})

test('a failed read with items waiting is said on the page and by the badge in the same words', async () => {
  const served = fixtures()
  vi.stubGlobal('fetch', (input: RequestInfo | URL) =>
    String(input).includes('/api/questions')
      ? Promise.resolve(new Response('no', { status: 500 }))
      : served(input),
  )
  open('/b/needs-you')
  expect(await screen.findByText('Couldn’t check everything. There may be more.')).toBeDefined()
  expect(
    await screen.findByRole(
      'button',
      { name: 'Needs you, at least 8 waiting, couldn’t check everything' },
      { timeout: 5000 },
    ),
  ).toBeDefined()
})

test('a stopped run whose job is closed still shows its card, with a way to the run', async () => {
  const served = fixtures()
  const closed = jobs.release!.map((job) =>
    (job as { id: string }).id === 'job-run' ? { ...job, state: 'closed' } : job,
  )
  vi.stubGlobal('fetch', (input: RequestInfo | URL) =>
    new URL(String(input), 'http://x').pathname === '/api/jobs'
      ? Promise.resolve(everyJob({ ...jobs, release: closed }))
      : served(input),
  )
  open('/b/needs-you')
  await waitFor(() => expect(cards()).toBe(9), { timeout: 5000 })
  expect(badge()).toBe('9')
  const section = document.querySelector<HTMLElement>('[aria-label="Release"]')!
  expect(section.querySelector('[data-pin-key^="workflow:wf-run:"]')).not.toBeNull()
  expect(within(section).getByRole('link', { name: 'Open the run' }).getAttribute('href')).toBe(
    '/b?run=brief-wf',
  )
})

test('an asking run still shows when the chats can’t be read', async () => {
  const served = fixtures()
  vi.stubGlobal('fetch', (input: RequestInfo | URL) =>
    new URL(String(input), 'http://x').pathname === '/api/rooms'
      ? Promise.resolve(new Response('no', { status: 500 }))
      : served(input),
  )
  open('/b/needs-you')
  await waitFor(
    () => expect(document.querySelector('[data-pin-key^="run:orch-1:"]')).not.toBeNull(),
    { timeout: 5000 },
  )
  expect(screen.getByText('Couldn’t check everything. There may be more.')).toBeDefined()
})

test('with no team room yet, what loaded still shows and counts, with no “couldn’t check”', async () => {
  const served = fixtures()
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://x').pathname
    if (path === '/api/team-room')
      return Promise.resolve(
        Response.json({ error: { code: 'not_ready', message: 'Not yet.' } }, { status: 404 }),
      )
    if (path === '/api/team-rooms') return Promise.resolve(list([]))
    return served(input)
  })
  open('/b/needs-you')
  // The crew team is gone with the list, and with it the exchange paused in it.
  await waitFor(() => expect(cards()).toBe(8), { timeout: 5000 })
  expect(badge()).toBe('8')
  expect(screen.queryByText(/Couldn’t check everything/)).toBeNull()
  expect(
    document.querySelector('[aria-label="No chat yet"] [data-pin-key="approval:no-room"]'),
  ).not.toBeNull()
})

test('a chat the list leaves out is still read, and only waiting jobs have their exchanges read', async () => {
  const served = fixtures()
  const archived = room('old', 'Old crew', { role: undefined, archived: true })
  const report = { ...(jobs.release![0] as object), id: 'job-old', roomId: 'old' }
  const fetch = vi.fn((input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://x').pathname
    if (path === '/api/rooms')
      return Promise.resolve(
        Response.json({ asOfSeq: 1, rooms: [release, archived], directs: [direct], projects: [] }),
      )
    if (path === '/api/jobs') return Promise.resolve(everyJob({ ...jobs, old: [report] }))
    return served(input)
  })
  vi.stubGlobal('fetch', fetch)
  open('/b/needs-you')
  await waitFor(() => expect(badge()).toBe('10'), { timeout: 5000 })
  await waitFor(() => expect(cards()).toBe(10), { timeout: 5000 })
  expect(
    document.querySelector('[aria-label="Old crew"] [data-pin-key="report-back:job-old"]'),
  ).not.toBeNull()
  const read = fetch.mock.calls.flatMap(([input]) => {
    const found = /\/api\/jobs\/([^/]+)\/exchanges/.exec(String(input))
    return found ? [found[1]] : []
  })
  // `job-run` is live but waits on no exchange and no report-back.
  expect(read).not.toContain('job-run')
  expect(read).toContain('job-crew')
})

test('nothing waiting says so, and no badge is drawn', async () => {
  open('/b/needs-you')
  expect(await screen.findByText('Nothing waiting.')).toBeDefined()
  expect(badge()).toBeUndefined()
})

test('a failed read never claims that nothing waits', async () => {
  vi.stubGlobal('fetch', (input: RequestInfo | URL) =>
    String(input).includes('/api/questions')
      ? Promise.resolve(new Response('no', { status: 500 }))
      : shellFetch(input),
  )
  open('/b/needs-you')
  expect(await screen.findByText('Couldn’t check everything. There may be more.')).toBeDefined()
  expect(screen.getByRole('button', { name: 'Needs you, couldn’t check everything' })).toBeDefined()
  expect(screen.queryByText('Nothing waiting.')).toBeNull()
  expect(badge()).toBe('!')
})
