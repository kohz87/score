import {
  HomeRulesResponseSchema,
  type HomeRulesResponse,
  type PutHomeRuleRequest,
  type PutStartAnywayRequest,
} from '@score/contract'
import { useEffect } from 'react'
import { apiFetch } from '../../data/api.ts'
import { useStream, useStreamQuery, useStreamQueryRefetch } from '../../data/query-client.ts'
import { defineStreamQuery } from '../../data/resync.ts'

export type MainRules = Pick<HomeRulesResponse, 'main'>

/** What the main agent may do by itself (contract section 31). Null: there is no main agent. */
export const mainRulesQuery = defineStreamQuery<MainRules>({
  key: ['bold', 'home', 'rules'],
  fetch: async (signal) => {
    const { asOfSeq, main } = HomeRulesResponseSchema.parse(
      await apiFetch('home/rules', signal ? { signal } : undefined),
    )
    return { asOfSeq, data: { main } }
  },
  types: ['home.changed'],
  reduce: (data, event) =>
    event.type === 'home.changed' && event.data.main !== (data.main?.agentId ?? null)
      ? { main: null }
      : data,
})

/** The rules, read again whenever Home changes: another window may have set one, or chosen another main agent. */
export function useMainRules() {
  const rules = useStreamQuery(mainRulesQuery)
  const again = useStreamQueryRefetch(mainRulesQuery)
  const stream = useStream()
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type === 'home.changed') void again()
      }),
    [again, stream],
  )
  return { ...rules, again }
}

export async function putMainRule(change: PutHomeRuleRequest): Promise<void> {
  await apiFetch('home/rules', { method: 'PUT', body: JSON.stringify(change) })
}

export async function putStartAnyway(change: PutStartAnywayRequest): Promise<void> {
  await apiFetch('home/start-anyway', { method: 'PUT', body: JSON.stringify(change) })
}
