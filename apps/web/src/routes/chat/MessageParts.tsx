import type { AgentSummary, Message, MessagePart } from '@score/contract'
import { Fragment, useContext, useMemo } from 'react'
import { isCodingProgram } from '../../bold/agent-page/engine-sections.ts'
import { WithinRepliesContext } from '../../bold/context/shortenings.ts'
import { GoalCard } from '../../bold/goal/GoalCard.tsx'
import { GoalNote } from '../../bold/goal/GoalNote.tsx'
import { withoutGoalBlocks } from '../../bold/goal/goal-words.ts'
import { ApprovalCard } from './ApprovalCard.tsx'
import { CodeAbout } from './CodeAbout.tsx'
import { cutPlaces } from './cut-text.ts'
import { DocumentChip, WorkspaceChip } from './DocumentChips.tsx'
import { NamedFile } from './FileLink.tsx'
import { nameIn } from './hand-off-words.ts'
import { HandedOn } from './HandedOn.tsx'
import { Markdown, type WorkspaceLinkContext } from './Markdown.tsx'
import { PressPicture } from './LargePicture.tsx'
import { MessagePlaceContext, useRoomFiles } from './message-files.ts'
import { TypedPlaceContext, useTypedPlace } from './typed-code.ts'
import { CodeFoldContext } from './use-code-fold.ts'
import { NotInRoomLine } from './NotInRoomLine.tsx'
import { PlanCard } from './PlanCard.tsx'
import { SummaryCard } from './SummaryCard.tsx'
import { ToolCard } from './MessageToolCard.tsx'
import type { ToolPart } from './message-item-types.ts'
import { mayRun } from './step-model.ts'
import { isLists } from './own-lists.ts'
import { EarlierLists, Thought } from './Thought.tsx'
import { isNotProcessedNotice, MODEL_DIDNT_ANSWER, runEnding } from './stall.ts'

// A part keeps its component state (an open card, a code block's "Copied") when the final parts arrive with another kind
// inserted before it, which a plain index key would remount: key by kind and its position among parts of that kind.
export function partKey(parts: MessagePart[], index: number) {
  const part = parts[index]!
  // The line of the earlier lists comes in between, and takes no thought's place.
  if (isLists(part)) return 'lists'
  const { kind } = part
  let ordinal = 0
  for (let i = 0; i < index; i++) if (parts[i]!.kind === kind && !isLists(parts[i]!)) ordinal++
  return `${kind}-${ordinal}`
}

export function Part({
  part,
  agents,
  message,
  authorName,
  readOnly,
  nested,
  bold,
  previous,
  approvalPointerIds,
}: {
  part: MessagePart
  nested: ToolPart[]
  /** The message is of an earlier version of the chat. */
  previous: boolean
  approvalPointerIds?: ReadonlySet<string> | undefined
  agents: AgentSummary[]
  message: Message
  authorName: string
  readOnly: boolean
  bold: boolean
}) {
  const files = useRoomFiles()
  const folder = useContext(MessagePlaceContext)?.folder
  const jobId = message.jobId ?? null
  const typed = useTypedPlace(message, part, authorName)
  const index = message.parts.indexOf(part)
  // Null for a part that isn't the message's own; a thought or a step always is.
  const codeAt = index < 0 ? null : `${message.id}/${partKey(message.parts, index)}`
  // The same functions from one drawing to the next: a link that is new each time would lose the focus.
  const open = useMemo<Pick<WorkspaceLinkContext, 'linkFor' | 'prepare'>>(
    () =>
      files
        ? {
            linkFor: (target, search) => files.linkFor(jobId, target, search) ?? target.to,
            prepare: () => files.prepare(jobId),
          }
        : {},
    [files, jobId],
  )
  const { author } = message
  const by = author.kind === 'agent' ? agents.find(({ id }) => id === author.agentId) : undefined
  // Other agents hand on with tools; what looks like a block is only a text of theirs.
  const handsOn = author.kind === 'agent' && (!by || isCodingProgram(by))
  const lines = useContext(WithinRepliesContext).get(message.id)
  const said = (text: string, after: boolean, at = codeAt) => (
    <CodeFoldContext value={after && at ? `${at}/after` : at}>
      <Markdown
        text={text}
        streaming={message.streaming}
        workspace={{
          agentId: author.kind === 'agent' ? author.agentId : null,
          agentIds: agents.map((agent) => agent.id),
          folder,
          ...open,
        }}
        pictures={
          author.kind === 'agent'
            ? { agentId: author.agentId, agentName: authorName, folder }
            : undefined
        }
      />
    </CodeFoldContext>
  )
  const words = (text: string, at = codeAt) =>
    handsOn ? (
      <HandedOn
        text={withoutGoalBlocks(text)}
        streaming={message.streaming}
        over={message.parts.some((item) => item.kind === 'text' && runEnding(item.text))}
        at={at ?? message.id}
        nameOf={nameIn(agents)}
      >
        {(shown, after) => said(shown, after, at)}
      </HandedOn>
    ) : (
      said(author.kind === 'agent' ? withoutGoalBlocks(text) : text, false, at)
    )
  /** The words of a reply, cut where a line stands within them. */
  const withLines = (its: Extract<MessagePart, { kind: 'text' }>) => {
    const last = message.parts.findLast((item) => item.kind === 'text' && !runEnding(item.text))
    if (!lines || its !== last) return words(its.text)
    const places = cutPlaces(
      its.text,
      lines.map(({ at }) => at),
    )
    const until = [...places, its.text.length]
    return until.map((end, index) => {
      const text = its.text.slice(until[index - 1] ?? 0, end)
      return (
        <Fragment key={index}>
          {text.trim() && words(text, index > 0 && codeAt ? `${codeAt}/cut-${index}` : codeAt)}
          {lines[index]?.node}
        </Fragment>
      )
    })
  }
  switch (part.kind) {
    case 'summary':
      return (
        <SummaryCard part={part} message={message} authorName={authorName} readOnly={readOnly} />
      )
    case 'text':
      if (!message.streaming && message.author.kind === 'agent' && isNotProcessedNotice(part.text))
        return (
          <p className="chat-model-failed" role="status">
            {MODEL_DIDNT_ANSWER}
          </p>
        )
      if (
        !message.streaming &&
        message.author.kind === 'agent' &&
        runEnding(part.text) &&
        message.parts.findLast((item) => item.kind === 'text') === part
      )
        // Score's words about the run, not the agent's: they don't look like the reply.
        return (
          <p className={`chat-run-ending chat-run-ending--${runEnding(part.text)}`} role="note">
            {part.text}
          </p>
        )
      return (
        <>
          {part.via === 'mcp' && <span className="chat-via-mcp">via MCP</span>}
          <TypedPlaceContext value={typed}>{withLines(part)}</TypedPlaceContext>
        </>
      )
    case 'tool':
      return (
        <ToolCard
          part={part}
          at={codeAt!}
          live={mayRun(message)}
          nested={nested}
          nameOf={nameIn(agents)}
          agent={by}
        />
      )
    case 'thinking':
      if (isLists(part)) return <EarlierLists at={codeAt!} part={part} />
      return (
        <Thought
          at={codeAt!}
          text={part.text}
          thinking={message.streaming && message.parts.at(-1) === part}
        />
      )
    case 'tools':
      return <div className="chat-compact chat-tools">{part.summary}</div>
    case 'file':
      return (
        <div className="chat-compact chat-file">
          <code>
            <NamedFile text={part.path} sure>
              {part.path}
            </NamedFile>
          </code>
          <span className="chat-added">+{part.added}</span>
          <span className="chat-removed">−{part.removed}</span>
        </div>
      )
    case 'image': {
      const all = message.parts.filter((one) => one.kind === 'image')
      const which = all.length > 1 ? ` ${all.indexOf(part) + 1} of ${all.length}` : ''
      return (
        <PressPicture
          src={`/api/media/${encodeURIComponent(part.mediaId)}`}
          alt={`Attached image${which}`}
          label={`Open the attached image${which}`}
          picture="chat-image"
          gone={<p className="chat-md-image">Score no longer keeps this picture.</p>}
        />
      )
    }
    case 'document':
      return (
        <DocumentChip part={part} panelLink={files?.partLink(message, part, previous, folder)} />
      )
    case 'workspace':
      return (
        <WorkspaceChip part={part} panelLink={files?.partLink(message, part, previous, folder)} />
      )
    case 'code':
      return <CodeAbout part={part} />
    case 'review':
      return (
        <div className={`chat-compact chat-review chat-review--${part.verdict}`}>
          {part.verdict === 'approved' ? 'Approved' : 'Changes requested'}
        </div>
      )
    case 'approval':
      // Its card follows in the conversation: a note here would only sit directly above it.
      if (approvalPointerIds?.has(part.approvalId)) return null
      return <ApprovalCard approvalId={part.approvalId} />
    case 'notice':
      if (part.code === 'not_in_room')
        return <NotInRoomLine {...{ part, message, agents, readOnly }} />
      return (
        <p className="chat-compact chat-notice" role="note">
          {part.text}
        </p>
      )
    case 'ref':
      return (
        <p className={`chat-compact chat-notice${bold ? ' bold-ref-chip' : ''}`} role="note">
          {bold ? 'Referring to' : 'Refers to'} “{part.title}”
        </p>
      )
    case 'shared':
      return (
        <blockquote className={`chat-compact${bold ? ' bold-shared-part' : ''}`}>
          <span className="chat-notice">
            Shared from a one-to-one{part.from.agentId ? ` with ${part.from.agentId}` : ''}
          </span>
          <CodeFoldContext value={codeAt}>
            <Markdown
              text={part.text}
              streaming={false}
              workspace={{
                agentId: part.from.agentId ?? null,
                agentIds: agents.map((agent) => agent.id),
                ...open,
              }}
            />
          </CodeFoldContext>
        </blockquote>
      )
    case 'goal':
      return <GoalCard goalId={part.goalId} agents={agents} readOnly={readOnly} />
    case 'goal_note':
      return <GoalNote goalId={part.goalId} round={part.round} />
    case 'plan':
      return <PlanCard part={part} agents={agents} roomId={message.roomId} messageId={message.id} />
  }
}
