import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { AgentSummary, Approval, MessagePart, StreamEvent } from '@score/contract'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry } from '../../data/resync.ts'
import { createStreamClient } from '../../data/stream.ts'
import { ApprovalCard, approvalOutcome } from './ApprovalCard.tsx'
import { PlanCard, planAxis } from './PlanCard.tsx'

class Source extends EventTarget {
  static current: Source
  constructor() {
    super()
    Source.current = this
  }
  close() {}
  emit(event: StreamEvent) {
    this.dispatchEvent(
      new MessageEvent(event.type, { data: JSON.stringify(event), lastEventId: String(event.seq) }),
    )
  }
}
const base: Approval = {
  id: 'a1',
  origin: 'score-run',
  phase: 'human_pending',
  status: 'pending',
  actionable: true,
  linkedTo: null,
  agentId: 'builder',
  title: 'May I install ws?',
  command: 'pnpm add ws@8',
  cwd: null,
  description: 'Needs the websocket library',
  choices: ['once', 'session', 'always', 'deny'],
  createdAt: '2026-10-08T10:00:00.000Z',
  expiresAt: null,
  decision: null,
  delivery: 'none',
  blocking: null,
  refs: [],
}
let current: Approval[]
// Approvals beyond the list's first page: only reachable by id.
let older: Approval[]
let planHasRun = false
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>
const cleanups: (() => void)[] = []

function renderCard(approvalId = 'a1') {
  const queryClient = createQueryClient()
  const client = createStreamClient({ EventSourceImpl: Source })
  const queries = createStreamQueryRegistry(queryClient, client)
  cleanups.push(() => {
    queries.dispose()
    client.close()
    queryClient.clear()
  })
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <StreamContext value={{ client, queries }}>
          <ApprovalCard approvalId={approvalId} />
        </StreamContext>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}
function emitApproval(approval: Approval, seq: number) {
  act(() =>
    Source.current.emit({
      type: 'approval.updated',
      data: approval,
      seq,
      ts: '2026-10-08T10:00:00.000Z',
    } as StreamEvent),
  )
}
beforeEach(() => {
  current = [base]
  older = []
  planHasRun = false
  fetchMock = vi.fn(async (input) => {
    if (String(input).startsWith('/api/approvals?'))
      return new Response(JSON.stringify({ asOfSeq: 1, items: current, nextCursor: null }))
    if (String(input) === '/api/orchestrations')
      return new Response(
        JSON.stringify({
          asOfSeq: 1,
          items: planHasRun
            ? [
                {
                  id: 'orch-plan',
                  title: 'Plan',
                  status: 'running',
                  pauseReason: null,
                  leadAgentId: 'lead',
                  roomId: 'room 1',
                  briefId: 'brief 1',
                  gatePolicy: 'every-step',
                  revision: 1,
                  ownership: 'owned',
                  steps: { total: 1, active: 1, succeeded: 0, failed: 0 },
                  leadTurnsUsed: 0,
                  maxLeadTurns: 20,
                  needsYou: [],
                  createdAt: '2026-10-08T10:00:00.000Z',
                  updatedAt: '2026-10-08T10:01:00.000Z',
                  endedAt: null,
                },
              ]
            : [],
        }),
      )
    if (String(input) === '/api/workflow-runs')
      return new Response(JSON.stringify({ asOfSeq: 1, items: [] }))
    const byId = /^\/api\/approvals\/([^/?]+)$/.exec(String(input))
    if (byId) {
      const found = older.find((item) => item.id === byId[1])
      return found
        ? new Response(JSON.stringify(found))
        : new Response(
            JSON.stringify({ error: { code: 'not_found', message: 'Unknown approval' } }),
            {
              status: 404,
            },
          )
    }
    return new Response(JSON.stringify({ ...base, delivery: 'intent' }), { status: 202 })
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  cleanups.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})

test('an actionable approval shows its details and posts the chosen decision with an idempotency key', async () => {
  renderCard()
  await screen.findByText('May I install ws?')
  expect(screen.getByText('pnpm add ws@8').tagName).toBe('CODE')
  expect(screen.getByText('Needs the websocket library')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  await screen.findByText('Sending…')
  const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/decision'))!
  expect(String(call[0])).toBe('/api/approvals/a1/decision')
  expect(call[1]?.method).toBe('POST')
  expect(new Headers(call[1]?.headers).get('Idempotency-Key')).toBeTruthy()
  expect(JSON.parse(String(call[1]?.body))).toEqual({ choice: 'once' })
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  emitApproval(
    {
      ...base,
      phase: 'decided',
      status: 'approved',
      actionable: false,
      delivery: 'applied',
      decision: { choice: 'once', by: 'you', at: base.createdAt },
    },
    2,
  )
  // RT.U1-20: an allowed request leaves nothing behind in the chat (its record is in Activity).
  await waitFor(() => expect(screen.queryByText(/pnpm add ws@8|approved|allowed/i)).toBeNull())
})

test('deny and the More menu send their own choices', async () => {
  renderCard()
  await screen.findByText('May I install ws?')
  fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/decision'))).toBe(true),
  )
  expect(JSON.parse(String(fetchMock.mock.calls.at(-1)![1]?.body))).toEqual({ choice: 'deny' })
})

test('More offers session and always', async () => {
  renderCard()
  await screen.findByText('May I install ws?')
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Approve for this session' }))
  await screen.findByText('Sending…')
  expect(JSON.parse(String(fetchMock.mock.calls.at(-1)![1]?.body))).toEqual({ choice: 'session' })
})

test('only the offered choices render', async () => {
  current = [{ ...base, choices: ['once'] }]
  renderCard()
  await screen.findByText('May I install ws?')
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'More' })).toBeNull()
})

test('a rejected decision shows the error and keeps the buttons', async () => {
  fetchMock.mockImplementation(async (input) =>
    String(input).startsWith('/api/approvals?')
      ? new Response(JSON.stringify({ asOfSeq: 1, items: [base], nextCursor: null }))
      : new Response(JSON.stringify({ error: { code: 'conflict', message: 'Already answered' } }), {
          status: 409,
        }),
  )
  renderCard()
  await screen.findByText('May I install ws?')
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  await screen.findByText('Already answered')
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDefined()
})

// RT.U1-20: one line for a request nobody allowed, in the words of what happened; nothing for an allowed one.
const COMMAND = 'pnpm add ws@8'
const by = (who: 'you' | 'elsewhere' | 'guardian', choice: 'once' | 'session' | 'deny') => ({
  actionable: false,
  decision: { choice, by: who, at: base.createdAt },
})
test.each<[string, Partial<Approval>, string | null]>([
  [
    'not_pending delivery',
    { delivery: 'not_pending', actionable: false },
    `It was no longer waiting when you answered: builder, ${COMMAND}`,
  ],
  [
    'unknown delivery',
    { delivery: 'unknown', actionable: false },
    `Score doesn’t know whether an answer arrived: builder, ${COMMAND}`,
  ],
  ['delivering', { delivery: 'delivering', actionable: false }, 'Sending…'],
  ['intent', { delivery: 'intent', actionable: false }, 'Sending…'],
  [
    'applied deny',
    { delivery: 'applied', status: 'denied', ...by('you', 'deny') },
    `You didn’t allow builder: ${COMMAND}`,
  ],
  ['applied session', { delivery: 'applied', ...by('you', 'session') }, null],
  ['decided elsewhere', { status: 'approved', ...by('elsewhere', 'once') }, null],
  [
    'guardian',
    { status: 'denied', ...by('guardian', 'deny') },
    `Guardian didn’t allow builder: ${COMMAND}`,
  ],
  [
    'expired',
    { actionable: false, status: 'expired' },
    `Nobody answered in time: builder, ${COMMAND}`,
  ],
  [
    'stopped',
    { actionable: false, status: 'withdrawn', closedReason: 'stopped' },
    `The agent was stopped before an answer: builder, ${COMMAND}`,
  ],
  [
    'withdrawn',
    { actionable: false, status: 'withdrawn' },
    `It ended without an answer: builder, ${COMMAND}`,
  ],
])('delivery and outcome text: %s', async (_name, patch, text) => {
  current = [{ ...base, ...patch }]
  renderCard()
  await waitFor(() => expect(screen.queryByText('Loading approval…')).toBeNull())
  const line = document.querySelector('.bold-request-note > summary, .chat-approval-outcome')
  expect(line?.textContent ?? null).toBe(text)
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
})

test('a failed delivery that can be retried offers the buttons again', async () => {
  current = [{ ...base, delivery: 'failed' }]
  renderCard()
  await screen.findByText('Couldn’t deliver your answer. Try again.')
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDefined()
})

test('non-actionable approvals explain where to answer', async () => {
  current = [
    { ...base, id: 'g', origin: 'gateway', actionable: false },
    {
      ...base,
      id: 'k',
      origin: 'kanban',
      actionable: false,
      choices: [],
      refs: [{ kind: 'task', taskId: 'task-1' }],
    },
  ]
  renderCard('g')
  await screen.findByText('Answer it in the chat app the agent asked in.')
  cleanup()
  renderCard('k')
  await screen.findByText('Answer this in Hermes where the task was created.')
  expect(screen.queryByRole('link', { name: 'Open the task' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
})

test('an unknown approval says so', async () => {
  renderCard('missing')
  await screen.findByText('This approval is no longer available.')
})

test('an approval this tab is too old to read says how to see it', async () => {
  older = [{ ...base, id: 'old1', origin: 'later' as Approval['origin'] }]
  renderCard('old1')
  await screen.findByText('This approval can’t be shown here. Reload to see it.')
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
})

test('an approval outside the list is read by id and follows approval.updated', async () => {
  older = [{ ...base, id: 'old1', title: 'May I delete the cache?' }]
  renderCard('old1')
  await screen.findByText('May I delete the cache?')
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDefined()
  expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/approvals/old1')).toBe(true)
  emitApproval(
    {
      ...base,
      id: 'old1',
      phase: 'decided',
      status: 'approved',
      actionable: false,
      delivery: 'applied',
      decision: { choice: 'once', by: 'you', at: base.createdAt },
    },
    2,
  )
  // RT.U1-20: an allowed request leaves nothing behind in the chat (its record is in Activity).
  await waitFor(() => expect(screen.queryByText(/pnpm add ws@8|approved|allowed/i)).toBeNull())
})

test('outcome is null while an approval is open', () => {
  expect(approvalOutcome(base)).toBeNull()
})

const agent: AgentSummary = {
  id: 'builder',
  name: 'Builder',
  role: 'Builds',
  style: { color: '#19C39A', shape: 'triangle' },
  status: 'idle',
  activity: null,
  model: null,
  served: true,
}
const t = (minute: number) => new Date(Date.UTC(2026, 9, 8, 10, minute)).toISOString()
const plan: Extract<MessagePart, { kind: 'plan' }> = {
  kind: 'plan',
  briefId: 'brief 1',
  lanes: [
    {
      agentId: 'builder',
      blocks: ['done', 'working', 'planned', 'waiting'].map((state, index) => ({
        id: `b-${state}`,
        label: `Block ${state}`,
        state: state as 'done',
        start: t(index * 20),
        end: state === 'working' ? null : t(index * 20 + 10),
        taskId: null,
        runId: null,
        kind: 'task' as const,
      })),
    },
    { agentId: 'ghost', blocks: [] },
  ],
}

function renderPlan(withRun = true) {
  const queryClient = createQueryClient()
  planHasRun = withRun
  const client = createStreamClient({ EventSourceImpl: Source })
  const queries = createStreamQueryRegistry(queryClient, client)
  cleanups.push(() => {
    queries.dispose()
    client.close()
    queryClient.clear()
  })
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <StreamContext value={{ client, queries }}>
          <PlanCard part={plan} agents={[agent]} roomId="room 1" messageId="m 1" />
        </StreamContext>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

test('Start plan posts to the plan/start endpoint, reports failure with a retry, then the result', async () => {
  const fallback = fetchMock.getMockImplementation()!
  let attempts = 0
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).endsWith('/plan/start')) {
      attempts += 1
      return attempts === 1
        ? new Response(
            JSON.stringify({ error: { code: 'upstream_failed', message: 'Kanban is down.' } }),
            { status: 502 },
          )
        : new Response(JSON.stringify({ briefId: 'brief 1', taskIds: ['t1', 't2'] }))
    }
    return fallback(input, init)
  })
  renderPlan(false)
  fireEvent.click(screen.getByRole('button', { name: 'Start plan' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Kanban is down.')
  fireEvent.click(screen.getByRole('button', { name: 'Try starting again' }))
  expect((await screen.findByRole('status')).textContent).toContain('2 tasks created')
  const [first] = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/plan/start'))!
  expect(first).toBe('/api/rooms/room%201/messages/m%201/plan/start')
  expect(
    fetchMock.mock.calls.find(([url]) => String(url).endsWith('/plan/start'))![1]?.method,
  ).toBe('POST')
})

test('the plan card renders each block state on a shared axis and links to the run', async () => {
  renderPlan()
  for (const state of ['done', 'working', 'planned', 'waiting']) {
    const block = screen.getByTitle(new RegExp(`Block ${state}`))
    expect(block.className).toContain(`chat-plan-block--${state}`)
  }
  expect(screen.getByText('Builder')).toBeDefined()
  expect(screen.getByText('ghost')).toBeDefined()
  expect((await screen.findByRole('link', { name: 'Open the run' })).getAttribute('href')).toBe(
    '/runs/brief%201',
  )
  const axis = planAxis(plan.lanes)!
  expect(axis.get('b-done')!.left).toBe(0)
  expect(axis.get('b-planned')!.left).toBeGreaterThan(axis.get('b-working')!.left)
  expect(planAxis([{ agentId: 'builder', blocks: [] }])).toBeNull()
})

test('the plan card has no run link when no orchestration or workflow run owns the brief', () => {
  renderPlan(false)
  expect(
    fetchMock.mock.calls.some(
      ([url]) => String(url) === '/api/orchestrations' || String(url) === '/api/workflow-runs',
    ),
  ).toBe(true)
  expect(screen.queryByRole('link', { name: 'Open the run' })).toBeNull()
})
