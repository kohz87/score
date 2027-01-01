import {
  AppUpdatesSchema,
  DevicesSchema,
  PhoneLinkCodeSchema,
  type ConfirmPhoneRequest,
  type Devices,
  type PutDoorAddressRequest,
  type PutDoorRequest,
} from '@score/contract'
import type { QueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { send } from '../providers/provider-queries.ts'

// The routes of Settings › Devices (contract section 33).

const PATH = 'settings/devices'
/** The server ends the code when nobody asks any more, so this is also what keeps it alive while it is on the screen. */
const LINKING_MS = 1_500
const NOW_AND_THEN_MS = 15_000

export const devicesQuery = {
  queryKey: ['devices'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    DevicesSchema.parse(await apiFetch(PATH, { signal })),
  refetchInterval: ({ state: { data } }: { state: { data: Devices | undefined } }) =>
    data?.link ? LINKING_MS : NOW_AND_THEN_MS,
}
/** Every change answers with all of it as it is then. */
async function change(client: QueryClient, path: string, method: string, body?: unknown) {
  const devices = DevicesSchema.parse(await apiFetch(PATH + path, send(method, body)))
  // One that was asked for before this change would bring back what was.
  await client.cancelQueries({ queryKey: devicesQuery.queryKey })
  client.setQueryData<Devices>(devicesQuery.queryKey, devices)
  return devices
}

// Plain functions, not mutations: React Query keeps what a mutation was called with, and neither the password nor the code
// belongs in a cache.
export const putDoor = (client: QueryClient, body: PutDoorRequest) =>
  change(client, '/door', 'PUT', body)
export const putAddress = (client: QueryClient, body: PutDoorAddressRequest) =>
  change(client, '/address', 'PUT', body)
export const startAnew = (client: QueryClient, password: string) =>
  change(client, '/renew', 'POST', { password })
export const removePhone = (client: QueryClient, id: string) =>
  change(client, `/phones/${id}`, 'DELETE')
export const confirmPhone = (client: QueryClient, body: ConfirmPhoneRequest) =>
  change(client, '/link/confirm', 'POST', body)
export const endLink = (client: QueryClient) => change(client, '/link', 'DELETE')
export async function newLink(client: QueryClient, password: string) {
  const code = PhoneLinkCodeSchema.parse(await apiFetch(`${PATH}/link`, send('POST', { password })))
  await client.invalidateQueries({ queryKey: devicesQuery.queryKey })
  return code
}

export const appUpdatesQuery = {
  queryKey: ['app-updates'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    AppUpdatesSchema.parse(await apiFetch(`${PATH}/app`, { signal })),
}
async function changeApp(client: QueryClient, path: string, method: string, body?: unknown) {
  const updates = AppUpdatesSchema.parse(await apiFetch(PATH + path, send(method, body)))
  await client.cancelQueries({ queryKey: appUpdatesQuery.queryKey })
  client.setQueryData(appUpdatesQuery.queryKey, updates)
}
export const putAppUpdates = (client: QueryClient, on: boolean) =>
  changeApp(client, '/app', 'PUT', { on })
export const checkForApp = (client: QueryClient) => changeApp(client, '/app/check', 'POST')
