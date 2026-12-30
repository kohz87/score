import { LinuxDesktopDriverSchema, type LinuxDesktopDriver } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { apiFetch } from '../../data/api.ts'
import { sandboxStatusQuery } from '../agent-page/place-queries.ts'

// The program that operates a Linux desktop (contract section 27, decision 264). What needs the password is a plain function, not a
// mutation: React Query keeps what a mutation was called with.

const PATH = 'settings/linux-desktop/driver'
export const driverQuery = {
  queryKey: ['settings', 'linux-desktop-driver'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    LinuxDesktopDriverSchema.parse(await apiFetch(PATH, { signal })),
  retry: false,
}
export const fetchDriver = async (password: string): Promise<LinuxDesktopDriver> =>
  LinuxDesktopDriverSchema.parse(
    await apiFetch(PATH, { method: 'POST', body: JSON.stringify({ password }) }),
  )
/** Also stops one that is on its way. */
export const removeDriver = async (): Promise<LinuxDesktopDriver> =>
  LinuxDesktopDriverSchema.parse(await apiFetch(PATH, { method: 'DELETE' }))

const ASK_MS = 500

/** How it stands, asked again and again while it is on its way. */
export function useDriver() {
  const client = useQueryClient()
  const driver = useQuery({
    ...driverQuery,
    refetchInterval: ({ state }) => (state.data?.state === 'downloading' ? ASK_MS : false),
  })
  const state = driver.data?.state
  const before = useRef(state)
  useEffect(() => {
    if (before.current && state && before.current !== state) {
      // Whether a desktop can start here hangs on it. Until the server has looked again nothing else is known to be in the way.
      const key = sandboxStatusQuery.queryKey
      client.setQueryData<{ desktop?: object }>(
        key,
        (old) => old && { ...old, desktop: { ready: state === 'ready', reason: null } },
      )
      void client.invalidateQueries({ queryKey: key })
    }
    before.current = state
  }, [client, state])
  return driver
}
