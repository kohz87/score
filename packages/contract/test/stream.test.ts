import { describe, expect, expectTypeOf, test } from 'vitest'
import {
  ParsedStreamFrameSchema,
  StreamControlFrameSchema,
  StreamEventSchema,
  StreamHelloSchema,
  StreamResetSchema,
  parseStreamFrame,
} from '../src/index.ts'
import type { AgentSummary, StreamEvent } from '../src/index.ts'
import * as f from './fixtures.ts'
import { appDataChanged, appUpserted } from './schemas-cases-apps.ts'
import { codeThingChanged } from './schemas-cases-code.ts'
import { boardChanged, boardUpserted } from './schemas-cases-boards.ts'
import { workStatusChanged } from './schemas-cases-work-status.ts'

const eventData = {
  'system.status': f.system,
  'agent.updated': f.agent,
  'room.upserted': f.room,
  'room.pins.changed': { roomId: 'room-1' },
  'long-work.changed': {
    ...{ runId: 'run_1', state: 'working', now: 'Bash: pnpm test' },
    updatedAt: '2026-12-28T10:00:00.000Z',
  },
  'work-status.changed': workStatusChanged,
  'effort.changed': { roomId: 'room_1', agentId: 'builder', effort: 'high', reason: 'person' },
  'model.changed': {
    roomId: 'room_1',
    agentId: 'builder',
    model: 'example-large',
    label: 'deep',
    reason: 'person',
  },
  'subagents.changed': {
    jobId: 'job_1',
    roomId: 'room_1',
    subagents: { enabled: true, maxConcurrent: 2, maxTotal: 20, used: 1 },
  },
  'subagent.upserted': {
    id: 'child_1',
    jobId: 'job_1',
    agentId: 'lead',
    goal: 'Read the feed API',
    state: 'running',
    waitingOnYou: false,
    startedAt: '2026-11-09T10:00:00.000Z',
    endedAt: null,
    costUsd: null,
    tokens: null,
  },
  'job.deleted': { id: 'job_1', roomId: 'room-team' },
  'job.upserted': {
    id: 'job_1',
    roomId: 'room-1',
    title: 'Activity feed',
    state: 'working',
    holderAgentId: 'builder',
    isDefault: false,
    exchangeBudget: 8,
    jobTurnLimit: 40,
    unread: 2,
    activeAgents: ['builder'],
    lastMessageAt: '2026-10-24T00:00:00.000Z',
    messageCount: 4,
    summary: 'Get the activity feed streaming',
    source: null,
    reportBack: null,
    spendCapUsd: null,
    recipe: null,
    createdAt: '2026-10-24T00:00:00.000Z',
    updatedAt: '2026-10-24T00:00:00.000Z',
  },
  'exchange.upserted': {
    id: 'xch_1',
    jobId: 'job_1',
    roomId: 'room-1',
    kind: 'review',
    parentId: null,
    from: 'builder',
    to: 'reviewer',
    state: 'live',
    round: 2,
    turnsUsed: 3,
    budget: 8,
    outcome: null,
    endedReason: null,
    pause: null,
    queuedBehind: null,
    createdAt: '2026-10-24T00:00:00.000Z',
    updatedAt: '2026-10-24T00:00:00.000Z',
  },
  'room-project.upserted': f.roomProject,
  'message.created': f.message,
  'message.delta': f.delta,
  'message.completed': f.completed,
  'message.deleted': f.deleted,
  'message.updated': f.updated,
  'message.progressed': f.progressed,
  'room.version.created': f.roomVersion,
  'room.deleted': { id: 'room-1' },
  'session.compacted': {
    commandId: 'c1',
    agentId: 'builder',
    sessionId: 'score-room-1-builder',
    roomId: 'room-1',
    status: 'compacted',
    reason: null,
    keepRecent: 2,
    before: { messages: 40, tokens: 54000 },
    after: { messages: 8, tokens: 9000 },
    memoryNote: 'Memory/builder/2026/10/2026-10-16 Launch.md',
  },
  'knowledge.changed': f.knowledgeChanged,
  typing: f.typing,
  'approval.requested': f.approval,
  'approval.updated': f.approval,
  'question.requested': {
    id: 'q1',
    agentId: 'builder',
    runId: 'run_1',
    roomId: 'r1',
    jobId: null,
    question: 'Which branch?',
    options: [],
    multiSelect: false,
    status: 'pending' as const,
    answer: null,
    answeredBy: null,
    delivery: 'none' as const,
    createdAt: '2026-10-26T00:00:00.000Z',
    expiresAt: null,
    answeredAt: null,
  },
  'question.updated': {
    ...{
      id: 'q1',
      agentId: 'builder',
      runId: 'run_1',
      roomId: 'r1',
      jobId: null,
      question: 'Which branch?',
      options: [],
      multiSelect: false,
      status: 'pending' as const,
      answer: null,
      answeredBy: null,
      delivery: 'none' as const,
      createdAt: '2026-10-26T00:00:00.000Z',
      expiresAt: null,
      answeredAt: null,
    },
    status: 'answered' as const,
    answer: 'main',
    answeredBy: 'you' as const,
    delivery: 'applied' as const,
    answeredAt: '2026-10-26T00:01:00.000Z',
  },
  'task.upserted': f.task,
  'task.activity': f.taskActivity,
  'lane.upserted': f.laneUpserted,
  'handoff.created': f.handoffCreated,
  'brief.upserted': f.brief,
  'orchestration.upserted': f.orchestrationSummary,
  'workflow.run.upserted': f.workflowRunSummary,
  'orchestration.fence.updated': f.globalFence,
  'run.updated': f.run,
  'attempt.updated': f.attemptUpdated,
  'gap.recorded': f.gap,
  'log.line': f.log,
  'watch.frame': f.watch,
  'memory.saved': f.memory,
  'look.changed': f.lookChanged,
  'home.changed': { main: 'lead' },
  'goal.changed': { id: 'goal-1', roomId: 'room-1', jobId: 'job-1' },
  'board.changed': boardChanged,
  'board.upserted': boardUpserted,
  'app.upserted': appUpserted,
  'app.data.changed': appDataChanged,
  'code.command.updated': codeThingChanged,
  'code.ask.updated': codeThingChanged,
  'code.folder.changed': { folder: 'project:p1' },
  'line-comment.upserted': codeThingChanged,
  'connector.updated': { id: 'example' },
} satisfies { [Type in StreamEvent['type']]: Extract<StreamEvent, { type: Type }>['data'] }

describe.each(Object.entries(eventData))('%s', (type, data) => {
  const event = { seq: 7, ts: f.at, type, data }
  test('round-trips and parses as a durable event', () => {
    const json = JSON.parse(JSON.stringify(event))
    expect(StreamEventSchema.parse(json)).toEqual(event)
    expect(parseStreamFrame(json)).toEqual({ kind: 'event', event })
    expect(parseStreamFrame(JSON.stringify(event))).toEqual({ kind: 'event', event })
  })
  test('rejects invalid data for a known type', () => {
    expect(() => parseStreamFrame({ ...event, data: {} })).toThrow()
  })
  test('rejects a zero sequence', () => {
    expect(() => parseStreamFrame({ ...event, seq: 0 })).toThrow()
  })
})

test('event types narrow their payload types', () => {
  const event = StreamEventSchema.parse(f.event)
  if (event.type === 'agent.updated') {
    expectTypeOf(event.data).toEqualTypeOf<AgentSummary>()
  }
})

test.each([f.hello, f.reset])('parses $type as a control frame', (frame) => {
  expect(StreamControlFrameSchema.parse(frame)).toEqual(frame)
  expect(parseStreamFrame(frame)).toEqual({ kind: 'control', frame })
  expect(parseStreamFrame(JSON.stringify(frame))).toEqual({ kind: 'control', frame })
  expect(StreamEventSchema.safeParse(frame).success).toBe(false)
  expect(StreamEventSchema.safeParse({ ...frame, seq: 1, ts: f.at }).success).toBe(false)
  expect(StreamControlFrameSchema.safeParse({ ...frame, seq: 1 }).success).toBe(false)
  expect(() => parseStreamFrame({ ...frame, seq: 1 })).toThrow()
})

test.each([f.hello, f.reset])('accepts future fields on $type', (frame) => {
  const futureFrame = { ...frame, future: true, data: { ...frame.data, future: 'new field' } }
  expect(StreamControlFrameSchema.parse(futureFrame)).toEqual(frame)
  expect(parseStreamFrame(futureFrame)).toEqual({ kind: 'control', frame })
})

test.each(['pruned', 'epoch', 'future_cursor'])('accepts reset reason %s', (reason) => {
  const frame = { type: 'stream.reset', data: { reason } }
  expect(StreamResetSchema.parse(frame)).toEqual(frame)
})

test('hello accepts an empty log and rejects invalid head sequences', () => {
  expect(StreamHelloSchema.parse(f.hello).data.headSeq).toBe(0)
  for (const headSeq of [-1, 0.5]) {
    expect(
      StreamHelloSchema.safeParse({ ...f.hello, data: { ...f.hello.data, headSeq } }).success,
    ).toBe(false)
  }
})

test.each([-1, 0, 0.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid seq %s', (seq) => {
  expect(StreamEventSchema.safeParse({ ...f.event, seq }).success).toBe(false)
})

test('ignores unknown types without validating a future payload format', () => {
  for (const value of [
    { ...f.event, type: 'future.created' },
    { type: 'future.created', data: ['new format'] },
    { type: 'future.created' },
  ]) {
    expect(parseStreamFrame(value)).toEqual({ kind: 'unknown', type: 'future.created' })
    expect(parseStreamFrame(JSON.stringify(value))).toEqual({
      kind: 'unknown',
      type: 'future.created',
    })
  }
})

test.each([null, [], {}, { type: 3 }, 'not JSON'])('rejects malformed input %j', (value) => {
  expect(() => parseStreamFrame(value)).toThrow()
})

test('rejects invalid known control payloads', () => {
  expect(() => parseStreamFrame({ type: 'stream.hello', data: {} })).toThrow()
  expect(() => parseStreamFrame({ type: 'stream.reset', data: { reason: 'other' } })).toThrow()
})

test.each([
  { kind: 'event', event: f.event },
  { kind: 'control', frame: f.hello },
  { kind: 'control', frame: f.reset },
  { kind: 'unknown', type: 'future.created' },
])('round-trips the $kind parser result', (result) => {
  expect(ParsedStreamFrameSchema.parse(JSON.parse(JSON.stringify(result)))).toEqual(result)
})
