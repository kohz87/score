import { HomeResponseSchema, type HomeResponse, type HomeSent } from '@score/contract'
import { useCallback, useEffect, useMemo } from 'react'
import { apiFetch } from '../../data/api.ts'
import { useStream, useStreamQuery, useStreamQueryRefetch } from '../../data/query-client.ts'
import { defineStreamQuery } from '../../data/resync.ts'
import { canTalkTo } from '../bold-agents.ts'

export type Home = Omit<HomeResponse, 'asOfSeq'>

async function read(signal?: AbortSignal) {
  const { asOfSeq, ...data } = HomeResponseSchema.parse(
    await apiFetch('home', signal ? { signal } : undefined),
  )
  return { asOfSeq, data }
}

/** Home (contract section 31). An event only says that something changed: `useHomeKept` reads it again. */
export const homeQuery = defineStreamQuery<Home>({
  key: ['bold', 'home'],
  fetch: read,
  types: ['home.changed'],
  reduce: (data, event) =>
    event.type === 'home.changed' && event.data.main === null
      ? { ...data, main: null, passed: [], sent: [] }
      : data,
})

/** Null: none. The events tell every open window. */
export async function chooseMain(agentId: string | null): Promise<void> {
  await apiFetch('home/main', { method: 'PUT', body: JSON.stringify({ agentId }) })
}

/** A chat with nothing in it yet, beside the old one, which stays among the main agent's chats. */
export async function newMainChat(): Promise<void> {
  await apiFetch('home/new-chat', { method: 'POST' })
}

const KNOWN = 'score:has-main-agent'
/** Whether this device last saw a main agent: what to wait for while Score opens. */
export function hadMain(): boolean {
  try {
    return localStorage.getItem(KNOWN) === '1'
  } catch {
    return false
  }
}
function keepKnown(has: boolean) {
  try {
    if (has) localStorage.setItem(KNOWN, '1')
    else localStorage.removeItem(KNOWN)
  } catch {
    // Private windows can refuse it: Score then opens on Chats first.
  }
}

/** Home, read again whenever it changes. The shell keeps it for all pages. */
export function useHomeKept() {
  const home = useStreamQuery(homeQuery)
  const again = useStreamQueryRefetch(homeQuery)
  const stream = useStream()
  const mainId = home.data?.main?.agentId ?? null
  const known = home.data !== undefined
  useEffect(() => {
    if (known) keepKnown(mainId !== null)
  }, [known, mainId])
  useEffect(
    () =>
      stream.subscribe((event) => {
        const changed =
          event.type === 'home.changed' ||
          (event.type === 'agent.updated' && event.data.id === mainId && !canTalkTo(event.data))
        if (changed) void again()
      }),
    [again, mainId, stream],
  )
  return home
}

/** How soon an answer that came shows on Home: one read for what happens together. */
const SETTLE_MS = 200

/** Reads Home again when something happens in a chat it wrote to: the answer stands there, and Home shows it. */
export function useAnswers(sent: readonly HomeSent[]) {
  const stream = useStream()
  const refetch = useStreamQueryRefetch(homeQuery)
  const again = useCallback(() => void refetch(), [refetch])
  const rooms = useMemo(
    () => [...new Set(sent.map(({ roomId }) => roomId))].sort().join('\u0000'),
    [sent],
  )
  useEffect(() => {
    if (!rooms) return
    const watched = new Set(rooms.split('\u0000'))
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = stream.subscribe((event) => {
      if (
        event.type !== 'message.created' &&
        event.type !== 'message.completed' &&
        event.type !== 'message.updated' &&
        event.type !== 'message.deleted'
      )
        return
      if (!watched.has(event.data.roomId)) return
      timer ??= setTimeout(() => {
        timer = undefined
        again()
      }, SETTLE_MS)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [again, rooms, stream])
}
