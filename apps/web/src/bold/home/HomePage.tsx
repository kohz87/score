import type { AgentSummary } from '@score/contract'
import { useMemo } from 'react'
import { useStreamQuery } from '../../data/query-client.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { directChatsQuery } from '../direct/direct-queries.ts'
import { ChooseMain } from './ChooseMain.tsx'
import { HomeChat } from './HomeChat.tsx'
import { ReadHomeWork } from '../work-status/HomeCard.tsx'
import { homeQuery, type Home } from './home-queries.ts'
// The chat's parts load these through their own pages; Home can be the first page there is.
import '../../components/agent-glyph.css'
import '../../routes/team/workspace.css'
import '../../routes/chat/chat.css'
import '../room/bold-thread.css'
import '../room/bold-room.css'
import '../direct/bold-direct.css'
import '../chats/chats.css'
import './home.css'

const Note = ({ alert = false, children }: { alert?: boolean; children: string }) => (
  <p className="bold-stream-note bold-home-note" role={alert ? 'alert' : 'status'}>
    {children}
  </p>
)

/** Home (RT.U5-1): the one ongoing chat with the main agent, or who that shall be. */
export const HomePage = () => (
  <>
    <ReadHomeWork />
    <OpenHome />
  </>
)
function OpenHome() {
  const { data: home, status } = useStreamQuery(homeQuery)
  const agents = useStreamQuery(agentsQuery)
  if (!home && status === 'error') return <Note alert>Couldn’t load Home. Try again.</Note>
  if (!agents.data && agents.status === 'error')
    return <Note alert>Couldn’t load your agents. Try again.</Note>
  if (!home || !agents.data) return <Note>Opening Home…</Note>
  const main = agents.data.find(({ id }) => id === home.main?.agentId)
  const candidates = agents.data.filter(({ id }) => home.candidates.includes(id))
  if (!home.main || !main) return <ChooseMain candidates={candidates} />
  return (
    <MainHome
      key={main.id}
      home={home}
      main={main}
      agents={agents.data}
      candidates={candidates}
      jobId={home.main.jobId}
    />
  )
}

function MainHome({
  jobId,
  ...rest
}: {
  home: Home
  main: AgentSummary
  agents: AgentSummary[]
  candidates: AgentSummary[]
  jobId: string
}) {
  const direct = useStreamQuery(useMemo(() => directChatsQuery(rest.main.id), [rest.main.id]))
  const room = direct.data?.room
  const chat = direct.data?.chats.find(({ id }) => id === jobId)
  if (room && chat) return <HomeChat {...rest} room={room} chat={chat} />
  if (direct.status === 'error') return <Note alert>Couldn’t load this chat. Try again.</Note>
  return <Note>Opening Home…</Note>
}
