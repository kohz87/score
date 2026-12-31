import type { AgentSummary, Job } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useAgentModel } from './agent-model-query.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { programOf } from '../context/program-of.ts'
import { offersCompact } from '../direct-only.ts'
import { ContextMeter } from '../../routes/chat/ContextMeter.tsx'
import type { CompactAsk } from '../../routes/chat/context-meter-types.ts'
import { fetchSessionContext, roomSessionId } from '../../routes/chat/room-actions.ts'
import { SubagentControl } from '../subagents/SubagentControl.tsx'
import { EffortControl, type RunEffort } from '../efforts/EffortControl.tsx'
import { chatEffortOf, useRoomEfforts } from '../efforts/effort-queries.ts'
import { chatModelOf, useRoomModels } from '../models/model-queries.ts'
import { useRunModel } from '../models/use-run-model.ts'
import { QuotaPill } from '../quota/QuotaPill.tsx'
import { isCodingRuntime } from '../../routes/team/quota-view.ts'
import { useTurnedOff } from '../../routes/team/turned-off.ts'

/** The session the next message goes to: the room's own for the general conversation, else the topic's own. */
export function topicSessionId(
  roomId: string,
  topic: Pick<Job, 'id' | 'isDefault'> | undefined,
  agentId: string,
): string {
  return !topic || topic.isDefault
    ? roomSessionId(roomId, agentId)
    : `score-${roomId}-${topic.id}-${agentId}`
}

/**
 * Around the composer (prototype): in the box's first row (`head`) who the message goes to, in which topic, and what
 * this chat sets for it (the "model · effort" tag, subagents); under the box the quiet facts: the agent and its model,
 * the context meter and, above 70% full, the /compress hint. Everything comes from reads that exist (the session's
 * `…/context`, the agent's model); a missing figure is left out rather than invented.
 */
export function ContextBar({
  roomId,
  to,
  subjectId,
  agents,
  ownerId,
  topic,
  subagentJob,
  showTopic = true,
  finishedReplies = 0,
  compactSignal,
  compactSubject = null,
  runEffort,
  roomKind = 'group',
  onChatInfo,
  head = null,
  toControl,
}: {
  head?: HTMLElement | null
  /** RT.U5-1, Home: chosen here, where the other chats only say who gets the message. */
  toControl?: ReactNode
  roomId: string
  to: string[]
  subjectId: string | null
  agents: AgentSummary[]
  ownerId: string | null
  topic: Job | undefined
  /** The room's own job (or the current one) for its subagent control when the message goes to no other job. */
  subagentJob?: Job
  /** Only a chat that holds several active jobs names which one the message goes to; with one job it is just the chat's. */
  showTopic?: boolean
  finishedReplies?: number
  /** `/compress` (from the composer): the meter opens its compaction confirmation for `compactSubject`. */
  compactSignal?: CompactAsk | null
  compactSubject?: string | null
  /** Runs `/effort` for an agent in this chat; without it the Effort control is not offered. */
  runEffort?: RunEffort
  /** Which kind of chat this is: the note `/model` says differs for a one-to-one. */
  roomKind?: 'direct' | 'group'
  /** A coding agent's quota pill opens this chat's Info. */
  onChatInfo?: (() => void) | undefined
}) {
  const subject = agents.find((agent) => agent.id === subjectId)
  // A turned-off engine (RT.E1) takes no turn: no quota pill and no effort or model control for it.
  const turnedOff = useTurnedOff(subject)
  const chatEffort = chatEffortOf(useRoomEfforts(roomId).items, subjectId ?? '')
  const chatModel = chatModelOf(useRoomModels(roomId).items, subjectId ?? '')
  const runModel = useRunModel(roomId, roomKind)
  // The meter reads the session this message lands in (3.22.0 review): the agent's last session may be another chat's.
  const sessionId = subjectId ? topicSessionId(roomId, topic, subjectId) : null
  const session = useQuery({
    queryKey: ['chat', 'context', 'bar', subjectId, sessionId],
    enabled: Boolean(subjectId && sessionId),
    staleTime: 15_000,
    refetchInterval: 30_000,
    queryFn: () => fetchSessionContext(subjectId!, sessionId!),
  }).data
  // The model is the agent's when this session has not run yet.
  const agentModel = useAgentModel(subjectId)
  const names = to
    .map((id) => agents.find((agent) => agent.id === id))
    .filter((agent): agent is AgentSummary => Boolean(agent))
  const model = chatModel?.model ?? session?.model ?? agentModel ?? null
  // The hint is for a window that is filling: the same rounded share the meter shows, above 70. Unknown says nothing.
  const canCompact = !subject || offersCompact(subject)
  const filling =
    canCompact &&
    !programOf(subject) &&
    Boolean(session?.window) &&
    Math.round((100 * (session?.used ?? 0)) / session!.window!) > 70
  const where = showTopic && topic && !topic.isDefault ? topic.title : null
  // The control belongs to the job the message goes to; a message to the general conversation uses the room's own job.
  const controlJob = topic && !topic.isDefault ? topic : subagentJob
  const whereLabel = 'Where this message goes'
  // Who gets the message and what this message's job sets for it: the box's first row when it has one (RT.U1-8).
  const who = (
    <>
      {toControl ?? (
        <span className="bold-context-to">
          To{' '}
          {names.length > 0 ? (
            names.map((agent, index) => (
              <strong key={agent.id}>
                {index > 0 && ', '}
                {agentDisplayName(agent)}
              </strong>
            ))
          ) : subject ? (
            <>
              <strong>{agentDisplayName(subject)}</strong>
              {subject.id === ownerId && ' (owner)'}
            </>
          ) : (
            <strong>nobody yet</strong>
          )}
          {where && (
            <>
              {' '}
              · in <strong>{where}</strong>
            </>
          )}
        </span>
      )}
      {subject && !turnedOff && (chatEffort || chatModel) && runEffort && (
        <EffortControl
          agent={subject}
          model={chatModel}
          current={chatEffort}
          runEffort={runEffort}
          runModel={runModel}
        />
      )}
      {controlJob?.subagents && (
        <SubagentControl
          job={controlJob}
          agentId={controlJob.activeAgents[0] ?? controlJob.holderAgentId ?? subjectId ?? ''}
        />
      )}
    </>
  )
  return (
    <div className="bold-context-bar" aria-label={head ? 'About this message' : whereLabel}>
      {head
        ? createPortal(
            <div className="bold-compose-who" role="group" aria-label={whereLabel}>
              {who}
            </div>,
            head,
          )
        : who}
      {subject && sessionId && (
        // The meter is the one the old thread and one-to-one used (its popover holds the breakdown and Compact);
        // the bar variant draws it as the mock-up's track.
        <ContextMeter
          variant="bar"
          roomId={roomId}
          agentId={subject.id}
          name={agentDisplayName(subject)}
          sessionId={sessionId}
          finishedReplies={finishedReplies}
          canCompact={canCompact}
          program={turnedOff ? undefined : programOf(subject)}
          confirmSignal={
            compactSubject === null || compactSubject === subject.id ? compactSignal : undefined
          }
        />
      )}
      {model && (
        <span className="bold-context-model">
          {subject ? `${agentDisplayName(subject)} · ` : 'Model '}
          <code>{model}</code>
        </span>
      )}
      {subject && !turnedOff && roomKind === 'direct' && isCodingRuntime(subject.runtime) && (
        <QuotaPill agent={subject} runtime={subject.runtime} onOpen={() => onChatInfo?.()} />
      )}
      {filling && (
        <span className="bold-context-hint">
          <code>/compress</code> when it fills up
        </span>
      )}
    </div>
  )
}
