import {
  DEFAULT_ACTION_RULES,
  needsPassword,
  type ActionRules,
  type HomeResponse,
  type PutHomeRuleRequest,
  type StreamEvent,
} from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { afterEach, beforeEach, vi } from 'vitest'
import { App, appRoutes } from '../../App.tsx'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry, immediateFrameScheduler } from '../../data/resync.ts'
import type { StreamClient } from '../../data/stream.ts'
import { answerLooking, freshLooking } from './looking-test-helpers.ts'

// Home in the whole app, on a made-up server that remembers what it was asked.

const agent = (id: string, color: string) => ({
  ...{ id, name: id, role: `Is ${id}`, style: { color, shape: 'triangle' }, status: 'idle' },
  ...{ activity: null, model: { id: 'm', label: 'Demo' }, served: true },
})
const direct = (id: string) => ({
  ...{ id: `d-${id}`, name: id, kind: 'direct', role: 'direct', leadAgentId: id, members: [id] },
  ...{ unread: 0, activeAgents: [], channels: [], routing: 'exchanges' },
})
const AT = '2026-12-25T08:00:00.000Z'
const chat = {
  ...{ id: 'j-lead', roomId: 'd-lead', title: 'lead', state: 'done', isDefault: true },
  ...{ holderAgentId: 'lead', exchangeBudget: 8, jobTurnLimit: 40, unread: 0, activeAgents: [] },
  ...{ lastMessageAt: AT, messageCount: 1, summary: null, source: null, reportBack: null },
  ...{ spendCapUsd: null, recipe: null, createdAt: AT, updatedAt: AT },
}
const message = (id: string, jobId: string, text: string) => ({
  ...{ id, jobId, roomId: 'd-lead', author: { kind: 'agent', agentId: 'lead', name: 'lead' } },
  ...{ to: [], parts: [{ kind: 'text', text }], createdAt: AT, streaming: false, refs: [] },
})
export const task = (change: object = {}) => ({
  ...{ id: 't1', key: 'T-1', title: 'Slow search', column: 'working', hermesStatus: 'running' },
  ...{ assignee: 'builder', reviewer: null, roomId: null, badge: null, progress: null },
  ...{ elapsedSec: null, note: null, updatedAt: AT, by: 'score', ...change },
})

export type Post = { path: string; key: string | null; body: Record<string, unknown> }
export const server = {
  home: {} as HomeResponse,
  /** What `/api/home/rules` keeps, and the password it takes. */
  rules: DEFAULT_ACTION_RULES as ActionRules,
  rulesFail: false,
  /** Whose work starts also after words from outside. */
  anyway: [] as { agentId: string; on: boolean; problem: string | null }[],
  /** Whether results are looked at first, when a task doesn't say it. */
  check: false,
  password: 'right' as string | null,
  posts: [] as Post[],
  /** Answers the next posts with this status instead. */
  refuse: 0,
  tasks: [] as object[],
  /** What `GET /api/tasks/t1` says; null: it isn't there. */
  detail: null as object | null,
  /** Of the other tasks. */
  details: {} as Record<string, object>,
  /** What the task's actions answer, in turn; after that they work. */
  actions: [] as { status: number; message: string }[],
  directs: [] as object[],
  /** Home answers only after this. */
  homeAfter: null as Promise<void> | null,
}
export const mainIs = (id: string | null) => ({
  asOfSeq: 1,
  main: id === null ? null : { agentId: id, roomId: `d-${id}`, jobId: `j-${id}` },
  candidates: ['lead', 'reviewer'],
  passed: [],
  sent: [],
})

const listeners = new Set<(event: StreamEvent) => void>()
let seq = 10
export function emit(type: StreamEvent['type'], data: object) {
  seq += 1
  const event = { seq, at: AT, epoch: 'e', type, data } as unknown as StreamEvent
  for (const listener of [...listeners]) listener(event)
}
const stream = {
  subscribe: (listener: (event: StreamEvent) => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  onControl: () => () => {},
  onStatus: () => () => {},
  getStatus: () => 'open',
} as unknown as StreamClient

function answer(path: string, init?: RequestInit): object | null {
  const agents = [
    agent('lead', '#6B4EFF'),
    agent('builder', '#19C39A'),
    agent('reviewer', '#FFB61E'),
  ]
  if (path === '/api/home') return { ...server.home, asOfSeq: seq }
  if (path === '/api/home/rules') {
    if (server.rulesFail) throw new Error('Not reachable')
    const agentId = server.home.main?.agentId
    return {
      asOfSeq: seq,
      main: agentId ? { agentId, rules: server.rules, startAnyway: server.anyway } : null,
    }
  }
  if (path === '/api/home/main') {
    const { agentId } = JSON.parse(String(init?.body)) as { agentId: string | null }
    server.home = mainIs(agentId)
    return server.home
  }
  if (path === '/api/agents') return { asOfSeq: seq, items: agents }
  if (path === '/api/rooms')
    return { asOfSeq: seq, rooms: [], directs: server.directs, projects: [] }
  if (path === '/api/agents/lead/direct')
    return { asOfSeq: seq, room: direct('lead'), chats: [chat] }
  if (path === '/api/rooms/d-lead/messages')
    return {
      asOfSeq: seq,
      items: [
        message('m1', 'j-lead', 'I gave it to builder.'),
        message('m0', 'j-other', 'Elsewhere'),
      ],
      nextCursor: null,
    }
  if (path === '/api/tasks/t1') return server.detail
  const id = /^\/api\/tasks\/([^/]+)$/.exec(path)?.[1]
  if (id && server.details[id]) return server.details[id]
  if (path === '/api/tasks')
    return {
      asOfSeq: seq,
      columns: {
        ...{ planned: [], working: server.tasks, in_review: [], needs_you: [], done: [] },
      },
    }
  return null
}

/** RT.U5-6: a clean chat, the ticks for work after words from outside, and the default for looking at results. */
function answerTaskEnds(path: string, init?: RequestInit): Response | null {
  if (init?.method !== 'POST' && init?.method !== 'PUT')
    return path === '/api/settings/tasks' ? Response.json({ check: server.check }) : null
  const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
  if (!['/api/home/new-chat', '/api/home/start-anyway', '/api/settings/tasks'].includes(path))
    return null
  server.posts.push({ path, key: null, body })
  if (path === '/api/home/new-chat') {
    server.home = { ...server.home, outside: null, passed: [] }
    return Response.json({ ...server.home, asOfSeq: seq })
  }
  if (path === '/api/settings/tasks') {
    server.check = body['check'] === true
    return Response.json({ check: server.check })
  }
  if (body['on'] && body['password'] !== server.password)
    return Response.json(
      { error: { code: 'wrong_password', message: 'Look again.' } },
      { status: 403 },
    )
  server.anyway = server.anyway.map((one) =>
    one.agentId === body['agentId'] ? { ...one, on: body['on'] === true } : one,
  )
  return Response.json(answer('/api/home/rules'))
}

const disposers: (() => void)[] = []
beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem('score.bold.first-run.done', '1')
  Object.assign(server, { home: mainIs('lead'), posts: [], refuse: 0, tasks: [], homeAfter: null })
  Object.assign(server, {
    detail: null,
    details: {},
    actions: [],
    rules: DEFAULT_ACTION_RULES,
    rulesFail: false,
    ...{ anyway: [], check: false },
  })
  freshLooking()
  server.directs = ['lead', 'builder'].map(direct)
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...{ matches: false, media: query, addEventListener() {}, removeEventListener() {} },
  }))
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname
      const looked = answerLooking(path, init, server.home.main?.agentId ?? null, seq)
      if (looked) return Promise.resolve(looked)
      const post = /^\/api\/rooms\/([^/]+)\/messages$/.exec(path)
      if (post && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>
        server.posts.push({ path, key: new Headers(init.headers).get('Idempotency-Key'), body })
        if (server.refuse)
          return Promise.resolve(
            Response.json(
              { error: { code: 'unavailable', message: 'Not now.' } },
              { status: server.refuse },
            ),
          )
        const mine = { ...message('sent', 'j-lead', String(body['text'])), author: { kind: 'you' } }
        return Promise.resolve(
          Response.json({ message: { ...mine, roomId: post[1] }, routedTo: [], command: null }),
        )
      }
      if (path === '/api/home/rules' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as PutHomeRuleRequest
        server.posts.push({ path, key: null, body })
        const code =
          server.home.main?.agentId !== body.agentId
            ? 'conflict'
            : needsPassword(body.kind, body.rule) && body.password !== server.password
              ? 'wrong_password'
              : null
        if (code)
          return Promise.resolve(
            Response.json({ error: { code, message: 'Look again.' } }, { status: 403 }),
          )
        server.rules = { ...server.rules, [body.kind]: body.rule }
        return Promise.resolve(Response.json(answer(path)))
      }
      const more = answerTaskEnds(path, init)
      if (more) return Promise.resolve(more)
      if (/^\/api\/tasks\/[^/]+\/actions$/.test(path)) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        server.posts.push({ path, key: new Headers(init?.headers).get('Idempotency-Key'), body })
        const no = server.actions.shift()
        return Promise.resolve(
          no
            ? Response.json(
                { error: { code: 'conflict', message: no.message } },
                { status: no.status },
              )
            : Response.json({ taskId: 't1', action: 'start', hermesStatus: 'ready' }),
        )
      }
      if (path === '/api/home' && server.homeAfter)
        return server.homeAfter.then(() => Response.json(answer(path)))
      const found = answer(path, init)
      return Promise.resolve(
        found
          ? Response.json(found)
          : Response.json({ error: { code: 'not_found', message: 'No.' } }, { status: 404 }),
      )
    }),
  )
})
afterEach(() => {
  cleanup()
  for (const dispose of disposers.splice(0)) dispose()
  listeners.clear()
  vi.unstubAllGlobals()
})

export function openApp(at: string) {
  const client = createQueryClient()
  const queries = createStreamQueryRegistry(client, stream, immediateFrameScheduler)
  const router = createMemoryRouter(appRoutes, { initialEntries: [at] })
  disposers.push(() => {
    queries.dispose()
    router.dispose()
    client.clear()
  })
  render(
    <QueryClientProvider client={client}>
      <StreamContext value={{ client: stream, queries }}>
        <App router={router} />
      </StreamContext>
    </QueryClientProvider>,
  )
  return router
}
