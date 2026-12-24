import {
  TelegramCodeSchema,
  TelegramSettingSchema,
  type PutModelKeyRequest,
  type PutTelegramRequest,
  type TelegramApprovalsRequest,
  type TelegramSetting,
} from '@score/contract'
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { send } from '../providers/provider-queries.ts'

// The routes of the card "Telegram" (contract section 32).

const PATH = 'settings/telegram'
/** Somebody is about to write to the bot and looks at the card meanwhile. */
const SOON_MS = 2_000
const NOW_AND_THEN_MS = 20_000

export const telegramQuery = {
  queryKey: ['telegram'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    TelegramSettingSchema.parse(await apiFetch(PATH, { signal })),
  refetchInterval: ({ state: { data } }: { state: { data: TelegramSetting | undefined } }) => {
    if (!data?.bot) return false as const
    return !data.person && (data.codeUntil || data.asks) ? SOON_MS : NOW_AND_THEN_MS
  },
}
/** Every change answers with the whole setting as it is then. */
async function change(client: QueryClient, path: string, method: string, body?: unknown) {
  const setting = TelegramSettingSchema.parse(await apiFetch(PATH + path, send(method, body)))
  // One that was asked for before this change would bring back what was.
  await client.cancelQueries({ queryKey: telegramQuery.queryKey })
  client.setQueryData<TelegramSetting>(telegramQuery.queryKey, setting)
  return setting
}

// Plain functions, not mutations: React Query keeps what a mutation was called with, and the token, the password and the code
// must not be in any cache.
export const putBotToken = (client: QueryClient, body: PutModelKeyRequest) =>
  change(client, '/key', 'PUT', body)
export const disconnectBot = (client: QueryClient, password: string) =>
  change(client, '', 'DELETE', { password })
export const confirmPerson = (client: QueryClient, userId: number, password: string) =>
  change(client, '/link/confirm', 'POST', { userId, password })
export const unlinkPerson = (client: QueryClient) => change(client, '/link', 'DELETE')
export const putApprovals = (client: QueryClient, body: TelegramApprovalsRequest) =>
  change(client, '/approvals', 'PUT', body)
export async function newLinkCode(client: QueryClient) {
  const code = TelegramCodeSchema.parse(await apiFetch(`${PATH}/link`, send('POST')))
  void client.invalidateQueries({ queryKey: telegramQuery.queryKey })
  return code
}

export function useTelegramActions() {
  const client = useQueryClient()
  return {
    choose: useMutation({
      mutationFn: (body: PutTelegramRequest) => change(client, '', 'PUT', body),
    }),
    again: useMutation({ mutationFn: () => change(client, '/again', 'POST') }),
    notMe: useMutation({ mutationFn: () => change(client, '/link/asked', 'DELETE') }),
  }
}
