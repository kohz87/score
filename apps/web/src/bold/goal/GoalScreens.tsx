import type { GoalAgent } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useStreamQuery } from '../../data/query-client.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { botScreenQuery, useWatchOverview } from '../../routes/watch/watch-queries.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { ScreenCard } from '../screens/ScreenCards.tsx'
import '../bold-screens.css'

const POLL_MS = 5000

/** In Results: the screens on which the goal's agents look at the app, live, and each the way to its page (decision 263). */
export function GoalScreens({ agents }: { agents: readonly GoalAgent[] }) {
  return agents.map(({ agentId }) => <OneScreen key={agentId} agentId={agentId} />)
}

function OneScreen({ agentId }: { agentId: string }) {
  const agent = useStreamQuery(agentsQuery).data?.find(({ id }) => id === agentId)
  const bot = useQuery({
    ...botScreenQuery(agentId),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
  })
  const overview = useWatchOverview().items?.find((entry) => entry.agent.id === agentId)
  if (!agent) return null
  return (
    <ScreenCard
      card={{ agent, name: agentDisplayName(agent), bot: bot.data, unknown: bot.isError, overview }}
    />
  )
}
