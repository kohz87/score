import { TO_TELEGRAM, type AgentSummary, type Message } from '@score/contract'
import { useMemo, type CSSProperties, type ReactNode } from 'react'
import { agentCan } from '../../bold/agent-page/engine-sections.ts'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { runtimeLabel } from '../../components/runtime-label.ts'
import { nestSubagentCalls } from '../../components/subagent.ts'
import { isCodingRuntime } from '../team/quota-view.ts'
import { agentTextColor } from './agent-text-color.ts'
import { MessageActions } from './MessageActions.tsx'
import { MessagePlaceContext, useMessagePlace } from './message-files.ts'
import { Part, partKey } from './MessageParts.tsx'
import { StopReply } from './MessageStopReply.tsx'
import type { ToolPart } from './message-item-types.ts'
import { ReplyStatus } from './ReplyStatus.tsx'
import { speedLine } from './speed-format.ts'
import { nameIn } from './hand-off-words.ts'
import { withNewestList } from './own-lists.ts'
import { StepRunView } from './StepRun.tsx'
import { stepRuns } from './step-model.ts'

/** The runs of a reply by the part each begins with. PLAN 8.7: a sub-agent's calls are drawn inside its Agent card. */
function workOf(message: Message) {
  const { parts } = message
  const tools = parts.filter((part): part is ToolPart => part.kind === 'tool')
  const { top, children } = nestSubagentCalls(tools)
  const inside = new Set(tools.filter((tool) => !top.includes(tool)))
  return {
    nested: (part: ToolPart) => (part.callId && children.get(part.callId)) || [],
    runAt: new Map(
      stepRuns(parts, inside, message.streaming, message.goesOn).map((run) => [
        run.members[0]!,
        { run, keys: run.members.map((index) => `${message.id}/${partKey(parts, index)}`) },
      ]),
    ),
  }
}

export function MessageItem({
  message,
  agents,
  readOnly = false,
  locked = false,
  bold = false,
  importedLabel,
  from,
  versionControl,
  approvalPointerIds,
  editor,
}: {
  message: Message
  agents: AgentSummary[]
  /** A message of a previous version (PLAN 5.33): greyed, no actions. */
  readOnly?: boolean
  /** In a chat that can only be read (its agent left): looks as usual, offers no change. */
  locked?: boolean
  /** The bold shell's presentation (PLAN 11.7): a shared part is labelled with the agent it came from. */
  bold?: boolean
  /** Where an imported copy came from ("Telegram"); such messages cannot be edited or retried. */
  importedLabel?: string | undefined
  /** Who a message is really from that stands under the person's name: the app of a trigger's call (RT.U3-16). */
  from?: string | undefined
  /** The `‹ 2 / 3 ›` control of an edited message (PLAN 5.35), shown in the action row. */
  versionControl?: ReactNode
  /** Pending approvals that live in the bold strip: their message part is a pointer, not a second decision card. */
  approvalPointerIds?: ReadonlySet<string>
  /** The message as a text box (RT.U1-19), in place of its words and its row. */
  editor?: ReactNode
}) {
  const here = useMessagePlace(message, agents)
  const imported = message.id.startsWith('import:')
  const author = message.author
  const agent =
    author.kind === 'agent' ? agents.find((item) => item.id === author.agentId) : undefined
  const program = isCodingRuntime(agent?.runtime) ? runtimeLabel(agent?.runtime) : null
  const you = author.kind === 'you' && from === undefined
  const shared = message.parts.find((part) => part.kind === 'shared')
  const sharedAgent =
    shared && shared.kind === 'shared'
      ? agents.find((item) => item.id === shared.from.agentId)
      : undefined
  const name =
    from ?? (author.kind === 'you' ? 'You' : (agent?.name ?? author.name ?? author.agentId))
  const shownName =
    bold && sharedAgent ? `${sharedAgent.name}, shared from a one-to-one with you` : name
  const shownGlyph = bold && sharedAgent ? sharedAgent : !you ? agent : undefined
  const sharedStyle =
    bold && sharedAgent
      ? ({ '--shared-color': sharedAgent.style.color } as CSSProperties)
      : undefined
  const showActions =
    !message.streaming &&
    !message.id.startsWith('pending-') &&
    !message.parts.some((part) => part.kind === 'summary')
  // Its words stand on the card, where they are written on.
  const goal = message.parts.some((part) => part.kind === 'goal')
  const nameOf = nameIn(agents)
  const shown = useMemo(
    () => (agent && agentCan(agent, 'stepsInAnswer') ? withNewestList(message) : message),
    [agent, message],
  )
  const work = useMemo(() => workOf(shown), [shown])
  const stepColor = shownGlyph?.style.color
  const writing = message.streaming && !you && !readOnly && !message.id.startsWith('pending-')
  // Quiet figures under a finished agent reply; nothing while it is still being written.
  const speed = !you && !message.streaming ? speedLine(message.speed) : null
  const toTelegram = message.parts.flatMap(
    (part) => (part.kind === 'text' && part.toTelegram) || [],
  )[0]
  const drawPart = (index: number) => {
    const part = shown.parts[index]!
    return (
      <Part
        key={partKey(shown.parts, index)}
        approvalPointerIds={approvalPointerIds}
        nested={part.kind === 'tool' ? work.nested(part) : []}
        part={part}
        agents={agents}
        message={shown}
        authorName={name}
        readOnly={readOnly || locked}
        previous={readOnly}
        bold={bold}
      />
    )
  }
  return (
    <article
      id={`message-${message.id}`}
      className={`chat-message${you ? ' chat-message--you' : ''}${goal ? ' chat-message--goal' : ''}${message.editedBy ? ' chat-message--edited' : ''}${readOnly ? ' chat-message--previous' : ''}${bold && sharedAgent ? ' bold-shared' : ''}${editor ? ' chat-message--editing' : ''}`}
      aria-label={`Message from ${shownName}`}
      tabIndex={-1}
      data-protected={bold && sharedAgent ? 'block' : undefined}
      style={sharedStyle}
    >
      {shownGlyph && <AgentGlyph agent={shownGlyph} size="sm" decorative />}
      <div className="chat-message-body">
        <div className="chat-message-meta">
          <strong style={shownGlyph && { color: agentTextColor(shownGlyph.style.color) }}>
            {shownName}
          </strong>
          <time dateTime={message.createdAt}>
            {new Date(message.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </time>
          {/* The server sets it on what came from there, and an agent's own text never has it. */}
          {author.kind === 'you' &&
            message.parts.some((part) => part.kind === 'text' && part.via === 'telegram') && (
              <span className="chat-from-telegram">
                {message.parts.some((part) => part.kind === 'text' && part.lostReply)
                  ? 'Telegram · answers a message Score no longer knows, so it came here'
                  : 'Telegram'}
              </span>
            )}
          {author.kind === 'agent' && toTelegram && (
            <span className="chat-to-telegram">{TO_TELEGRAM[toTelegram]}</span>
          )}
          {speed && (
            <span className="chat-speed" title={speed}>
              {speed}
            </span>
          )}
          {bold && message.model && author.kind === 'agent' && (
            <span className="bold-reply-model" title={message.model}>
              · {message.model}
            </span>
          )}
          {bold && message.effort && author.kind === 'agent' && (
            <span className="bold-reply-effort">· effort {message.effort}</span>
          )}
          {message.editedBy && <span className="chat-edited">edited</span>}
          {imported && importedLabel && (
            <span className="chat-imported-chip">from {importedLabel}</span>
          )}
        </div>
        {editor ?? (
          <div
            className="chat-message-parts"
            aria-live={message.streaming ? 'polite' : 'off'}
            aria-atomic="false"
            style={{ '--step-color': stepColor ?? 'var(--agent-unknown)' } as CSSProperties}
          >
            <MessagePlaceContext value={here}>
              {shown.parts.map((part, index) => {
                const run = work.runAt.get(index)
                if (run)
                  return (
                    <StepRunView
                      key={partKey(shown.parts, index)}
                      message={shown}
                      run={run.run}
                      keys={run.keys}
                      nested={work.nested}
                      name={shownName}
                      color={stepColor ? agentTextColor(stepColor) : 'inherit'}
                      agent={agent}
                      nameOf={nameOf}
                    >
                      {run.run.members.map(drawPart)}
                    </StepRunView>
                  )
                const drawn = part.kind === 'tool' || part.kind === 'thinking'
                return drawn || (goal && part.kind === 'text') ? null : drawPart(index)
              })}
            </MessagePlaceContext>
          </div>
        )}
        {writing && <ReplyStatus message={message} program={program} />}
        {message.goesOn && !message.streaming && (
          <p className="chat-goes-on" role="note">
            Goes on below.
          </p>
        )}
        {!readOnly && message.streaming && !you && !message.id.startsWith('pending-') && (
          <StopReply message={message} name={name} ofProgram={program !== null} />
        )}
        {!readOnly && message.editedBy && (
          <button
            type="button"
            className="chat-edited-link"
            onClick={() =>
              document
                .getElementById(`message-${message.editedBy}`)
                ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
            }
          >
            see the new version
          </button>
        )}
        {!editor && (versionControl || (!readOnly && !locked && showActions)) && (
          <div className="chat-message-foot">
            {versionControl}
            {!readOnly && !locked && showActions && (
              <MessageActions message={message} name={name} agents={agents} imported={imported} />
            )}
          </div>
        )}
      </div>
    </article>
  )
}
