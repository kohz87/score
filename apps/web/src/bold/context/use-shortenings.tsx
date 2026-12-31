import type { AgentSummary, Message } from '@score/contract'
import { useEffect, useMemo, type ReactNode } from 'react'
import { useStreamQueryList, useStreamQueryRefetch } from '../../data/query-client.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { programOf } from './program-of.ts'
import { ShortenedLine } from './ShortenedLine.tsx'
import { shorteningsQuery, type WithinReplies } from './shortenings.ts'

const NONE: { between: { id: string; at: string; node: ReactNode }[]; within: WithinReplies } = {
  between: [],
  within: new Map(),
}

/** The lines where the chats of a room were shortened: between two messages, or within the reply in which it happened. */
export function useShortenings({
  roomId,
  agents,
  onlyJobId,
  first,
}: {
  roomId: string
  agents: readonly AgentSummary[]
  onlyJobId: string | null
  /** The oldest message that is loaded, while there are older ones: no line stands before it. */
  first: Message | undefined
}) {
  const definition = useMemo(() => shorteningsQuery(roomId), [roomId])
  const asks = agents.some((agent) => programOf(agent)?.tellsSize)
  const [state] = useStreamQueryList(useMemo(() => (asks ? [definition] : []), [asks, definition]))
  const refetch = useStreamQueryRefetch(definition)
  const stale = state?.data?.stale ?? false
  useEffect(() => {
    if (stale) void refetch()
  }, [refetch, stale])
  const items = state?.data?.items
  const several = state?.data?.several ?? false
  const since = first?.createdAt ?? ''
  return useMemo(() => {
    if (!items?.length) return NONE
    const between: typeof NONE.between = []
    const within = new Map<string, { at: number; node: ReactNode }[]>()
    for (const item of items) {
      if (onlyJobId !== null && item.jobId !== onlyJobId) continue
      const agent = agents.find(({ id }) => id === item.agentId)
      const node = (
        <ShortenedLine
          key={item.id}
          item={item}
          name={agent ? agentDisplayName(agent) : item.agentId}
          isNamed={item.inGoal || several}
        />
      )
      if (item.messageId !== null) {
        const its = within.get(item.messageId) ?? []
        within.set(item.messageId, [...its, { at: item.textAt ?? 0, node }])
      } else if (item.at >= since) between.push({ id: item.id, at: item.at, node })
    }
    return { between, within }
  }, [agents, items, onlyJobId, several, since])
}
