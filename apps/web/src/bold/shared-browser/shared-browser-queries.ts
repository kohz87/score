import {
  ScreensStatusSchema,
  SharedBrowserSettingsSchema,
  SharedBrowserStepsSchema,
  type SharedBrowserSettings,
  type WatchFrame,
} from '@score/contract'
import { ApiError, apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { defineStreamQuery } from '../../data/resync.ts'

// The shared browser and what the screens reached (contract section 27). What needs the password is a plain function, not a
// mutation: React Query keeps what a mutation was called with.

export const sharedBrowserQuery = {
  queryKey: ['settings', 'shared-browser'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    SharedBrowserSettingsSchema.parse(await apiFetch('settings/shared-browser', { signal })),
  retry: false,
}

/** A Score that can't offer one, which isn't the same as one that is off. */
export const notOffered = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 501)

const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Idempotency-Key': newId() },
  body: JSON.stringify(body),
})
export const turnSharedBrowser = async (
  on: boolean,
  password?: string,
): Promise<SharedBrowserSettings> =>
  SharedBrowserSettingsSchema.parse(
    await apiFetch('settings/shared-browser', send('PUT', on ? { on, password } : { on })),
  )
export const forgetSharedBrowser = (password: string) =>
  apiFetch('shared-browser/forget', send('POST', { password }))

const STEPS = 30
/** Each agent counts its own steps, so two agents' may have the same number. */
export function withStep(steps: WatchFrame[], frame: WatchFrame): WatchFrame[] {
  const others = steps.filter(({ agentId, seq }) => agentId !== frame.agentId || seq !== frame.seq)
  return [...others, frame]
    .sort((a, b) => (a.at === b.at ? a.seq - b.seq : a.at < b.at ? -1 : 1))
    .slice(-STEPS)
}
export const sharedStepsQuery = defineStreamQuery<WatchFrame[]>({
  key: ['shared-browser', 'steps'],
  async fetch(signal) {
    const { asOfSeq, items } = SharedBrowserStepsSchema.parse(
      await apiFetch('shared-browser/steps', { signal }),
    )
    return { asOfSeq, data: items }
  },
  types: ['watch.frame'],
  reduce: (steps, event) =>
    event.type === 'watch.frame' && event.data.browser?.shared
      ? withStep(steps, event.data)
      : steps,
})

export const screensStatusQuery = {
  queryKey: ['settings', 'screens'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    ScreensStatusSchema.parse(await apiFetch('settings/screens', { signal })),
  retry: false,
}
