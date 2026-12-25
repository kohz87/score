import {
  HomeLookingChoicesSchema,
  HomeLookingResponseSchema,
  PressSuggestionResponseSchema,
  type HomeLookingResponse,
  type PressSuggestionRequest,
  type PutHomeLookingRequest,
} from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { apiFetch } from '../../data/api.ts'
import { useStream, useStreamQuery, useStreamQueryRefetch } from '../../data/query-client.ts'
import { defineStreamQuery } from '../../data/resync.ts'

export type HomeLook = Pick<HomeLookingResponse, 'main'>

/** Looking around, its suggestions and the morning brief (contract section 31). Null: there is no main agent. */
export const lookingQuery = defineStreamQuery<HomeLook>({
  key: ['bold', 'home', 'looking'],
  fetch: async (signal) => {
    const { asOfSeq, main } = HomeLookingResponseSchema.parse(
      await apiFetch('home/looking', signal ? { signal } : undefined),
    )
    return { asOfSeq, data: { main } }
  },
  types: ['home.changed'],
  reduce: (data, event) =>
    event.type === 'home.changed' && event.data.main !== (data.main?.agentId ?? null)
      ? { main: null }
      : data,
})

/** One read for what happens together. */
const SETTLE_MS = 300
/** What can end a line of what waits, or bring a suggestion to its end. */
const CHANGES = /^(home\.changed|task\.upserted|(approval|question)\..+|exchange\.upserted)$/

export function useLooking() {
  const looking = useStreamQuery(lookingQuery)
  const again = useStreamQueryRefetch(lookingQuery)
  const stream = useStream()
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = stream.subscribe(({ type }) => {
      if (!CHANGES.test(type)) return
      timer ??= setTimeout(() => {
        timer = undefined
        void again()
      }, SETTLE_MS)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [again, stream])
  return { ...looking, again }
}

/** What can be chosen: it asks the connections for their models, so only a page that shows them reads it. */
export const useLookingChoices = (agentId: string, wanted: boolean) =>
  useQuery({
    queryKey: ['bold', 'home', 'looking', 'choices', agentId],
    queryFn: async ({ signal }) =>
      HomeLookingChoicesSchema.parse(await apiFetch('home/looking/choices', { signal })),
    enabled: wanted,
    retry: false,
  })

export async function putLooking(change: PutHomeLookingRequest): Promise<void> {
  await apiFetch('home/looking', { method: 'PUT', body: JSON.stringify(change) })
}

export const pressSuggestion = async (id: string, press: PressSuggestionRequest) =>
  PressSuggestionResponseSchema.parse(
    await apiFetch(`home/suggestions/${encodeURIComponent(id)}`, {
      method: 'POST',
      body: JSON.stringify(press),
    }),
  )
