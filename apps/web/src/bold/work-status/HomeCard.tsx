import type { HomeWork } from '@score/contract'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { homeTotal } from './home-model.ts'
import { useHomeWork } from './work-queries.ts'

interface HomeCard {
  work: (HomeWork & { readAt: number }) | null
  isIn: boolean
  /** The person asked for it, so the keyboard goes there. */
  isBrought: boolean
  bring: () => void
}
const HomeCardContext = createContext<HomeCard>({
  ...{ work: null, isIn: false, isBrought: false, bring: () => undefined },
})
export const useHomeCard = () => useContext(HomeCardContext)

/** Reads the work of all chats while Home still opens, so that it is mostly known by the first picture. */
export function ReadHomeWork() {
  useHomeWork()
  return null
}

/**
 * Whether the card stands on Home (NEW LW-u10). That is settled with the first picture of the brief or the chat; after it
 * only the person brings the card, with the button in the head. So nothing they look at moves by itself.
 */
export function HomeCardProvider({ isDrawn, children }: { isDrawn: boolean; children: ReactNode }) {
  const work = useHomeWork()
  const has = work !== null && homeTotal(work) > 0
  /** Null: nothing beneath it is drawn yet. */
  const [settled, setSettled] = useState<boolean | null>(null)
  const [isBrought, setBrought] = useState(false)
  if (isDrawn && settled === null) setSettled(has)
  const isIn = isBrought || (settled ?? has)
  const card = useMemo(
    () => ({ work, isIn, isBrought, bring: () => setBrought(true) }),
    [isBrought, isIn, work],
  )
  return <HomeCardContext value={card}>{children}</HomeCardContext>
}
