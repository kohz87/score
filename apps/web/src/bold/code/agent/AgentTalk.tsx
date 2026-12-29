import type { Job, Message, Room } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { newId } from '../../../data/ids.ts'
import { useStreamQuery, useStreamQueryRefetch } from '../../../data/query-client.ts'
import { Composer } from '../../../routes/chat/Composer.tsx'
import { FilesPlaceContext } from '../../../routes/chat/message-files.ts'
// As DirectChat.tsx has them, and in its order: the same parts are drawn here.
import '../../chats/chats.css'
import '../../../components/agent-glyph.css'
import '../../../routes/team/workspace.css'
import '../../../routes/chat/chat.css'
import '../../room/bold-thread.css'
import '../../room/bold-room.css'
import '../../direct/bold-direct.css'
import { agentDisplayName } from '../../bold-agents.ts'
import { boldOneToOneLink } from '../../bold-links.ts'
import { calledBy, currentChat } from '../../direct/direct-model.ts'
import { createDirectChat, directChatsQuery } from '../../direct/direct-queries.ts'
import { useDirectTopicCommands } from '../../direct/use-direct-topic-commands.ts'
import { useEffortChat } from '../../efforts/use-effort-chat.ts'
import { useRunModel } from '../../models/use-run-model.ts'
import { roomChatMessagesQuery } from '../../room/chat-page-queries.ts'
import { showOwn, useFollowEnd } from '../../room/follow-end.ts'
import { NeedsSlot, NeedsSlotsProvider, slotIds } from '../../room/needs-slots.tsx'
import { reopenJob } from '../../room/reopen-job.ts'
import { RoomMessageStream } from '../../room/RoomMessageStream.tsx'
import { RoomRequests } from '../../room/RoomRequests.tsx'
import type { SystemLine } from '../../room/topic-divider.tsx'
import type { AgentPartProps } from './AgentPart.tsx'
import { AskBar } from './AskBar.tsx'
import type { Offered } from './use-asked.ts'

type Props = AgentPartProps & { one: Offered }

export function AgentTalk(props: Props) {
  const { agent } = props.one
  const name = agentDisplayName(agent)
  const definition = useMemo(() => directChatsQuery(agent.id), [agent.id])
  const direct = useStreamQuery(definition)
  const refetch = useStreamQueryRefetch(definition)
  const [failed, setFailed] = useState(false)
  if (!direct.data)
    return direct.status === 'error' ? (
      <p className="code-agent-none" role="alert">
        Couldn’t load your chat with {name}. Try again.
      </p>
    ) : (
      <p className="code-agent-none" role="status">
        Opening your chat with {name}…
      </p>
    )
  const { room, chats } = direct.data
  if (room) return <Talk {...props} room={room} chats={chats} />
  // Looking leaves nothing behind: the first chat is made when the person wants it.
  return (
    <div className="code-agent-none">
      <p>You haven’t written to {name} yet.</p>
      <button
        type="button"
        className="code-pill"
        onClick={() => {
          setFailed(false)
          createDirectChat(agent.id)
            .then(() => refetch())
            .catch(() => setFailed(true))
        }}
      >
        Start a chat with {name}
      </button>
      {failed && <p role="alert">Couldn’t start a chat. Try again.</p>}
    </div>
  )
}

const quoteOf = ({ parts }: Message): string =>
  parts
    .flatMap((part) => (part.kind === 'text' ? [part.text] : []))
    .join('\n\n')
    .slice(0, QUOTE_MAX)
    .toWellFormed()
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
const QUOTE_MAX = 6000

function Talk({ one, room, chats, ...props }: Props & { room: Room; chats: Job[] }) {
  const { asked, shown, screen } = props
  const { agent } = one
  const agents = useMemo(() => [agent], [agent])
  const name = agentDisplayName(agent)
  const queryClient = useQueryClient()
  const { current } = currentChat(chats, null)
  const defaultJobId = chats.find((chat) => chat.isDefault)?.id ?? null
  const definition = useMemo(
    () => roomChatMessagesQuery(room.id, null, defaultJobId),
    [defaultJobId, room.id],
  )
  const main = useStreamQuery(definition)
  const [lines, setLines] = useState<SystemLine[]>([])
  const say = (text: string, action?: SystemLine['action']) =>
    setLines((all) => [
      ...all,
      { id: newId(), at: new Date().toISOString(), text, ...(action ? { action } : {}) },
    ])
  const topicCommands = useDirectTopicCommands({
    ...{ agent, room, agents, chats, current, say, queryClient },
    // A new chat is the newest, and that is the one written into.
    pick: () => undefined,
  })
  const runEffort = useEffortChat(room.id, 'direct', agents, say)
  const runModel = useRunModel(room.id, 'direct')
  const stream = useFollowEnd(`${room.id}:code`, false)
  const busy = agent.status === 'working' || chats.some((chat) => chat.activeAgents.length > 0)
  const empty =
    chats.every((chat) => chat.isDefault) &&
    main.status === 'success' &&
    main.data?.items.length === 0
  const writer = one.can === 'read' ? asked.offered.find(({ can }) => can === 'write') : undefined
  return (
    <NeedsSlotsProvider>
      <RoomRequests roomId={room.id} jobs={chats} agents={agents} selectedJob="all" />
      <div className="stream code-agent-stream" ref={stream}>
        {empty ? (
          <p className="code-quiet">
            Say what you want {one.can === 'read' ? 'to know' : 'changed'}. {name} sees this folder
            and the file you have open.
          </p>
        ) : (
          <FilesPlaceContext value={boldOneToOneLink(agent.id).slice('/b'.length)}>
            <RoomMessageStream
              roomId={room.id}
              jobs={chats}
              agents={agents}
              showDeleted={false}
              seek={null}
              onSeeked={() => undefined}
              systemLines={lines}
              messageExtras={(message, { lastReply }) => {
                const from = calledBy(message, chats)
                if (from) return { from }
                if (!lastReply || !writer) return undefined
                const words = `Do what ${name} suggests:\n\n${quoteOf(message)}`
                return {
                  below: (
                    <button
                      type="button"
                      className="code-pill code-agent-pass"
                      onClick={() => asked.pass(writer.agentId, words)}
                    >
                      Ask {agentDisplayName(writer.agent)} to change it
                    </button>
                  ),
                }
              }}
            />
          </FilesPlaceContext>
        )}
      </div>
      <NeedsSlot id={slotIds.chip} className="bold-needs-chip-slot" />
      <div className="bold-room-composer code-agent-bar">
        <Composer
          roomId={room.id}
          roomName={name}
          agents={agents}
          leadAgentId={agent.id}
          jobId={current && !current.isDefault ? current.id : null}
          roomMode
          toLabel={`To: ${name}`}
          placeholder={busy ? `${name} reads this next` : `What should ${name} do here?`}
          messagesKey={definition.key}
          topicCommands={topicCommands}
          goesAlong={() => screen.goes(shown)}
          onClosedJob={(jobId) => reopenJob(queryClient, jobId)}
          onSent={() => {
            screen.sent()
            asked.choose(agent.id)
            showOwn(document.querySelector('.code-agent-stream'))
          }}
          footer={(state) => (
            <AskBar
              {...{ ...props, one, busy, runEffort, runModel }}
              roomId={room.id}
              chat={current}
              state={state}
            />
          )}
        />
      </div>
    </NeedsSlotsProvider>
  )
}
