import type { HandlerDeps } from './types.ts'

// Which texts of cards a run has seen, so that no agent replaces words it never read. Kept in memory: after a restart the agent
// is told to read the board again, which is always safe.

interface Seen {
  rev: number
  /** What it had seen before the reply in which it asked for this. */
  before: number | undefined
  reply: string | undefined
}

/** One run of an agent, or an MCP client of which no run is known. */
export interface Hand {
  /** The revision of the text that the agent had before it when it wrote this call. */
  seen(boardId: string, cardId: string, reply: string | undefined): number | undefined
  /** `reply`: the answer goes to a call of that reply, whose other calls were written without it. */
  shown(boardId: string, cardId: string, rev: number, reply: string | undefined): void
  /** Changes since that moment, of a hand without a run: nothing in the history tells those apart. */
  drawnSince(at: number): number
  drew(changes: number, at: number): void
}

function createHand(): Hand {
  const cards = new Map<string, Seen>()
  let drawn: { at: number; changes: number }[] = []
  const key = (boardId: string, cardId: string) => JSON.stringify([boardId, cardId])
  return {
    seen(boardId, cardId, reply) {
      const card = cards.get(key(boardId, cardId))
      return card && reply !== undefined && card.reply === reply ? card.before : card?.rev
    },
    shown(boardId, cardId, rev, reply) {
      const known = cards.get(key(boardId, cardId))
      const same = known !== undefined && reply !== undefined && known.reply === reply
      cards.set(key(boardId, cardId), { rev, before: same ? known.before : known?.rev, reply })
    },
    drawnSince(at) {
      drawn = drawn.filter((one) => one.at > at)
      return drawn.reduce((sum, { changes }) => sum + changes, 0)
    },
    drew: (changes, at) => void drawn.push({ at, changes }),
  }
}

/** The ones used longest ago are forgotten first. */
const HANDS_MAX = 100
const hands = new WeakMap<object, Map<string, Hand>>()

/** By the boards themselves: both ways in may have parts of their own around the same boards. */
export function handOf(
  boards: NonNullable<HandlerDeps['boards']>,
  agentId: string,
  runId: string | null,
): Hand {
  const all = hands.get(boards) ?? new Map<string, Hand>()
  hands.set(boards, all)
  const key = JSON.stringify([agentId, runId])
  const hand = all.get(key) ?? createHand()
  all.delete(key)
  all.set(key, hand)
  for (const oldest of all.keys()) {
    if (all.size <= HANDS_MAX) break
    all.delete(oldest)
  }
  return hand
}
