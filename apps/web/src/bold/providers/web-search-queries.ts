import {
  SearxngTestSchema,
  WebSearchSettingSchema,
  type PutModelKeyRequest,
  type PutSearxngRequest,
  type WebSearchChoice,
  type WebSearchSetting,
} from '@score/contract'
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { send } from './provider-queries.ts'

// The routes of the setting "Web search" (contract section 24).

const PATH = 'settings/web-search'

/** Under the connections: a key that comes or goes changes what can search. */
export const webSearchQuery = {
  queryKey: ['model-providers', 'web-search'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    WebSearchSettingSchema.parse(await apiFetch(PATH, { signal })),
}
/** Every change answers with the whole setting as it is then. */
const change = async (client: QueryClient, path: string, init: RequestInit) => {
  const setting = WebSearchSettingSchema.parse(await apiFetch(path, init))
  client.setQueryData<WebSearchSetting>(webSearchQuery.queryKey, setting)
  return setting
}

export function useChooseWebSearch() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (choice: WebSearchChoice) => change(client, PATH, send('PUT', choice)),
    onError: () => client.invalidateQueries({ queryKey: webSearchQuery.queryKey }),
  })
}

// Plain functions, not mutations: React Query keeps what a mutation was called with (as in provider-queries.ts).
export const putTavilyKey = (client: QueryClient, body: PutModelKeyRequest) =>
  change(client, `${PATH}/tavily/key`, send('PUT', body))
export const deleteTavilyKey = (client: QueryClient, password: string) =>
  change(client, `${PATH}/tavily/key`, send('DELETE', { password }))

export function useSearxng() {
  const client = useQueryClient()
  return {
    save: useMutation({
      mutationFn: (body: PutSearxngRequest) => change(client, `${PATH}/searxng`, send('PUT', body)),
    }),
    remove: useMutation({
      mutationFn: () => change(client, `${PATH}/searxng`, send('DELETE')),
    }),
    test: useMutation({
      mutationFn: async () =>
        SearxngTestSchema.parse(await apiFetch(`${PATH}/searxng/test`, send('POST'))).result,
    }),
  }
}
