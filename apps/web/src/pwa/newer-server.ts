import { CONTRACT_VERSION } from '@score/contract'
import { useEffect, useState } from 'react'
import { apiFetch } from '../data/api.ts'
import { useOptionalStream } from '../data/query-client.ts'

/** Whether the server speaks a newer contract than this tab. Asked at first and each time the stream connects again. */
export function useNewerServer(): boolean {
  const stream = useOptionalStream()
  const [newer, setNewer] = useState(false)
  useEffect(() => {
    let gone = false
    const check = () =>
      void apiFetch('health').then(
        (health) => {
          const contract = (health as { contract?: unknown } | null)?.contract
          if (!gone && typeof contract === 'number') setNewer(contract > CONTRACT_VERSION)
        },
        // Unreachable: the next connection asks again.
        () => {},
      )
    check()
    const off = stream?.onControl(({ first }) => {
      if (!first) check()
    })
    return () => {
      gone = true
      off?.()
    }
  }, [stream])
  return newer
}
