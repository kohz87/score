import {
  KeyReadersResponseSchema,
  ModelProviderSchema,
  ModelProvidersResponseSchema,
  PersonPricesResponseSchema,
  PriceStatusSchema,
  ProviderModelsResponseSchema,
  WebSearchSettingSchema,
  type CreateModelProviderRequest,
  type ModelProvider,
  type PutPersonPriceRequest,
  type PutModelKeyRequest,
  type WebSearchChoice,
} from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'

// The routes of Score's own model providers and prices (contract section 23).

const pathOf = (id: string) => `model-providers/${encodeURIComponent(id)}`
const send = (method: string, body?: unknown, key: string = newId()): RequestInit => ({
  method,
  headers: { 'Idempotency-Key': key },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

export const providersQuery = {
  queryKey: ['model-providers'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    ModelProvidersResponseSchema.parse(await apiFetch('model-providers', { signal })).items,
}
export const useModelProviders = (enabled = true) => useQuery({ ...providersQuery, enabled })

/** Asked afresh each time the panel opens and never kept: the list the person agrees to is the one of now. */
export const keyReadersQuery = {
  queryKey: ['key-readers'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    KeyReadersResponseSchema.parse(await apiFetch('model-providers/key-readers', { signal })).items,
  staleTime: 0,
  gcTime: 0,
  retry: false,
}

export const providerModelsQuery = (id: string) => ({
  queryKey: ['model-providers', id, 'models'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    ProviderModelsResponseSchema.parse(await apiFetch(`${pathOf(id)}/models`, { signal })).items,
  staleTime: 5 * 60_000,
  retry: false,
})
export const useProviderModels = (id: string | undefined) =>
  useQuery({ ...providerModelsQuery(id ?? ''), enabled: Boolean(id) })

export function useAddProvider() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ body, key }: { body: CreateModelProviderRequest; key: string }) =>
      ModelProviderSchema.parse(await apiFetch('model-providers', send('POST', body, key))),
    onSuccess: () => client.invalidateQueries({ queryKey: providersQuery.queryKey }),
  })
}
export function useRemoveProvider() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiFetch(pathOf(id), send('DELETE')),
    onSettled: () => client.invalidateQueries({ queryKey: providersQuery.queryKey }),
  })
}

// Plain functions, not mutations: React Query keeps what a mutation was called with, and a key or a password must not be
// in any cache.
export const putKey = async (id: string, body: PutModelKeyRequest): Promise<ModelProvider> =>
  ModelProviderSchema.parse(await apiFetch(`${pathOf(id)}/key`, send('PUT', body)))
export const deleteKey = async (id: string, password: string): Promise<ModelProvider> =>
  ModelProviderSchema.parse(await apiFetch(`${pathOf(id)}/key`, send('DELETE', { password })))

export const priceStatusQuery = {
  queryKey: ['prices'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    PriceStatusSchema.parse(await apiFetch('settings/prices', { signal })),
}
export function usePriceActions() {
  const client = useQueryClient()
  const keep = (status: unknown) => client.setQueryData(priceStatusQuery.queryKey, status)
  const daily = useMutation({
    mutationFn: async (updateDaily: boolean) =>
      PriceStatusSchema.parse(await apiFetch('settings/prices', send('PUT', { updateDaily }))),
    onSuccess: keep,
  })
  const check = useMutation({
    mutationFn: async () =>
      PriceStatusSchema.parse(await apiFetch('settings/prices/check', send('POST'))),
    onSuccess: keep,
    onError: () => client.invalidateQueries({ queryKey: priceStatusQuery.queryKey }),
  })
  return { daily, check }
}

/** Under the connections: a key that comes or goes changes what can search. */
export const webSearchQuery = {
  queryKey: ['model-providers', 'web-search'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    WebSearchSettingSchema.parse(await apiFetch('settings/web-search', { signal })),
}
export function useChooseWebSearch() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (choice: WebSearchChoice) =>
      WebSearchSettingSchema.parse(await apiFetch('settings/web-search', send('PUT', choice))),
    onSuccess: (setting) => client.setQueryData(webSearchQuery.queryKey, setting),
    onError: () => client.invalidateQueries({ queryKey: webSearchQuery.queryKey }),
  })
}

export const personPricesQuery = (id: string) => ({
  queryKey: ['model-providers', id, 'prices'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    PersonPricesResponseSchema.parse(await apiFetch(`${pathOf(id)}/prices`, { signal })),
})
export function useSavePersonPrice(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: PutPersonPriceRequest) =>
      apiFetch(`${pathOf(id)}/prices`, send('PUT', body)),
    onSuccess: () => client.invalidateQueries({ queryKey: personPricesQuery(id).queryKey }),
  })
}
