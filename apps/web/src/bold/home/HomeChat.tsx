import type { AgentSummary, Job, Room } from '@score/contract'
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { newId } from '../../data/ids.ts'
import { useStreamQuery } from '../../data/query-client.ts'
import { Composer } from '../../routes/chat/Composer.tsx'
import { useShowDeleted } from '../../routes/chat/deleted-toggle.ts'
import { roomsQuery } from '../../routes/chat/queries.ts'
import { agentDisplayName, canTalkTo } from '../bold-agents.ts'
import { useChatLists } from '../chats/chat-queries.ts'
import { useDirectTopicCommands } from '../direct/use-direct-topic-commands.ts'
import { useEffortChat } from '../efforts/use-effort-chat.ts'
import { roomChatMessagesQuery } from '../room/chat-page-queries.ts'
import { ContextBar } from '../room/ContextBar.tsx'
import { NeedsSlot, NeedsSlotsProvider, slotIds } from '../room/needs-slots.tsx'
import { reopenJob } from '../room/reopen-job.ts'
import { RoomMessageStream } from '../room/RoomMessageStream.tsx'
import { RoomRequests } from '../room/RoomRequests.tsx'
import { allTasksQuery } from '../room/task-queries.ts'
import type { SystemLine } from '../room/topic-divider.tsx'
import { byGift, giftKey, GiftTasks, inSeveralGifts } from '../GiftTasks.tsx'
import { SeveralTasks } from '../SeveralTasks.tsx'
import { HomeHead } from './HomeHead.tsx'
import { reaches, reachFrom, workByReply } from './home-model.ts'
import { useAnswers, type Home } from './home-queries.ts'
import { HomeSide } from './HomeSide.tsx'
import { HomeTo } from './HomeTo.tsx'
import { useLooking } from './looking-queries.ts'
import { OutsideLine } from './OutsideLine.tsx'
import { SentItem } from './SentItem.tsx'
import { useBriefFirst } from './use-brief-first.ts'
import { useBrief } from './use-brief.tsx'
import { WorkCard } from './WorkCard.tsx'
import { HomeCardProvider } from '../work-status/HomeCard.tsx'
import { HomeStatus } from '../work-status/HomeStatus.tsx'
import { useChatOpened } from '../work-status/work-queries.ts'

const nowhere = () => {}

/** The chat with the main agent: the first thread of its own Direct chat, with what it gave out and what went to others. */
export function HomeChat({
  home,
  main,
  agents,
  candidates,
  room,
  chat,
}: {
  home: Home
  main: AgentSummary
  agents: AgentSummary[]
  candidates: AgentSummary[]
  room: Room
  chat: Job
}) {
  const queryClient = useQueryClient()
  const name = agentDisplayName(main)
  const lists = useChatLists()
  const directs = useStreamQuery(roomsQuery).data?.directs
  const tasks = useStreamQuery(allTasksQuery).data?.tasks
  const [to, setTo] = useState<string | null>(null)
  const [systemLines, setSystemLines] = useState<SystemLine[]>([])
  const showDeleted = useShowDeleted(room.id)
  useAnswers(home.sent)
  useChatOpened(room.id, chat.id)
  const jobs = useMemo(() => [chat], [chat])
  const say = (text: string) =>
    setSystemLines((lines) => [...lines, { id: newId(), at: new Date().toISOString(), text }])
  const commands = useDirectTopicCommands({
    ...{ agent: main, room, agents, chats: jobs, current: chat, pick: nowhere, say, queryClient },
  })
  const runEffort = useEffortChat(room.id, 'direct', agents, say)
  const held = useMemo(
    () => new Map(home.passed.filter((one) => one.held).map((one) => [one.taskId, one.byRule])),
    [home.passed],
  )
  const work = useMemo(() => workByReply(home.passed, tasks ?? []), [home.passed, tasks])
  const looking = useLooking().data?.main ?? null
  const brief = useBrief(looking, main, agents)
  // Only whether the messages are there: the chat below reads them.
  const messages = useQuery({
    queryKey: roomChatMessagesQuery(room.id, null, chat.id).key,
    queryFn: skipToken,
  })
  const { streamRef, toEnd } = useBriefFirst(
    `${room.id}:home`,
    brief !== null && messages.isSuccess,
  )
  const between = useMemo(
    () => [
      ...home.sent.map((sent) => ({
        id: sent.messageId,
        at: sent.at,
        node: <SentItem sent={sent} agents={agents} />,
      })),
      ...(brief ? [brief] : []),
    ],
    [agents, brief, home.sent],
  )
  const others = agents.filter((agent) => agent.id !== main.id && canTalkTo(agent))
  const directOf = (agentId: string) =>
    directs?.find((direct) => direct.leadAgentId === agentId || direct.members.includes(agentId))
      ?.id ?? null
  return (
    <NeedsSlotsProvider>
      <HomeCardProvider isDrawn={brief !== null || messages.isSuccess}>
        <div className="roomgrid bold-chats bold-home" data-ui-page="home">
          <section className="roomcol" aria-label={`Home, your chat with ${name}`}>
            <HomeHead agent={main} candidates={candidates} looking={looking} />
            {looking?.problem && (
              <p className="bold-home-quiet bold-home-why" role="status">
                {looking.problem}
              </p>
            )}
            {home.outside && <OutsideLine outside={home.outside} />}
            <RoomRequests roomId={room.id} jobs={jobs} agents={agents} selectedJob="all" />
            <HomeStatus />
            <div className="stream" ref={streamRef}>
              <RoomMessageStream
                roomId={room.id}
                jobs={jobs}
                agents={agents}
                showDeleted={showDeleted}
                seek={null}
                onSeeked={nowhere}
                systemLines={systemLines}
                onlyJobId={chat.id}
                between={between}
                messageExtras={(message) => {
                  const given = work.get(message.id)
                  return given
                    ? {
                        below: (
                          <>
                            {byGift(given).map((group) =>
                              group.length > 1 ? (
                                <GiftTasks
                                  key={giftKey(group)}
                                  tasks={group}
                                  agents={agents}
                                  onHome
                                />
                              ) : (
                                group.map((task) => (
                                  <WorkCard
                                    key={task.id}
                                    {...{ task, agents, say }}
                                    held={held.has(task.id)}
                                    byRule={held.get(task.id) === true}
                                  />
                                ))
                              ),
                            )}
                            {inSeveralGifts(given) && (
                              <SeveralTasks kind="start" tasks={given} agents={agents} />
                            )}
                          </>
                        ),
                      }
                    : undefined
                }}
              />
            </div>
            <NeedsSlot id={slotIds.chip} className="bold-needs-chip-slot" />
            <div className="bold-room-composer bold-home-composer">
              <Composer
                roomId={room.id}
                roomName={name}
                agents={[main]}
                offered={others}
                leadAgentId={main.id}
                roomMode
                placeholder={`Ask for anything. ${name} does it or gives it to the right agent.`}
                messagesKey={roomChatMessagesQuery(room.id, null, chat.id).key}
                draftScope="home"
                reach={reachFrom(to, main.id, agents, directOf)}
                topicCommands={{ ...commands, items: [] }}
                onClosedJob={(jobId) => reopenJob(queryClient, jobId)}
                onSent={() => {
                  setTo(null)
                  toEnd()
                }}
                footer={({ text, head, finishedReplies, compactSignal, compactSubject }) => {
                  const target = reaches(text, to, main.id, agents).agent ?? main
                  const here = target.id === main.id
                  return (
                    <ContextBar
                      head={head}
                      toControl={
                        <>
                          <HomeTo
                            target={target}
                            main={main}
                            others={others}
                            rooms={lists.groups}
                            onPick={setTo}
                          />
                          {here && others[0] && (
                            <span className="bold-home-quiet bold-home-hint">
                              Write @{(others.find(({ id }) => id === 'builder') ?? others[0]).id}{' '}
                              to reach an agent directly
                            </span>
                          )}
                        </>
                      }
                      runEffort={here ? runEffort : undefined}
                      roomKind="direct"
                      finishedReplies={finishedReplies}
                      compactSignal={compactSignal}
                      compactSubject={compactSubject}
                      roomId={here ? room.id : (directOf(target.id) ?? room.id)}
                      to={[]}
                      subjectId={target.id}
                      agents={agents}
                      ownerId={null}
                      topic={here ? chat : undefined}
                    />
                  )
                }}
              />
            </div>
          </section>
          <HomeSide
            rooms={lists.groups}
            agents={lists.directs.filter((entry) => entry.id !== main.id)}
          />
        </div>
      </HomeCardProvider>
    </NeedsSlotsProvider>
  )
}
