import { ChatTagText } from '../models/ChatTagText.tsx'
import { isAmberChat } from '../models/model-model.ts'
import { useStreamQuery } from '../../data/query-client.ts'
import { allModelsQuery, chatModelOf } from '../models/model-queries.ts'
import { allEffortsQuery, chatEffortOf } from './effort-queries.ts'

/** The chat list's small "model · effort" tag beside a one-to-one's name, when this chat sets either. */
export function ChatRowEffort({ roomId, agentId }: { roomId: string; agentId: string }) {
  const here = (item: { roomId: string }) => item.roomId === roomId
  const efforts = useStreamQuery(allEffortsQuery).data ?? []
  const models = useStreamQuery(allModelsQuery).data ?? []
  const current = chatEffortOf(efforts.filter(here), agentId)
  const model = chatModelOf(models.filter(here), agentId)
  if (current === null && model === null) return null
  return (
    <span
      className={`bold-effort-level bold-chat-effort${isAmberChat(model, current) ? ' bold-effort--max' : ''}`}
    >
      <ChatTagText model={model} effort={current} />
    </span>
  )
}
