import type { AgentSummary, AppDetail, AppScripts, AppSummary } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router'
import { vi } from 'vitest'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry, immediateFrameScheduler } from '../../data/resync.ts'
import { createStreamClient } from '../../data/stream.ts'
import { AppsPage } from './AppsPage.tsx'

// The pages of the apps on a scripted server, for the tests beside it.

const AT = '2026-12-23T08:00:00.000Z'
const agent = (id: string): AgentSummary => ({
  ...{ id, name: id, role: 'Works', style: { color: '#19C39A', shape: 'drop' }, status: 'idle' },
  ...{ activity: null, model: null, served: true, engine: 'score' },
})
export const version = (n: number, over: Partial<AppDetail['versions'][number]> = {}) => ({
  ...{ n, by: { kind: 'person' as const, id: 'you', name: 'You' }, at: AT, note: '' },
  ...{ state: 'accepted' as const, ...over },
})
export const testApp = (over: Partial<AppDetail> = {}): AppDetail => ({
  ...{ id: 'timer', name: 'standup timer', madeBy: { id: 'designer', name: 'designer' } },
  from: {
    ...{ roomId: 'room', title: 'Weekly stand-up' },
    file: { kind: 'workspace', agentId: 'designer', path: 'timer.html' },
  },
  ...{ version: 2, waiting: null, refresh: 'never', asksModel: false, updatedAt: AT },
  ...{ versions: [version(2), version(1)], model: null, problems: [], dataAt: null },
  limits: { tokensPerDay: 100_000, moneyPerDay: null },
  today: { tokens: 0, cost: 0, calls: 0, unknown: 0 },
  ...{ refreshProblem: null, paused: false, scripts: { run: true }, ...over },
})
const summaryOf = (app: AppDetail): AppSummary => ({
  ...{ id: app.id, name: app.name, from: app.from, madeBy: app.madeBy, version: app.version },
  ...{ waiting: app.waiting, refresh: app.refresh, asksModel: app.asksModel },
  updatedAt: app.updatedAt,
})
export const refusal = (status: number, message: string, code = 'conflict') =>
  Response.json({ error: { code, message } }, { status })

export interface Asked {
  method: string
  path: string
  body: Record<string, unknown> | null
  key: string | null
}
export interface Stage {
  apps: AppDetail[]
  asked: Asked[]
  /** What the next change meets: a refusal, or a lost answer after (`done`) or without (`dropped`) the change. */
  next: (Response | 'done' | 'dropped')[]
  /** What the list says of this browser. */
  scripts: AppScripts
  /** Any other address. */
  others: Record<string, (asked: Asked) => unknown>
  at(): string
  tell(type: string, data: unknown): Promise<void>
}

/** The changes a person can make, as the server makes them. */
function change(stage: Stage, { method, path, body }: Asked): unknown {
  const [, , , id, rest, n, what] = path.split('/')
  const app = stage.apps.find((one) => one.id === id)
  if (!app) return refusal(404, 'This app was deleted.', 'not_found')
  if (method === 'PATCH') {
    const { refresh, ...patch } = body!
    Object.assign(app, patch)
    if (refresh) app.refresh = typeof refresh === 'object' && 'schedule' in refresh ? { job: 'job-1' } : (refresh as 'never') // prettier-ignore
  }
  if (method === 'DELETE' && !rest) {
    stage.apps.splice(stage.apps.indexOf(app), 1)
    return new Response(null, { status: 204 })
  }
  if (method === 'DELETE') app.versions = app.versions.filter((one) => one.n !== Number(n))
  if (what === 'restore') {
    const next = app.versions[0]!.n + 1
    app.versions.unshift(version(next, { note: `Back to version ${n}` }))
    app.version = next
  }
  if (what === 'accept' || what === 'decline') {
    app.waiting = null
    app.versions.find((one) => one.n === Number(n))!.state = `${what}${what === 'accept' ? 'ed' : 'd'}` as 'accepted' // prettier-ignore
    if (what === 'accept') app.version = Number(n)
  }
  return app
}

export async function openApps(
  apps: AppDetail[],
  {
    path = '/b/apps',
    beside,
    others = {},
  }: { path?: string; beside?: ReactElement; others?: Stage['others'] } = {},
): Promise<Stage> {
  const source = new EventTarget()
  let at = path
  const stage: Stage = {
    ...{ apps, asked: [], next: [], scripts: { run: false, reason: 'other', needs: 153 } },
    others: {
      '/api/agents': () => ({ asOfSeq: 0, items: ['designer', 'builder'].map(agent) }),
      '/api/routines': () => ({ items: [], unreadable: [] }),
      '/api/recipe-schedules': () => ({ items: [] }),
      '/api/model-providers': () => ({ items: [] }),
      ...others,
    },
    at: () => at,
    async tell(type, data) {
      const frame = { seq: 1, ts: AT, type, data }
      await act(async () => {
        source.dispatchEvent(
          new MessageEvent(type, { data: JSON.stringify(frame), lastEventId: '1' }),
        )
      })
    },
  }
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const { pathname } = new URL(input, 'http://x')
    const asked: Asked = {
      ...{ method: init.method ?? 'GET', path: pathname },
      body: init.body ? (JSON.parse(init.body as string) as Asked['body']) : null,
      key: new Headers(init.headers).get('Idempotency-Key'),
    }
    const reply = (answer: unknown) => (answer instanceof Response ? answer : Response.json(answer))
    const other = stage.others[pathname]
    if (asked.method !== 'GET') {
      stage.asked.push(asked)
      const next = stage.next.shift()
      if (next instanceof Response) return next
      if (next === 'dropped') throw new TypeError('Failed to fetch')
      const answer = reply(other ? other(asked) : change(stage, asked))
      if (next === 'done') throw new TypeError('Failed to fetch')
      return answer
    }
    if (other) return reply(other(asked))
    if (pathname === '/api/apps')
      return Response.json({ apps: stage.apps.map(summaryOf), scripts: stage.scripts })
    const app = stage.apps.find((one) => pathname === `/api/apps/${one.id}`)
    return app ? Response.json(app) : refusal(404, 'This isn’t there.', 'not_found')
  })
  const client = createStreamClient({
    EventSourceImpl: class {
      constructor() {
        return Object.assign(source, { close() {} })
      }
    } as never,
  })
  const queries = createQueryClient()
  const registry = createStreamQueryRegistry(queries, client, immediateFrameScheduler)
  function Place() {
    const { pathname, search } = useLocation()
    at = pathname + search
    return (
      <>
        {beside}
        <Outlet />
      </>
    )
  }
  const router = createMemoryRouter(
    [
      {
        Component: Place,
        children: [
          { path: '/b/apps', Component: AppsPage },
          { path: '/b/apps/:appId', Component: AppsPage },
          { path: '*', element: null },
        ],
      },
    ],
    { initialEntries: [path] },
  )
  await act(async () => {
    render(
      <QueryClientProvider client={queries}>
        <StreamContext value={{ client, queries: registry }}>
          <RouterProvider router={router} />
        </StreamContext>
      </QueryClientProvider>,
    )
  })
  await doing(() => undefined)
  return stage
}

/** Something a person does, and everything that follows from it. */
export const doing = async (what: () => unknown) => {
  await act(async () => void what())
  await act(async () => void (await new Promise((done) => setTimeout(done, 5))))
}

/** In view, all of them, at once. */
export function everythingInView() {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private told: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.told([{ isIntersecting: true }])
      }
      disconnect() {}
    },
  )
}
