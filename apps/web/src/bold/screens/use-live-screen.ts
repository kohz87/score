import type { BotScreenStatus } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { botScreenQuery } from '../../routes/watch/watch-queries.ts'
import { useControlSession, type ControlSession } from '../take-over/use-control-session.ts'

const STORE_KEY = 'score.botScreen.hidden'

function readHidden(): boolean {
  try {
    return window.localStorage.getItem(STORE_KEY) === '1'
  } catch {
    return false
  }
}

function writeHidden(hidden: boolean) {
  try {
    window.localStorage.setItem(STORE_KEY, hidden ? '1' : '0')
  } catch {
    /* storage can be blocked; the choice still holds for this visit */
  }
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  return visible
}

/** What happened to the last takeover on this page. */
type Ended = { how: 'handed' | 'lost'; at: number }

export type LiveScreen = {
  status: BotScreenStatus | undefined
  failed: boolean
  /** The person put the live picture away; nothing is asked for meanwhile. */
  hidden: boolean
  toggleHidden: () => void
  /** The question before taking over is open. */
  confirming: boolean
  ask: (open: boolean) => void
  taken: () => void
  ended: Ended | null
  session: ControlSession
  /** Lets go of held keys, then gives control back. `release` is the picture's own "let go". */
  handBack: (release: (() => void) | null) => Promise<void>
}

/**
 * What stands on the desktop while the page is live. One answer for the picture, the chip and the input, so the page can
 * never say "Watching" while keys reach the screen, nor the other way round (invariant U1-16a).
 */
export function liveView(
  live: Pick<LiveScreen, 'status' | 'failed' | 'hidden'> | undefined,
): 'control' | 'picture' | 'person' | 'checking' | 'recorded' {
  if (!live || live.hidden) return 'recorded'
  const { status, failed } = live
  if (!status) return failed ? 'recorded' : 'checking'
  if (status.state === 'human') return 'person'
  if (status.state !== 'running') return 'recorded'
  return status.control ? 'control' : 'picture'
}

/** Why there is no live picture, in one line; null while there is one, or while it isn't known yet. */
export function liveNote(live: LiveScreen): string | null {
  if (live.hidden)
    return 'The live picture is hidden. “Show the live picture” in the ⋯ menu brings it back.'
  const { status, failed } = live
  if (!status) return failed ? 'Score can’t show this screen.' : null
  if (status.state === 'off') return 'The screen is off.'
  if (status.state === 'sandboxed')
    return 'This screen runs inside the agent’s sandbox, where Score can’t show it.'
  if (status.state === 'unavailable')
    return `Score can’t show this screen.${status.reason ? ` ${status.reason}` : ''}`
  return null
}

function withoutControl(
  status: BotScreenStatus | undefined,
  takeoverId: string | null,
): BotScreenStatus | undefined {
  if (!status?.control || status.control.takeoverId !== takeoverId) return status
  const rest = { ...status }
  delete rest.control
  return rest
}

/** One agent's live desktop: its state, asked for while the page is in sight, and this page's control of it (3.17.0). */
export function useLiveScreen(agentId: string): LiveScreen {
  const [hidden, setHidden] = useState(readHidden)
  const [confirming, setConfirming] = useState(false)
  const [ended, setEnded] = useState<Ended | null>(null)
  const visible = usePageVisible()
  const queryClient = useQueryClient()
  const active = !hidden && visible
  const query = useQuery({
    ...botScreenQuery(agentId),
    enabled: !hidden,
    refetchInterval: (q) =>
      active
        ? q.state.data?.control
          ? 400
          : q.state.data?.state === 'running' || q.state.data?.starting
            ? 1000
            : 5000
        : false,
  })
  // Control this page let go of: an answer that still names it is late, or its hand-back never arrived (invariant R6-9a).
  const [letGo, setLetGo] = useState<string | null>(null)
  const status = useMemo(() => withoutControl(query.data, letGo), [query.data, letGo])
  const control = status?.control
  const takeoverId = control?.takeoverId
  const refetch = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['bot-screen', agentId] }),
    [queryClient, agentId],
  )
  const onLost = useCallback(() => {
    setEnded({ how: 'lost', at: Date.now() })
    if (takeoverId) setLetGo(takeoverId)
    void refetch()
  }, [refetch, takeoverId])
  const session = useControlSession(agentId, takeoverId, onLost)

  // Control that ends on the server (idle, hard limit, the Hermes app) shows up as the status losing `control`.
  const hadControl = useRef(false)
  useEffect(() => {
    if (control) hadControl.current = true
    else if (hadControl.current && status) {
      hadControl.current = false
      setEnded((previous) => previous ?? { how: 'lost', at: Date.now() })
    }
  }, [control, status])

  return {
    status,
    failed: query.isError,
    hidden,
    toggleHidden: () => {
      const next = !hidden
      setHidden(next)
      writeHidden(next)
    },
    confirming: confirming && !control && status?.state === 'running',
    ask: (open) => {
      if (open) setEnded(null)
      setConfirming(open)
    },
    taken: () => {
      setConfirming(false)
      setEnded(null)
    },
    ended: control ? null : ended,
    session,
    handBack: async (release) => {
      setEnded({ how: 'handed', at: Date.now() })
      hadControl.current = false
      release?.()
      // What was typed last still goes out, so until then the page says who has control.
      await session.handBack()
      if (takeoverId) setLetGo(takeoverId)
      await refetch()
    },
  }
}
