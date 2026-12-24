import type { DatabaseSync } from 'node:sqlite'
import type { MessagePart } from '@score/contract'
import { createJob, updateJob } from '../../domain/exchanges/store.ts'
import { completeRunMessage, reserveMessageRun } from '../../domain/message-runs.ts'
import { storeMessage } from '../../domain/rooms.ts'
import type { MediaStore } from '../../media/store.ts'
import { iso, markJobRead, pendingTurn, startTurn, storeText } from '../team-seed-helpers.ts'
import { storeSteps, type SampleStep } from './sample-steps.ts'

export interface Topic {
  roomId: string
  jobId: string
  key: string
  /** The time of the next message; every message moves it on. */
  clock: number
}

export function openTopic(
  sqlite: DatabaseSync,
  roomId: string,
  key: string,
  title: string,
  atMs: number,
): Topic {
  const { job } = createJob(sqlite, roomId, title, iso(atMs), {}, { allowBusy: true })
  return { roomId, jobId: job.id, key, clock: atMs }
}

const tick = (topic: Topic): string => iso((topic.clock += 20_000))

/** The person asks and the agent's turn starts, as a sent message does it. */
export function ask(
  sqlite: DatabaseSync,
  topic: Topic,
  agentId: string,
  text: string,
  { planFirst = false, status = 'running' } = {},
): { runId: string; messageId: string } {
  const messageId = `sample_${topic.key}_${topic.clock}`
  storeText(sqlite, {
    id: messageId,
    roomId: topic.roomId,
    jobId: topic.jobId,
    author: { kind: 'you' },
    text,
    at: tick(topic),
  })
  reserveMessageRun(
    sqlite,
    {
      parentMessageId: messageId,
      roomId: topic.roomId,
      agentId,
      chainId: messageId,
      hop: 0,
      input: text,
      agents: ['lead', 'builder', 'reviewer', 'designer'],
      planFirst,
    },
    iso(topic.clock),
  )
  const runId = `run_${messageId}`
  startTurn(sqlite, pendingTurn(sqlite, topic.jobId, agentId), agentId, runId, tick(topic), status)
  return { runId, messageId }
}

export function finish(
  sqlite: DatabaseSync,
  topic: Topic,
  runId: string,
  output: string,
  { status = 'completed', error }: { status?: string; error?: string } = {},
): void {
  const at = tick(topic)
  sqlite
    .prepare(
      "UPDATE runs SET runtime = 'score', status = ?, ended_at = ?, updated_at = ? WHERE id = ?",
    )
    .run(status, at, at, runId)
  completeRunMessage(sqlite, runId, at, {
    output,
    status,
    reply: output,
    // A long answer stays whole, as one of Score's own agents gives it.
    mayBeCut: true,
    ...(error ? { error } : {}),
  })
}

/** One question and its whole answer. */
export function answer(
  sqlite: DatabaseSync,
  topic: Topic,
  agentId: string,
  question: string,
  output: string,
  options: {
    steps?: readonly SampleStep[]
    status?: string
    error?: string
    planFirst?: boolean
  } = {},
): string {
  const { runId } = ask(sqlite, topic, agentId, question, { planFirst: options.planFirst ?? false })
  if (options.steps) storeSteps(sqlite, runId, options.steps, iso(topic.clock))
  finish(sqlite, topic, runId, output, options)
  return runId
}

/** Files an agent hands over: a message of its own, as the drafts of a job are. */
export function handOver(
  sqlite: DatabaseSync,
  media: MediaStore,
  topic: Topic,
  agentId: string,
  parts: MessagePart[],
): string {
  const at = tick(topic)
  const id = `sample_${topic.key}_files_${topic.clock}`
  // As a sent message does it: an upload a message holds is never swept.
  media.retain(
    sqlite,
    parts.flatMap((part) => (part.kind === 'document' ? [part.mediaId] : [])),
    at,
  )
  storeMessage(
    sqlite,
    {
      id,
      roomId: topic.roomId,
      author: { kind: 'agent', agentId },
      to: [],
      parts,
      createdAt: at,
      streaming: false,
      refs: [],
      jobId: topic.jobId,
    },
    at,
  )
  return id
}

export function closeTopic(sqlite: DatabaseSync, topic: Topic): void {
  updateJob(sqlite, topic.jobId, { state: 'done' }, iso(topic.clock))
  markJobRead(sqlite, topic.jobId)
}
