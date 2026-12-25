import type { AgentSummary, HomeLooking } from '@score/contract'
import { useMemo, useState } from 'react'
import { useClock } from '../../data/use-clock.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { blockOf } from './brief-words.ts'
import { MorningBrief } from './MorningBrief.tsx'
import type { Settled } from './SuggestionRow.tsx'

const MINUTE = 60_000
const FOLDED = 'score:brief-folded'
const readFolded = (): string | null => {
  try {
    return localStorage.getItem(FOLDED)
  } catch {
    return null
  }
}
function keepFolded(key: string | null) {
  try {
    if (key === null) localStorage.removeItem(FOLDED)
    else localStorage.setItem(FOLDED, key)
  } catch {
    // Private windows can refuse it: the brief is open again next time.
  }
}

/** The brief and the suggestions as one thing between Home's messages; none: nothing to show. */
export function useBrief(
  looking: HomeLooking | null,
  main: AgentSummary,
  agents: AgentSummary[],
): { id: string; at: string; node: React.ReactNode } | null {
  const now = useClock(MINUTE)
  const [settled, setSettled] = useState<Settled[]>([])
  const [folded, setFolded] = useState(readFolded)
  // Where it stands. It goes down for something new, never back up under the person's hand.
  const [place, setPlace] = useState('')
  const found = useMemo(() => looking && blockOf(looking, now), [looking, now])
  if (found && found.at > place) setPlace(found.at)
  return useMemo(() => {
    const block = found ?? (settled.length > 0 ? { brief: null, suggestions: [], at: place } : null)
    if (!block) return null
    // One fold for each day's brief: tomorrow's is open again.
    const key = block.brief?.day ?? 'suggestions'
    return {
      id: 'brief',
      at: block.at > place ? block.at : place,
      node: (
        <MorningBrief
          block={block}
          now={now}
          settled={settled}
          name={agentDisplayName(main)}
          agents={agents}
          nameOf={(id) => {
            const agent = agents.find((one) => one.id === id)
            return agent ? agentDisplayName(agent) : id
          }}
          folded={folded === key}
          onFold={(shut) => {
            const next = shut ? key : null
            setFolded(next)
            keepFolded(next)
          }}
          onSettled={(one) => setSettled((all) => [...all.filter(({ id }) => id !== one.id), one])}
        />
      ),
    }
  }, [agents, folded, found, main, now, place, settled])
}
