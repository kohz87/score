import type { AgentSummary, Message, MessagePart } from '@score/contract'
import { useMemo } from 'react'
import { ApprovalCard } from './ApprovalCard.tsx'
import { DocumentChip, WorkspaceChip } from './DocumentChips.tsx'
import { NamedFile } from './FileLink.tsx'
import { Markdown, type WorkspaceLinkContext } from './Markdown.tsx'
import { useRoomFiles } from './message-files.ts'
import { TypedPlaceContext, useTypedPlace } from './typed-code.ts'
import { CodeFoldContext } from './use-code-fold.ts'
import { PlanCard } from './PlanCard.tsx'
import { SummaryCard } from './SummaryCard.tsx'
import { ToolCard } from './MessageToolCard.tsx'
import type { Expansion, ToolPart } from './message-item-types.ts'
import type { StepPlace } from './step-model.ts'
import { isNotProcessedNotice, MODEL_DIDNT_ANSWER, runEnding } from './stall.ts'

// A part keeps its component state (an open card, a code block's "Copied") when the final parts arrive with another kind
// inserted before it, which a plain index key would remount: key by kind and its position among parts of that kind.
export function partKey(parts: MessagePart[], index: number) {
  const kind = parts[index]!.kind
  let ordinal = 0
  for (let i = 0; i < index; i++) if (parts[i]!.kind === kind) ordinal++
  return `${kind}-${ordinal}`
}

/** A thought is over once anything follows it, a card that waits for the person included. */
function Thinking({ text, streaming }: { text: string; streaming: boolean }) {
  return (
    <details className="chat-card chat-thinking">
      <summary>{streaming ? 'Thinking…' : 'Thought process'}</summary>
      <p>{text}</p>
    </details>
  )
}

export function Part({
  part,
  agents,
  message,
  expansion,
  authorName,
  readOnly,
  nested,
  bold,
  previous,
  approvalPointerIds,
  place,
}: {
  part: MessagePart
  nested: ToolPart[]
  place?: StepPlace | undefined
  /** The message is of an earlier version of the chat. */
  previous: boolean
  approvalPointerIds?: ReadonlySet<string> | undefined
  agents: AgentSummary[]
  message: Message
  expansion: Expansion
  authorName: string
  readOnly: boolean
  bold: boolean
}) {
  const files = useRoomFiles()
  const jobId = message.jobId ?? null
  const typed = useTypedPlace(message, part, authorName)
  const index = message.parts.indexOf(part)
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
          <TypedPlaceContext value={typed}>
            <CodeFoldContext value={codeAt}>
              <Markdown
                text={part.text}
                streaming={message.streaming}
                workspace={{
                  agentId: message.author.kind === 'agent' ? message.author.agentId : null,
                  agentIds: agents.map((agent) => agent.id),
                  ...open,
                }}
              />
            </CodeFoldContext>
          </TypedPlaceContext>
        </>
      )
    case 'tool':
      return (
        <ToolCard
          part={part}
          expansion={expansion}
          live={message.streaming}
          nested={nested}
          place={place}
          agent={
            message.author.kind === 'agent'
              ? agents.find((item) => item.id === (message.author as { agentId: string }).agentId)
              : undefined
          }
        />
      )
    case 'thinking':
      return (
        <Thinking text={part.text} streaming={message.streaming && message.parts.at(-1) === part} />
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
    case 'image':
      return (
        <img
          className="chat-image"
          src={`/api/media/${encodeURIComponent(part.mediaId)}`}
          alt="Attached image"
          loading="lazy"
        />
      )
    case 'document':
      return <DocumentChip part={part} panelLink={files?.partLink(message, part, previous)} />
    case 'workspace':
      return <WorkspaceChip part={part} panelLink={files?.partLink(message, part, previous)} />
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
    case 'plan':
      return <PlanCard part={part} agents={agents} roomId={message.roomId} messageId={message.id} />
  }
}
