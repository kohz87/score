import type { Job, Room } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { newId } from '../../data/ids.ts'
import { useStreamQuery } from '../../data/query-client.ts'
import { Composer } from '../../routes/chat/Composer.tsx'
import { saveGivenDraft } from '../../routes/chat/composer-model.ts'
import { setShowDeleted, useShowDeleted } from '../../routes/chat/deleted-toggle.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { boldAsideLink, boldChatLink, boldOneToOneLink } from '../bold-links.ts'
import { useBoldTeamRoom } from '../bold-search-queries.ts'
import { dropFile } from '../chats/files-model.ts'
import { ContextBar } from '../room/ContextBar.tsx'
import { useEditedMessages } from '../message-edit/edit-store.ts'
import { showOwnGoal, useFollowEnd } from '../room/follow-end.ts'
import { beginJobUndo } from '../room/job-undo.ts'
import { ChatMenu, ClearChatDialog, DeleteChatDialog } from '../room/RoomMenus.tsx'
import { NeedsSlot, NeedsSlotsProvider, slotIds } from '../room/needs-slots.tsx'
import { reopenJob } from '../room/reopen-job.ts'
import { RoomMessageStream } from '../room/RoomMessageStream.tsx'
import { RoomRequests } from '../room/RoomRequests.tsx'
import { StartedBy } from '../room/StartedBy.tsx'
import { roomChatMessagesQuery } from '../room/chat-page-queries.ts'
import { changeCachedJob } from '../room/room-queries.ts'
import type { SystemLine } from '../room/topic-divider.tsx'
import { DirectBar } from './DirectHeader.tsx'
import type { DirectChatProps } from './direct-chat-props.ts'
import { CallStrip } from './CallStrip.tsx'
import { calledBy, currentChat, isCall } from './direct-model.ts'
import { createDirectChat } from './direct-queries.ts'
import { ReferenceChip, ShareMenu } from './direct-parts.tsx'
import { goalCommands, useDirectTopicCommands } from './use-direct-topic-commands.ts'
import { useEffortChat } from '../efforts/use-effort-chat.ts'
import { useGoalPlace } from '../goal/use-goal-place.tsx'
import { WorkStrip } from '../running/WorkStrip.tsx'
import { Welcome } from './Welcome.tsx'

export function LoadedDirect({
  agent,
  agents,
  head,
  onChatInfo,
  room,
  chats,
}: DirectChatProps & { room: Room; chats: Job[] }) {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const team = useBoldTeamRoom().data
  const chatId = params.get('chat')
  const referenceJobId = params.get('ref')
  const seek = params.get('message')
  const command = params.get('command')
  const { picked, current } = currentChat(chats, chatId)
  const defaultJobId = chats.find((chat) => chat.isDefault)?.id ?? null
  // "Take it aside" without a chat yet: the first message makes one.
  const aside = chatId === null && referenceJobId !== null
  const referenceTitle = referenceJobId
    ? (team?.jobs.find((job) => job.id === referenceJobId)?.title ??
      chats.find((chat) => chat.id === referenceJobId)?.title ??
      'the earlier chat')
    : null
  const showDeleted = useShowDeleted(room.id)
  const streamRef = useFollowEnd(`${room.id}:direct`, seek !== null)
  const [systemLines, setSystemLines] = useState<SystemLine[]>([])
  const [composerKey, setComposerKey] = useState(0)
  const [shareFor, setShareFor] = useState<string | null>(null)
  const [shared, setShared] = useState<ReadonlySet<string>>(() => new Set())
  const [deleting, setDeleting] = useState<Job | null>(null)
  const [clearing, setClearing] = useState(false)
  const made = useRef<string | null>(null)

  const baseMessagesDefinition = useMemo(
    () => roomChatMessagesQuery(room.id, null, defaultJobId),
    [defaultJobId, room.id],
  )
  const composerJobId = !aside && current && !current.isDefault ? current.id : null
  const draftScope = aside ? `${room.id}:aside:${referenceJobId}` : room.id

  const setChat = useCallback(
    (jobId: string | null) => {
      const next = new URLSearchParams(params)
      if (jobId) next.set('chat', jobId)
      else next.delete('chat')
      next.delete('message')
      dropFile(next)
      setParams(next, { replace: true, state: location.state })
    },
    [location.state, params, setParams],
  )
  const clearReference = useCallback(() => {
    if (!params.has('ref')) return
    const next = new URLSearchParams(params)
    next.delete('ref')
    setParams(next, { replace: true, state: location.state })
  }, [location.state, params, setParams])
  const clearSeek = useCallback(() => {
    if (!params.has('message')) return
    const next = new URLSearchParams(params)
    next.delete('message')
    setParams(next, { replace: true, state: location.state })
  }, [location.state, params, setParams])

  const say = (text: string, action?: { label: string; run: () => void }) =>
    setSystemLines((lines) => [
      ...lines,
      { id: newId(), at: new Date().toISOString(), text, ...(action ? { action } : {}) },
    ])
  const topicCommands = useDirectTopicCommands({
    agent,
    room,
    agents,
    chats,
    current,
    pick: setChat,
    say,
    queryClient,
  })
  const longWork = goalCommands(agent)
  const goal = useGoalPlace({
    ...{ roomId: room.id, jobId: current?.id ?? null, agents },
    on: longWork.length > 0 && !aside,
  })
  const runEffort = useEffortChat(room.id, 'direct', agents, say)

  function prefill(text: string) {
    saveGivenDraft(draftScope, text)
    setComposerKey((value) => value + 1)
    requestAnimationFrame(() =>
      document.querySelector<HTMLTextAreaElement>('.bold-room-composer textarea')?.focus(),
    )
  }

  // The chat is made when the first message is sent (or an empty chat with the same title is reused), so a look that
  // goes nowhere leaves nothing behind in the chat list.
  async function resolveJob(): Promise<string> {
    if (made.current) return made.current
    const empty = chats.find((chat) => chat.title === referenceTitle && chat.messageCount === 0)
    if (empty) {
      made.current = empty.id
      return empty.id
    }
    const job = await createDirectChat(agent.id, referenceTitle ?? undefined)
    made.current = job.id
    return job.id
  }

  // The composer writes its optimistic message into this page, so the welcome gives way the moment something is sent.
  const baseMessages = useStreamQuery(baseMessagesDefinition)
  // A chat whose first message is being edited has none left once that one is taken back: its text box still has a place.
  const editing = useEditedMessages(room.id).length > 0
  const empty =
    !editing &&
    !showDeleted &&
    !aside &&
    chats.every((chat) => chat.isDefault) &&
    baseMessages.status === 'success' &&
    (baseMessages.data?.items.length ?? 0) === 0
  const target = current && !current.isDefault ? current : undefined
  const mainChat = current?.isDefault ? current : undefined
  const missing = chatId !== null && !picked

  const menu = (
    <ChatMenu
      offerNewRoom={head.newRoomInMenu}
      showDeleted={showDeleted}
      onToggleDeleted={() => setShowDeleted(room.id, !showDeleted)}
      // A room's own thread follows the room: the server refuses to delete it, so it is cleared instead.
      onDelete={target ? () => setDeleting(target) : undefined}
      onClear={mainChat ? () => setClearing(true) : undefined}
    />
  )

  return (
    <NeedsSlotsProvider>
      <DirectBar agent={agent} menu={menu} head={head} />
      {missing && (
        <p className="bold-stream-note" role="status">
          That chat isn’t here any more.
        </p>
      )}
      <CallStrip
        roomId={room.id}
        chats={chats}
        agents={agents}
        shown={picked?.id ?? null}
        onShow={setChat}
      />
      <RoomRequests roomId={room.id} jobs={chats} agents={agents} selectedJob="all" />
      {empty ? (
        <div className="stream">
          <Welcome agent={agent} onAsk={prefill} />
        </div>
      ) : (
        <div className="stream" id="bold-room-stream" ref={streamRef}>
          {aside && (
            <Welcome
              agent={agent}
              title={`New chat with ${agentDisplayName(agent)}`}
              onAsk={prefill}
            />
          )}
          {picked && isCall(picked) && <StartedBy job={picked} />}
          <RoomMessageStream
            roomId={room.id}
            jobs={chats}
            agents={agents}
            showDeleted={showDeleted}
            seek={seek}
            focusTopic={picked?.id ?? null}
            systemLines={systemLines}
            onSeeked={clearSeek}
            messageExtras={(message, { lastReply }) => {
              const from = calledBy(message, chats)
              if (from) return { from }
              if (message.author.kind !== 'agent' || message.streaming) return undefined
              if (message.id.startsWith('pending-')) return undefined
              const name = agentDisplayName(agent)
              return {
                actions: (
                  <>
                    {shared.has(message.id) ? (
                      <span className="bold-dm-shared-sent" role="status">
                        Shared to the team room
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="bold-act"
                        aria-label={`Share message from ${name} to the team room`}
                        aria-expanded={shareFor === message.id}
                        onClick={() => setShareFor((id) => (id === message.id ? null : message.id))}
                      >
                        Share to the team room
                      </button>
                    )}
                    {lastReply && message.jobId && (
                      <button
                        type="button"
                        className="bold-act"
                        onClick={() => navigate(boldAsideLink(agent.id, message.jobId!))}
                      >
                        Bring into a new chat
                      </button>
                    )}
                  </>
                ),
                below:
                  shareFor === message.id ? (
                    <ShareMenu
                      messageId={message.id}
                      jobs={team?.jobs ?? []}
                      onClose={() => setShareFor(null)}
                      onShared={(id) => setShared((all) => new Set(all).add(id))}
                    />
                  ) : undefined,
              }
            }}
          />
          {goal.atEnd}
        </div>
      )}
      <NeedsSlot id={slotIds.chip} className="bold-needs-chip-slot" />
      <div className="bold-room-composer bold-dm-composer">
        {goal.strip ||
          (!aside && <WorkStrip roomId={room.id} jobId={current?.id ?? null} agent={agent} />)}
        {referenceJobId && referenceTitle && (
          <ReferenceChip agent={agent} title={referenceTitle} onClear={clearReference} />
        )}
        <Composer
          key={`${composerKey}-${command ?? ''}-${aside ? 'aside' : 'chat'}`}
          roomId={room.id}
          roomName={`${agentDisplayName(agent)} privately`}
          agents={[agent]}
          offered={[agent]}
          leadAgentId={agent.id}
          jobId={composerJobId}
          roomMode
          toLabel={`To: ${agentDisplayName(agent)}`}
          placeholder={
            goal.strip
              ? 'Write to the goal. It reads this when its step ends.'
              : `Message ${agentDisplayName(agent)} privately`
          }
          messagesKey={baseMessagesDefinition.key}
          draftScope={draftScope}
          initialText={command ? `/${command} ` : undefined}
          references={referenceJobId ? [{ jobId: referenceJobId }] : []}
          resolveJob={aside ? resolveJob : undefined}
          topicCommands={{ ...topicCommands, asMessage: longWork }}
          footer={({ to, subject, finishedReplies, compactSignal, compactSubject, head }) => (
            <ContextBar
              head={head}
              runEffort={runEffort}
              roomKind="direct"
              finishedReplies={finishedReplies}
              compactSignal={compactSignal}
              compactSubject={compactSubject}
              roomId={room.id}
              to={to}
              subjectId={subject ?? agent.id}
              agents={[agent]}
              ownerId={null}
              topic={aside ? undefined : current}
              onChatInfo={onChatInfo}
            />
          )}
          onClosedJob={(jobId) => reopenJob(queryClient, jobId)}
          onSent={(message) => {
            if (aside && made.current) {
              navigate(boldChatLink(agent.id, made.current), { replace: true })
              return
            }
            clearReference()
            showOwnGoal(message, clearSeek)
          }}
        />
      </div>
      {clearing && (
        <ClearChatDialog
          roomId={room.id}
          agentName={agentDisplayName(agent)}
          onClose={() => setClearing(false)}
          onCleared={() =>
            void queryClient.invalidateQueries({
              queryKey: baseMessagesDefinition.key.slice(0, 3),
            })
          }
        />
      )}
      {deleting && (
        <DeleteChatDialog
          chat={deleting}
          agentName={agentDisplayName(agent)}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            changeCachedJob(queryClient, deleting, 'delete')
            beginJobUndo(queryClient, deleting)
            setDeleting(null)
            navigate(boldOneToOneLink(agent.id))
          }}
        />
      )}
    </NeedsSlotsProvider>
  )
}
