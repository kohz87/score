import { GOAL_ROUNDS_MAX, type GoalAgent, type GoalOrders, type GoalView } from '@score/contract' // prettier-ignore

/** The card while it is written on: the number and the time stay as typed until they are sent. */
export interface Filled {
  orders: GoalOrders
  rounds: string
  time: string
}

const two = (value: number) => String(value).padStart(2, '0')
const timeOf = (date: Date) => `${two(date.getHours())}:${two(date.getMinutes())}`

export function filledFrom(orders: GoalOrders): Filled {
  const { end } = orders
  return {
    orders,
    rounds: end.kind === 'rounds' ? String(end.rounds) : '10',
    time: end.kind === 'time' ? timeOf(new Date(end.at)) : '18:00',
  }
}

/** The next time that the clock shows it: today, or tomorrow when it is past. Null: no time was typed. */
export function nextAt(time: string, now: Date): string | null {
  const found = /^(\d{2}):(\d{2})$/.exec(time)
  if (!found) return null
  const at = new Date(now)
  at.setHours(Number(found[1]), Number(found[2]), 0, 0)
  if (at <= now) at.setDate(at.getDate() + 1)
  return at.toISOString()
}

const roundsOf = (typed: string): number | null => {
  const rounds = /^\d{1,3}$/.test(typed.trim()) ? Number(typed) : 0
  return rounds >= 1 && rounds <= GOAL_ROUNDS_MAX ? rounds : null
}

/** What is sent. An end that isn't whole yet leaves the last whole one standing: what else was written is still kept. */
export function ordersOf({ orders, rounds, time }: Filled, now: Date): GoalOrders {
  if (orders.end.kind === 'rounds')
    return { ...orders, end: { kind: 'rounds', rounds: roundsOf(rounds) ?? orders.end.rounds } }
  if (orders.end.kind === 'time') {
    // The time that is on the card already stays that day's, however often it is saved.
    const same = time === timeOf(new Date(orders.end.at)) && new Date(orders.end.at) > now
    return same ? orders : { ...orders, end: { kind: 'time', at: nextAt(time, now) ?? orders.end.at } } // prettier-ignore
  }
  return orders
}

export interface Problem {
  at: 'text' | 'end' | 'card'
  words: string
}
/** What the page sees by itself. The server decides, and says the rest. */
export function problemIn({ orders, rounds, time }: Filled, round: number): Problem | null {
  if (!orders.text.trim()) return { at: 'text', words: 'Write what you want.' }
  if (orders.end.kind === 'rounds') {
    const typed = roundsOf(rounds)
    if (typed === null) return { at: 'end', words: `Type a number from 1 to ${GOAL_ROUNDS_MAX}.` }
    if (typed < round)
      return { at: 'end', words: `Round ${round} has begun, so at least ${round}.` }
  }
  if (orders.end.kind === 'time' && nextAt(time, new Date()) === null)
    return { at: 'end', words: 'Choose a time.' }
  return null
}

/** Whom the text names, as far as the page knows them. */
const namedIn = (text: string) =>
  new Set([...text.matchAll(/(?<![\w.+-])@([\w-]+)/g)].map((found) => found[1]!.toLowerCase()))

type Offers = GoalView['offers']
/** The list as it stands while the card is written on. */
export function listOf(orders: GoalOrders, { agents }: Pick<Offers, 'agents'>): GoalAgent[] {
  const named = namedIn(orders.text)
  const ids = [
    orders.starts,
    ...agents.map(({ agentId }) => agentId).filter((id) => named.has(id)),
    ...orders.added,
  ]
  return [...new Set(ids)].map((agentId) => ({
    agentId,
    name: agents.find((agent) => agent.agentId === agentId)?.name ?? agentId,
    starts: agentId === orders.starts,
    named: named.has(agentId),
    screen: orders.screens[agentId] ?? null,
  }))
}

/** Whoever started before stays on the list. */
export const letStart = (orders: GoalOrders, agentId: string): GoalOrders => ({
  ...orders,
  starts: agentId,
  added: [...new Set([...orders.added.filter((id) => id !== agentId), orders.starts])].filter(
    (id) => id !== agentId,
  ),
})

export function takeOff(orders: GoalOrders, agentId: string): GoalOrders {
  const screens = { ...orders.screens }
  delete screens[agentId]
  return { ...orders, screens, added: orders.added.filter((id) => id !== agentId) }
}

export function giveScreen(
  orders: GoalOrders,
  agentId: string,
  screen: GoalAgent['screen'],
): GoalOrders {
  // prettier-ignore
  const screens = { ...orders.screens }
  if (screen) screens[agentId] = screen
  else delete screens[agentId]
  return { ...orders, screens }
}

/** The name that is being typed at the caret, and who it may be. */
export function namesAt(text: string, caret: number, { agents }: Pick<Offers, 'agents'>) {
  const found = /(?:^|[^\w.+-])@([\w-]*)$/.exec(text.slice(0, caret))
  if (!found) return null
  const typed = found[1]!.toLowerCase()
  const start = caret - typed.length
  const fits = agents.filter(
    ({ agentId, name }) =>
      agentId !== typed && (agentId.startsWith(typed) || name.toLowerCase().startsWith(typed)),
  )
  return fits.length ? { start, agents: fits } : null
}
