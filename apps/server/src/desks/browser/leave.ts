import type { BrowserDeps } from './types.ts'

// Whether the page may go to another site. The page decides when it asks and how often, so the answers are kept for the
// length of one action, the number of sites is limited, and silence is a no.

const SITES_PER_ACTION = 20

export interface LeaveGate {
  /** Asks once per site and action. */
  ask(from: string | null, to: string): Promise<boolean>
  /** A new action, or the page has arrived: ask afresh. */
  reset(): void
}

export function createLeaveGate(onLeave: BrowserDeps['onLeave'], waitMs: number): LeaveGate {
  let answers = new Map<string, Promise<boolean>>()

  const question = async (from: string, to: string): Promise<boolean> => {
    let timer: NodeJS.Timeout | undefined
    const silence = new Promise<boolean>((resolve) => {
      timer = setTimeout(resolve, waitMs, false)
    })
    try {
      return (await Promise.race([onLeave(from, to), silence])) === true
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    ask(from, to) {
      const known = answers.get(to)
      if (known) return known
      if (answers.size >= SITES_PER_ACTION) return Promise.resolve(false)
      const answer = question(from ?? '', to)
      answers.set(to, answer)
      return answer
    },
    reset() {
      answers = new Map()
    },
  }
}
