import { fireEvent, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import {
  agents,
  disposeRoomTest,
  jsonResponse,
  makeJob,
  mockFetch,
  renderInRoom,
} from './room-test-utils.tsx'
import { ContextBar } from './ContextBar.tsx'
import { codingQuota, codingRecord, NOW } from '../quota/quota-test-data.ts'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

const emptySession: {
  window: number | null
  used: number | null
  measuredAt: string | null
  model: string | null
  source: null
  parts: null
  autoCompactAt: number | null
  compactions: number
  asOfSeq: number
} = {
  window: null,
  used: null,
  measuredAt: null,
  model: null,
  source: null,
  parts: null,
  autoCompactAt: null,
  compactions: 0,
  asOfSeq: 0,
}

/** The agent read gives the model; the session read (per session id) gives the meter. */
function stubContext(body: unknown, sessions: Record<string, Partial<typeof emptySession>> = {}) {
  const fetchMock = mockFetch((url) => {
    const path = new URL(url, 'http://x').pathname
    if (path === '/api/agents/lead/context') return jsonResponse(body)
    const session = /^\/api\/agents\/lead\/sessions\/([^/]+)\/context$/.exec(path)
    if (session)
      return jsonResponse({ ...emptySession, ...sessions[decodeURIComponent(session[1]!)] })
    return jsonResponse({}, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const bar = () => screen.getByLabelText('Where this message goes')

test('names who the message goes to, the owner mark and the topic', async () => {
  stubContext({ model: null, tokens: null, costUsd: null, contextLength: null })
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="lead"
      agents={agents}
      ownerId="lead"
      topic={makeJob({ title: 'Activity feed' })}
    />,
  )
  expect(bar().textContent).toContain('To lead (owner) · in Activity feed')
})

test('one job per chat: with showTopic off the bar names no job, but the meter still reads that job’s session', () => {
  stubContext({ model: null, tokens: null, costUsd: null, contextLength: null })
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="lead"
      agents={agents}
      ownerId="lead"
      topic={makeJob({ title: 'Activity feed' })}
      showTopic={false}
    />,
  )
  expect(bar().textContent).toContain('To lead (owner)')
  expect(bar().textContent).not.toContain(' in ')
  expect(bar().textContent).not.toContain('Activity feed')
})

test('explicit recipients replace the default, and the general conversation has no topic', () => {
  stubContext({ model: null, tokens: null, costUsd: null, contextLength: null })
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={['builder', 'reviewer']}
      subjectId="builder"
      agents={agents}
      ownerId="lead"
      topic={makeJob({ isDefault: true, title: 'General' })}
    />,
  )
  expect(bar().textContent).toContain('To builder, reviewer')
  expect(bar().textContent).not.toContain('(owner)')
  expect(bar().textContent).not.toContain(' in ')
})

test('the meter reads the session the message lands in: the room session for the general conversation', async () => {
  const fetchMock = stubContext(
    {
      model: 'agent-model',
      tokens: { input: 90_000, output: 0 },
      costUsd: 0,
      contextLength: 100_000,
    },
    { 'score-room-1-lead': { window: 100_000, used: 40_000, model: 'demo-model' } },
  )
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="lead"
      agents={agents}
      ownerId="lead"
      topic={undefined}
    />,
  )
  const meter = await screen.findByRole('button', { name: /^lead context: 40 % of/ })
  expect(meter.textContent).toContain('40%')
  expect(bar().textContent).toContain('lead · demo-model')
  // Never the agent's last session (which may be another chat's): 90% must not show.
  expect(bar().textContent).not.toContain('90%')
  expect(
    fetchMock.mock.calls.some(([url]) =>
      String(url).includes('sessions/score-room-1-lead/context'),
    ),
  ).toBe(true)
})

test("a topic's meter reads that topic's own session", async () => {
  stubContext(
    { model: 'agent-model', tokens: null, costUsd: null, contextLength: null },
    {
      'score-room-1-lead': { window: 100_000, used: 10_000 },
      'score-room-1-job-7-lead': { window: 200_000, used: 150_000 },
    },
  )
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="lead"
      agents={agents}
      ownerId="lead"
      topic={makeJob({ id: 'job-7', title: 'Release notes' })}
    />,
  )
  const meter = await screen.findByRole('button', { name: /^lead context: 75 % of/ })
  expect(meter.textContent).toContain('75%')
  // A session that has not run yet has no model: the agent's model is shown.
  expect(bar().textContent).toContain('lead · agent-model')
})

test('leaves out what the read does not give instead of inventing it', async () => {
  const fetchMock = stubContext({ model: null, tokens: null, costUsd: null, contextLength: null })
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="lead"
      agents={agents}
      ownerId="lead"
      topic={undefined}
    />,
  )
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
  expect(screen.queryByRole('button', { name: /context:/ })).toBeNull()
  expect(bar().textContent).not.toContain('Model')
})

test('the general conversation has the room’s own subagent control when no other job is current', async () => {
  stubContext({ model: null, tokens: null, costUsd: null, contextLength: null })
  const general = makeJob({
    id: 'job-general',
    isDefault: true,
    title: 'General',
    subagents: { enabled: true, maxConcurrent: null, maxTotal: 20, used: 0 },
  })
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="lead"
      agents={agents}
      ownerId="lead"
      topic={general}
      subagentJob={general}
    />,
  )
  expect(await screen.findByRole('button', { name: 'Subagents: on' })).toBeTruthy()
})

test('no subagent control for the general conversation without the room’s own job', () => {
  stubContext({ model: null, tokens: null, costUsd: null, contextLength: null })
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="lead"
      agents={agents}
      ownerId="lead"
      topic={makeJob({ isDefault: true, title: 'General' })}
    />,
  )
  expect(screen.queryByRole('button', { name: /^Subagents:/ })).toBeNull()
})

test('with nobody to address it says so', () => {
  stubContext({})
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId={null}
      agents={agents}
      ownerId={null}
      topic={undefined}
    />,
  )
  expect(bar().textContent).toContain('To nobody yet')
})

const codingBuilder = {
  ...agents[1]!,
  model: { id: 'claude-sonnet-5-5', label: 'Claude Sonnet' },
  runtime: 'claude-code' as const,
}

function stubCodingBar() {
  const fetchMock = mockFetch((url) => {
    const path = new URL(url, 'http://x').pathname
    if (path === '/api/agents/builder/context')
      return jsonResponse({ model: null, tokens: null, costUsd: null, contextLength: null })
    if (/^\/api\/agents\/builder\/sessions\/[^/]+\/context$/.test(path))
      return jsonResponse({ ...emptySession, window: 100_000, used: 42_000 })
    if (path === '/api/coding-agents/builder/quota') return jsonResponse({ quota: codingQuota() })
    if (path === '/api/coding-agents') return jsonResponse({ items: [codingRecord()] })
    if (path.endsWith('/efforts')) return jsonResponse({ asOfSeq: 0, items: [] })
    if (path.endsWith('/models')) return jsonResponse({ asOfSeq: 0, items: [] })
    return jsonResponse({}, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

test('a coding agent’s direct footer carries its quota pill, and the pill opens Chat info', async () => {
  // The fixture's windows reset on Oct 16: the clock is the fixture's, so they are still ahead (3.38.1).
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  stubCodingBar()
  const onChatInfo = vi.fn()
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="builder"
      agents={[codingBuilder]}
      ownerId={null}
      topic={undefined}
      roomKind="direct"
      onChatInfo={onChatInfo}
    />,
  )
  const pill = await screen.findByRole('button', { name: /Claude plan quota/ })
  await screen.findByRole('button', { name: /^builder context: 42 % of/ })
  expect(bar().textContent).toContain('62% left')
  expect(bar().textContent).toContain('5 h')
  expect(bar().textContent).toContain('80%')
  expect(bar().textContent).toContain('week')
  fireEvent.click(pill)
  expect(onChatInfo).toHaveBeenCalledOnce()
})

test('the quota pill belongs to a direct chat only, and a Hermes chat never gets one', async () => {
  stubCodingBar()
  const view = renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="builder"
      agents={[codingBuilder]}
      ownerId={null}
      topic={undefined}
      roomKind="group"
    />,
  )
  await screen.findByRole('button', { name: /^builder context: 42 % of/ })
  expect(screen.queryByRole('button', { name: /quota/i })).toBeNull()
  view.unmount()

  stubContext({ model: null, tokens: null, costUsd: null, contextLength: null })
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="lead"
      agents={agents}
      ownerId="lead"
      topic={undefined}
      roomKind="direct"
    />,
  )
  expect(screen.queryByRole('button', { name: /quota/i })).toBeNull()
})

function Harness() {
  const [signal, setSignal] = useState(0)
  return (
    <>
      <button type="button" onClick={() => setSignal((value) => value + 1)}>
        bump
      </button>
      <ContextBar
        roomId="room-1"
        to={[]}
        subjectId="lead"
        agents={agents}
        ownerId="lead"
        topic={makeJob({ id: 'job-7' })}
        compactSignal={signal}
        compactSubject="lead"
      />
    </>
  )
}

test('/compress (the signal) opens the meter on its compaction confirmation for the topic session', async () => {
  stubContext(
    { model: null, tokens: null, costUsd: null, contextLength: null },
    { 'score-room-1-job-7-lead': { window: 100_000, used: 50_000 } },
  )
  renderInRoom(<Harness />)
  await screen.findByRole('button', { name: /^lead context: 50 % of/ })
  fireEvent.click(screen.getByRole('button', { name: 'bump' }))
  expect(await screen.findByRole('dialog', { name: 'lead context details' })).toBeTruthy()
  expect(screen.getAllByRole('button', { name: /Compact/ }).length).toBeGreaterThan(0)
})

// The line stays one line: the hint is only worth its width once the window is filling.
test.each([
  [142_000, 200_000, true],
  [140_000, 200_000, false],
  [null, 200_000, false],
  [142_000, null, false],
])('the /compress hint with %s of %s used: shown %s', async (used, window, shown) => {
  stubContext(
    { model: null, tokens: null, costUsd: null, contextLength: null },
    { 'score-room-1-lead': { used, window, model: 'model-a' } },
  )
  renderInRoom(
    <ContextBar
      roomId="room-1"
      to={[]}
      subjectId="lead"
      agents={agents}
      ownerId="lead"
      topic={makeJob({ isDefault: true })}
    />,
  )
  // The session's model arrives with the figures, so the read is in before the hint is judged.
  await screen.findByText('model-a')
  expect(Boolean(screen.queryByText('/compress'))).toBe(shown)
})
