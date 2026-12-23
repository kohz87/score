import { StepResultSchema } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { apiFetch } from '../../data/api.ts'
import { MessagePlaceContext } from './message-files.ts'

/**
 * The whole result of a step (RT.U1-13), read when the step is opened: the message holds the first 500 bytes only. It
 * never changes, so it is read once.
 */
export function useStepResult(step: number, open: boolean) {
  const place = useContext(MessagePlaceContext)
  const [roomId, messageId] = [place?.roomId ?? '', place?.messageId ?? '']
  const { data, isError } = useQuery({
    queryKey: ['chat', 'step-result', roomId, messageId, step],
    enabled: open && place !== null,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const path = `rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}/steps/${step}`
      return StepResultSchema.parse(await apiFetch(path, { signal })).text
    },
  })
  return { text: data, failed: isError || place === null }
}
