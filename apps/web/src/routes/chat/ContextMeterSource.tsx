import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useOnReconnect, useStreamQuery, useStreamQueryRefetch } from '../../data/query-client.ts'
import {
  fetchSessionContext,
  nextMoment,
  roomSessionId,
  sessionContextQuery,
  type SessionContextState,
} from './room-actions.ts'
import { ChatSize } from '../../bold/context/ChatSize.tsx'
import { MeterView } from './ContextMeterView.tsx'
import type { MeterProps } from './context-meter-types.ts'

export function Streamed(props: MeterProps) {
  const sessionId = props.sessionId ?? roomSessionId(props.roomId, props.agentId)
  const definition = useMemo(
    () => sessionContextQuery(props.agentId, sessionId),
    [props.agentId, sessionId],
  )
  const state = useStreamQuery(definition)
  const refetch = useStreamQueryRefetch(definition)
  useOnReconnect(refetch)
  const View = props.program ? ChatSize : MeterView
  return <View {...props} data={state.data} refetch={() => void refetch()} />
}

export function Polled(props: MeterProps) {
  const sessionId = props.sessionId ?? roomSessionId(props.roomId, props.agentId)
  const query = useQuery({
    queryKey: ['chat', 'session-context', props.agentId, sessionId],
    queryFn: async (): Promise<SessionContextState> => ({
      began: nextMoment(),
      context: await fetchSessionContext(props.agentId, sessionId),
      compaction: null,
    }),
    staleTime: 15_000,
    retry: false,
  })
  const View = props.program ? ChatSize : MeterView
  return <View {...props} data={query.data} refetch={() => void query.refetch()} />
}
