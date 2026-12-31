import type { AgentSummary, Job, Message } from '@score/contract'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useStreamQuery } from '../../data/query-client.ts'
import './bold-thread.css'
import { type VersionView } from '../../routes/chat/versions.tsx'
import { authorName, BoldMessage, buildMessageNodes, retryableIds } from './BoldMessage.tsx'
import { holdsSeveralJobs } from './room-model.ts'
import { onlyRequests } from './approval-lines.ts'
import { useRequestLines } from './use-request-lines.tsx'
import {
  emptyTopics,
  SystemLineRow,
  TopicAnchor,
  TopicDivider,
  topicDividers,
  type SystemLine,
} from './topic-divider.tsx'
import { groupKey, groupReplies, pickReplyVersion } from './reply-versions.ts'
import { RunCard } from './RunCard.tsx'
import { QuestionNote } from './QuestionCard.tsx'
import { questionNeedsYou, questionsQuery } from '../../data/question-queries.ts'
import { useMessageTools } from './use-message-tools.ts'
import { NeedsSlot, slotIds } from './needs-slots.tsx'
import { MissingRow } from './MissingRow.tsx'
import { useChatRun } from './use-chat-run.tsx'
import { isNewer, isSending } from '../../routes/chat/page-bound.ts'
import { useMessageEdits } from '../message-edit/use-message-edits.tsx'
import { RoomFilesProvider } from '../chats/RoomFilesProvider.tsx'
import { ReadsNext } from './ReadsNext.tsx'
import { RoomTyping } from './RoomTyping.tsx'
import { useRoomLiveCards } from './use-room-live-cards.ts'
import { WithinRepliesContext } from '../context/shortenings.ts'
import { useShortenings } from '../context/use-shortenings.tsx'
import { useSubagentCards } from '../subagents/use-subagent-cards.ts'
import { MessageSubagentCard } from '../subagents/MessageSubagentCard.tsx'

/** The chat as one conversation: every topic's messages in time order, a divider where each topic starts. */
export function RoomMessageStream({
  roomId,
  jobs,
  agents,
  showDeleted,
  seek,
  onSeeked,
  focusTopic = null,
  oneJobPerChat = false,
  topicMenu,
  systemLines = [],
  messageExtras,
  onShowGraph,
  readOnly = false,
  onlyJobId = null,
  between = [],
}: {
  roomId: string
  jobs: Job[]
  agents: AgentSummary[]
  showDeleted: boolean
  seek: string | null
  onSeeked: () => void
  /** The topic the person picked (Info, a divider or a link): the stream scrolls to its divider when it changes. */
  focusTopic?: string | null
  /** 3.28.0: a group chat holds one job at a time, so its dividers go (a one-to-one keeps them for its earlier chats). */
  oneJobPerChat?: boolean
  /** The per-topic menu drawn in each divider. */
  topicMenu?: (job: Job) => ReactNode
  /** Small local lines for what a command changed ("You made builder the owner"). */
  systemLines?: SystemLine[]
  /** 3.23.0: a topic that holds a run shows its card after the divider; Show graph opens the side panel's Graph tab. */
  onShowGraph?: (jobId: string) => void
  /** RT.U5-1, Home: this thread alone, though the room holds more. */
  onlyJobId?: string | null
  /** What stands between the messages where it happened, such as what was said to another agent from here. */
  between?: readonly { id: string; at: string; node: ReactNode }[]
  /** The chat of an agent that left the team: nothing in it can be changed or answered. */
  readOnly?: boolean
  /**
   * Extra buttons and rows on a message (a one-to-one adds Share to the team room). `lastReply` marks the newest
   * finished reply of an agent in the conversation.
   */
  messageExtras?: (
    message: Message,
    info: { lastReply: boolean },
  ) => { actions?: ReactNode; below?: ReactNode; from?: string } | undefined
}) {
  const liveCards = useRoomLiveCards(jobs)
  const runCard = (job: Job) =>
    job.recipe && onShowGraph ? (
      <RunCard
        job={job}
        recipe={job.recipe}
        agents={agents}
        live={liveCards.has(job.id)}
        onShowGraph={onShowGraph}
      />
    ) : null
  const chat = useChatRun(roomId, jobs, seek, onlyJobId)
  const { status, states, items, allItems, gaps, later } = chat
  const seeked = useRef<string | null>(null)
  const [messageNotice, setMessageNotice] = useState('')
  // The newest message time seen so far: only agent messages after it are news. Ids alone would call a tab switch, an
  // earlier page or an undone delete "new" (those messages merely became visible).
  const newestSeen = useRef<string | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastNoticeAt = useRef(0)

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current)
    },
    [],
  )

  const retryable = useMemo(() => retryableIds(allItems), [allItems])
  const { versions, isPinned, pinBusy, pinError, togglePin } = useMessageTools(roomId)
  const edits = useMessageEdits({
    roomId,
    agents,
    versions,
    items,
    loaded: status === 'success',
    more: chat.more,
    defaultJobId: chat.defaultJobId,
  })
  const first = chat.more ? edits.shown[0] : undefined
  const shortened = useShortenings({ roomId, agents, onlyJobId, first })
  const lastReplyId = useMemo(
    () =>
      [...allItems]
        .reverse()
        .find(
          (message) =>
            message.author.kind === 'agent' &&
            !message.streaming &&
            !onlyRequests(message) &&
            !message.id.startsWith('pending-'),
        )?.id ?? null,
    [allItems],
  )
  const questionsData = useStreamQuery(questionsQuery).data
  const requestLines = useRequestLines(items, roomId, agents)
  const [branch, setView] = useState<VersionView>(null)

  const subagentCards = useSubagentCards(jobs, allItems)

  useEffect(() => {
    if (status !== 'success') return
    const latest = items.reduce<string>(
      (newest, message) => (message.createdAt > newest ? message.createdAt : newest),
      '',
    )
    if (newestSeen.current === null) {
      // The first page is history, not news: remember how far it goes without speaking.
      newestSeen.current = latest
      return
    }
    const since = newestSeen.current
    const fresh = items.filter(
      (message) => message.createdAt > since && message.author.kind === 'agent',
    )
    if (latest > since) newestSeen.current = latest
    if (fresh.length === 0) return
    const newest = fresh.at(-1)!
    if (newest.author.kind !== 'agent') return
    const delay = Math.max(0, 2_000 - (Date.now() - lastNoticeAt.current))
    if (noticeTimer.current) return
    const announce = () => {
      noticeTimer.current = null
      lastNoticeAt.current = Date.now()
      setMessageNotice(`New message from ${authorName(newest, agents)}`)
    }
    noticeTimer.current = setTimeout(announce, delay)
  }, [agents, items, status])

  useEffect(() => {
    if (seek) return
    seeked.current = null
  }, [seek])

  const seekPage = chat.sought
  const seekFound = seek ? allItems.some((message) => message.id === seek) : false
  // The seek query walks the history itself; these outcomes are derived from its one result rather than set by an
  // effect that pages backwards.
  const seekError =
    !seek || seekFound
      ? null
      : seekPage?.status === 'error'
        ? 'Couldn’t load the history to find that message.'
        : seekPage?.status === 'success' && seekPage.data?.found === false
          ? 'Couldn’t find that message. It may have been deleted or moved.'
          : null

  useEffect(() => {
    if (!seek || seeked.current === seek) return
    if (!items.some((message) => message.id === seek)) return
    const reveal = (found: HTMLElement) => {
      // Words found in a code block: the block, which stands at its line.
      const place = found.querySelector('[data-hit]') ?? found
      place.scrollIntoView?.({ block: 'center' })
      found.classList.add('bold-message-hit')
      found.focus({ preventScroll: true })
      onSeeked()
    }
    const found = document.getElementById(`message-${seek}`)
    if (!found) {
      // A version hidden inside its reply group: select it there first, then the usual scroll and highlight.
      const group = [...groupReplies(items).byHead.values()].find((list) =>
        list.some((message) => message.id === seek),
      )
      if (!group) return
      seeked.current = seek
      pickReplyVersion(groupKey(group[0]!), seek)
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const shown = document.getElementById(`message-${seek}`)
          if (shown) reveal(shown)
          else onSeeked()
        }),
      )
      return
    }
    seeked.current = seek
    requestAnimationFrame(() => reveal(found))
  }, [items, onSeeked, seek])

  // The newest message of each topic: a card with no message of its own sits after it, at the topic's end.
  const lastOfTopic = new Map<string, string>()
  for (const message of items) if (message.jobId) lastOfTopic.set(message.jobId, message.id)
  let nodes: ReactNode[] = []
  if (status === 'success') {
    // Ended agent questions stay in the stream as muted lines where they were asked; each shows once per render.
    const noteItems = (questionsData ?? [])
      .filter((question) => !questionNeedsYou(question) && question.roomId === roomId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((question) => ({
        id: question.id,
        at: question.createdAt,
        node: <QuestionNote question={question} agents={agents} />,
      }))
    const usedNotes = new Set<string>()
    const usedMarkers = new Set<string>()
    const build = (list: Message[], tail = true) =>
      buildMessageNodes({
        notes: { items: noteItems, used: usedNotes, tail },
        usedMarkers,
        items: list,
        versions,
        agents,
        showDeleted,
        branch,
        onBranchSelect: (messageId, version) => setView(version ? { messageId, version } : null),
        renderMessage: (message, replyGroup) => {
          const extras = messageExtras?.(message, { lastReply: message.id === lastReplyId })
          return (
            <BoldMessage
              key={message.id}
              message={message}
              agents={agents}
              versions={versions}
              approvalPointerIds={requestLines.pointers}
              canRetry={retryable.has(message.id)}
              replyGroup={replyGroup}
              onView={(version) => setView({ messageId: message.id, version })}
              pinned={isPinned(message.id)}
              pinBusy={pinBusy === message.id}
              onTogglePin={() => void togglePin(message.id)}
              editor={edits.boxOf(message.id)}
              extraActions={extras?.actions}
              from={extras?.from}
              readOnly={readOnly}
            >
              {extras?.below}
              <ReadsNext messageId={message.id} jobs={jobs} agents={agents} />
              {requestLines.linesAt(message.id)}
              {/* 3.24.0: a needs-you card for this message (or the end of its topic) is drawn right after it. */}
              <NeedsSlot id={slotIds.message(message.id)} />
              <MessageSubagentCard rows={subagentCards.get(message.id)} agents={agents} />
              {message.jobId && lastOfTopic.get(message.jobId) === message.id && (
                <NeedsSlot id={slotIds.topic(message.jobId)} />
              )}
            </BoldMessage>
          )
        },
      })
    let built: { nodes: ReactNode[]; branched: boolean }
    if (!branch) {
      // One conversation: runs of one topic's messages, each opened by its divider, plus small system lines.
      built = { nodes: [], branched: false }
      const dividers = topicDividers(jobs, edits.shown)
      const quiet = emptyTopics(jobs, edits.shown)
      // 3.28.0: one job per chat, so the dividers have nothing to tell apart; an older chat that still holds several
      // active jobs keeps them. The run card stays either way, and the job's anchor keeps "scroll to it" working.
      const dividerAt = (job: Job | null, again: boolean) =>
        !oneJobPerChat || holdsSeveralJobs(jobs) ? (
          <TopicDivider job={job} again={again} menu={job ? topicMenu?.(job) : undefined} />
        ) : job && !again ? (
          <TopicAnchor job={job} />
        ) : null
      const marks: { at: string; node: ReactNode }[] = [
        ...quiet.map((job) => ({
          at: job.createdAt,
          node: (
            <Fragment key={`topic-${job.id}`}>
              {dividerAt(job, false)}
              {runCard(job)}
              <NeedsSlot id={slotIds.topic(job.id)} />
            </Fragment>
          ),
        })),
        ...[...between, ...shortened.between].map(({ id, at, node }) => ({
          at,
          node: <Fragment key={`between-${id}`}>{node}</Fragment>,
        })),
        ...systemLines.map((line) => ({
          at: line.at,
          node: <SystemLineRow key={`system-${line.id}`} line={line} />,
        })),
      ].sort((a, b) => a.at.localeCompare(b.at))
      let run: Message[] = []
      let next = 0
      // The places where the pages don't meet, and the end of a full page when your own message already stands after it.
      const holes: { at: (message: Message) => boolean; node: ReactNode }[] = [
        ...gaps.map((gap) => ({
          at: (message: Message) => !isNewer(gap.above, message),
          node: <MissingRow key={`missing-${gap.cursor}`} gap={gap} onLoad={chat.loadGap} />,
        })),
        ...(later
          ? [
              {
                at: (message: Message) => isSending(message) || isNewer(message, later),
                node: (
                  <button
                    key="later"
                    type="button"
                    className="bold-history"
                    onClick={chat.showNewest}
                  >
                    Show newer messages
                  </button>
                ),
              },
            ]
          : []),
      ]
      const flush = (tail: boolean) => {
        // The final run is always built: it also places the ended-question notes that came after the last message.
        if (run.length || tail) built.nodes.push(...build(run, tail).nodes)
        run = []
      }
      for (const message of edits.shown) {
        while (holes[0]?.at(message)) {
          flush(false)
          built.nodes.push(holes.shift()!.node)
        }
        while (next < marks.length && marks[next]!.at <= message.createdAt) {
          flush(false)
          built.nodes.push(marks[next++]!.node)
        }
        const divider = dividers.get(message.id)
        if (divider) {
          flush(false)
          built.nodes.push(
            <Fragment key={`divider-${message.id}`}>
              {dividerAt(divider.job, divider.again)}
              {divider.job && !divider.again && runCard(divider.job)}
            </Fragment>,
          )
        }
        run.push(message)
      }
      flush(true)
      for (; next < marks.length; next += 1) built.nodes.push(marks[next]!.node)
      built.nodes.push(...holes.map((hole) => hole.node))
    } else built = build(edits.shown)
    nodes = built.nodes
  }

  // A topic picked in Info, on a divider or through a link: bring its divider into view once it is drawn.
  const focused = useRef<string | null>(null)
  useEffect(() => {
    // A link to a message names its topic too: the message is the place to be, also once it has been shown (RT.U3-16).
    if (seek) focused.current = focusTopic
    if (!focusTopic || status !== 'success' || seek) return
    if (focused.current === focusTopic) return
    const divider = document.getElementById(`topic-${focusTopic}`)
    if (!divider) return
    focused.current = focusTopic
    divider.scrollIntoView?.({ block: 'start' })
  }, [focusTopic, nodes.length, seek, status])
  useEffect(() => {
    if (!focusTopic) focused.current = null
  }, [focusTopic])

  const typing: Record<string, string> = Object.assign(
    {},
    ...states.map((state): Record<string, string> => state?.data?.typing ?? {}),
  )

  return (
    <div className="bold-stream" aria-label="Team room messages" ref={chat.root}>
      <span className="bold-sr-only" role="status" aria-live="polite">
        {messageNotice}
      </span>
      {chat.readers}
      {status === 'pending' && (
        <p className="bold-stream-note" role="status">
          Loading messages…
        </p>
      )}
      {status === 'error' && (
        <p className="bold-stream-note" role="alert">
          Couldn’t load messages. Try again.
        </p>
      )}
      {pinError && (
        <p className="bold-stream-note" role="alert">
          {pinError}
        </p>
      )}
      {seekError && (
        <p className="bold-stream-note" role="status">
          {seekError}
        </p>
      )}
      {status === 'success' && chat.loadEarlier && (
        <button type="button" className="bold-history" onClick={chat.loadEarlier}>
          Load earlier
        </button>
      )}
      {status === 'success' &&
        edits.shown.length === 0 &&
        between.length === 0 &&
        !chat.more &&
        !showDeleted &&
        // A topic with a run card is not empty (3.23.0): its card shows even before its first message.
        !(onShowGraph && jobs.some((job) => job.recipe)) && (
          <p className="bold-stream-empty">
            {readOnly ? 'No messages in this chat.' : 'Nothing here yet. Write below to start.'}
          </p>
        )}
      <WithinRepliesContext value={shortened.within}>
        <RoomFilesProvider>{nodes}</RoomFilesProvider>
      </WithinRepliesContext>
      <NeedsSlot id={slotIds.end} />
      <RoomTyping agents={agents} typing={typing} />
    </div>
  )
}
