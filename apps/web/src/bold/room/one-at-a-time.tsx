import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { queueOf } from './approval-queue.ts'
import { StepRow } from './StepRow.tsx'
import { useSettled } from './use-settled.ts'

// RT.U1-20: questions and the decisions of a run take the space of one card, like permission requests. Every card stays
// mounted, so a half-typed answer is kept while another one is looked at; only the one in turn draws.

type Entry = { id: string; since: string }
type Turn = {
  entries: readonly Entry[]
  what: string
  stepped: string | null
  step: (id: string) => void
  register: (entry: Entry) => () => void
  /** Whether a press on the card in turn may count: it has stood there for a moment. */
  settled: (event: { detail: number }) => boolean
  settling: boolean
}

const TurnContext = createContext<Turn | null>(null)

export function OneAtATime({ what, children }: { what: string; children: ReactNode }) {
  const [entries, setEntries] = useState<readonly Entry[]>([])
  const [stepped, step] = useState<string | null>(null)
  const register = useCallback((entry: Entry) => {
    setEntries((all) =>
      [...all.filter(({ id }) => id !== entry.id), entry].sort(
        // Those of one moment (all of a run's) keep the order they are listed in.
        (a, b) => a.since.localeCompare(b.since),
      ),
    )
    return () => setEntries((all) => all.filter((item) => item !== entry))
  }, [])
  const current = queueOf(entries, stepped)?.current.id
  const { settled, settling } = useSettled(current === undefined ? [] : [current])
  const value = useMemo(
    () => ({ entries, what, stepped, step, register, settled, settling }),
    [entries, what, stepped, register, settled, settling],
  )
  return <TurnContext value={value}>{children}</TurnContext>
}

const always = () => true

/** A card's turn: whether it draws, how many it stands for, and the row to step with. Outside a group it always draws. */
export function useTurn(
  id: string,
  since: string,
): {
  drawn: boolean
  count: number
  row: ReactNode
  settled: Turn['settled']
  settling: boolean
} {
  const turn = useContext(TurnContext)
  const register = turn?.register
  useLayoutEffect(() => register?.({ id, since }), [id, register, since])
  if (!turn) return { drawn: true, count: 1, row: null, settled: always, settling: false }
  const { settled, settling } = turn
  const queue = queueOf(turn.entries, turn.stepped)
  if (queue?.current.id !== id) return { drawn: false, count: 0, row: null, settled, settling }
  return {
    drawn: true,
    count: queue.total,
    settled,
    settling,
    row: queue.total > 1 && (
      <StepRow
        place={queue.place}
        total={queue.total}
        what={turn.what}
        onStep={(place) => turn.step(turn.entries[place - 1]!.id)}
      />
    ),
  }
}
