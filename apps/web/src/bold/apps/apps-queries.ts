import {
  AppDetailSchema,
  AppListSchema,
  type AppDetail,
  type AppList,
  type AppPatch,
} from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { useStream } from '../../data/query-client.ts'
import { useIdempotencyKeys } from '../repeating/idempotency-keys.ts'

// The list of apps, one app, and every change a person makes to one (RT.U3-7; contract section 29).

const LIST = ['apps', 'list'] as const
const keyOf = (id: string) => ['apps', 'one', id] as const
export const appPath = (id: string, rest = '') => `apps/${encodeURIComponent(id)}${rest}`

const readApp = async (id: string, signal?: AbortSignal) =>
  AppDetailSchema.parse(await apiFetch(appPath(id), { signal: signal ?? null }))

/** Reads again what an event says has changed. What happened without a connection isn't told again. */
function useNewsOf(id: string | null) {
  const stream = useStream()
  const client = useQueryClient()
  useEffect(() => {
    const queryKey = id === null ? LIST : keyOf(id)
    const anew = () => void client.invalidateQueries({ queryKey })
    const ends = [
      stream.subscribe((event) => {
        if (event.type === 'app.upserted' && (id === null || event.data.id === id)) anew()
        if (event.type === 'app.data.changed' && event.data.id === id) anew()
      }),
      stream.onControl(({ first }) => {
        if (!first) anew()
      }),
    ]
    return () => ends.forEach((end) => end())
  }, [stream, client, id])
}

/** After an act that isn't a change of the app itself. */
export function useReadAgain(id: string) {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: keyOf(id) })
}

const listQuery = {
  queryKey: LIST,
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    AppListSchema.parse(await apiFetch('apps', { signal })),
  retry: (count: number, error: unknown) => count < 1 && !isGone(error),
}
export function useApps() {
  useNewsOf(null)
  return useQuery({ ...listQuery, select: ({ apps }) => apps })
}
/** Whether the pictures of the apps can run in this browser. */
export const usePicturesRun = () =>
  useQuery({ ...listQuery, select: ({ scripts }) => scripts.run }).data ?? false
export function useApp(id: string) {
  useNewsOf(id)
  return useQuery({
    queryKey: keyOf(id),
    queryFn: ({ signal }) => readApp(id, signal),
    retry: (count, error) => count < 1 && !isGone(error),
  })
}

export const isGone = (error: unknown): boolean => error instanceof ApiError && error.status === 404

/** Whether an app is as the patch wants it: after a lost answer that says whether it was saved. */
export function holds(patch: AppPatch, app: AppDetail): boolean {
  const { refresh, ...rest } = patch
  // Which time a job runs at doesn't stand in the app.
  if (typeof refresh === 'object' && 'schedule' in refresh) return false
  return Object.entries({ ...rest, ...(refresh !== undefined && { refresh }) }).every(
    ([name, value]) => sameJson(value, app[name as keyof AppDetail]),
  )
}
const sorted = (_: string, value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value
export const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a, sorted) === JSON.stringify(b, sorted)

/** The server said no, and why. Anything else is an answer that went missing. */
export const refusalOf = (error: unknown): string | null =>
  error instanceof ApiError && error.status >= 400 && error.status < 500 ? error.message : null
export const LOST = 'Score didn’t answer, so this may not have been saved. Try again.'

/**
 * Score has answered, and would answer the same key the same way for a day: the next try is a new one. After a lost answer,
 * or while the first try still runs, the key keeps the act from being done twice.
 */
export const isAnswer = (error: unknown): boolean =>
  error instanceof ApiError &&
  error.status > 0 &&
  !['idempotency_pending', 'request_failed'].includes(error.code)

/** The change of each app that is on its way: the next waits, so that no older answer lands on a newer one. */
const changing = new Map<string, Promise<unknown>>()
function inOrder<T>(id: string, run: () => Promise<T>): Promise<T> {
  const mine = (changing.get(id) ?? Promise.resolve()).then(run, run)
  changing.set(id, mine)
  const over = () => {
    if (changing.get(id) === mine) changing.delete(id)
  }
  mine.then(over, over)
  return mine
}

interface Change {
  method: 'POST' | 'PATCH' | 'DELETE'
  /** After the app's own address. */
  rest?: string
  body?: object
  /** Whether it was done, seen from the app as it is after a lost answer. */
  done?: (app: AppDetail) => boolean
}

/** One place of a page that changes an app: what goes wrong is said there. */
export function useAppChange(id: string) {
  const client = useQueryClient()
  const keys = useIdempotencyKeys()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function known(app: AppDetail) {
    // A read that began before the change would bring back what was.
    await client.cancelQueries({ queryKey: keyOf(id) })
    client.setQueryData(keyOf(id), app)
    void client.invalidateQueries({ queryKey: LIST })
    return true
  }
  /** Whether it was saved. */
  async function send({ method, rest, body, done }: Change): Promise<boolean> {
    setBusy(true)
    setProblem(null)
    const slot = `${method} ${rest ?? ''}`
    try {
      const answer = await inOrder(id, () =>
        apiFetch(appPath(id, rest), {
          method,
          headers: { 'Idempotency-Key': keys.take(slot, body) },
          ...(body && { body: JSON.stringify(body) }),
        }),
      )
      keys.done(slot)
      return await known(AppDetailSchema.parse(answer))
    } catch (failure) {
      if (isAnswer(failure)) keys.done(slot)
      const refused = refusalOf(failure)
      const now = await readApp(id).catch(() => null)
      if (now) {
        await known(now)
        if (refused === null && done?.(now)) return true
      }
      setProblem(refused ?? LOST)
      return false
    } finally {
      setBusy(false)
    }
  }
  return {
    busy,
    problem,
    send,
    save: (patch: AppPatch) =>
      send({ method: 'PATCH', body: patch, done: (app) => holds(patch, app) }),
  }
}

/** Deletes an app, or brings it back. Both may be asked for twice. */
export function useDeleting() {
  const client = useQueryClient()
  const forget = async (id: string) => {
    client.setQueryData<AppList>(
      LIST,
      (list) => list && { ...list, apps: list.apps.filter((app) => app.id !== id) },
    )
    await client.invalidateQueries({ queryKey: LIST })
  }
  return {
    async remove(id: string) {
      try {
        await inOrder(id, () => apiFetch(appPath(id), { method: 'DELETE' }))
      } catch (failure) {
        if (!isGone(failure)) throw failure
      }
      await forget(id)
    },
    async undelete(id: string) {
      const app = AppDetailSchema.parse(
        await apiFetch(appPath(id, '/undelete'), { method: 'POST' }),
      )
      client.setQueryData(keyOf(id), app)
      await client.invalidateQueries({ queryKey: LIST })
    },
  }
}
