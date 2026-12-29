import { GOAL_ROUNDS_MAX, goalMentions, onlyUntouched, type GoalAgent, type GoalOrders, type GoalView } from '@score/contract' // prettier-ignore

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

/** No round comes after this one, as the card stands. */
export const lastRound = ({ end }: GoalOrders, round: number, now: Date): boolean =>
  round > 0 &&
  ((end.kind === 'rounds' && end.rounds <= round) ||
    (end.kind === 'time' && new Date(end.at) <= now))

/** The card as it opens. In the last round one more is ready in its field; a time that has passed is read as its next one. */
export function opened(orders: GoalOrders, round: number, now: Date): Filled {
  const filled = filledFrom(orders)
  return orders.end.kind === 'rounds' && lastRound(orders, round, now)
    ? { ...filled, rounds: String(Math.min(round + 1, GOAL_ROUNDS_MAX)) }
    : filled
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

export const roundsOf = (typed: string): number | null => {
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

const print = (value: unknown) => JSON.stringify(value)
/** A draft of the card as it was `asked` for, taken in only where nothing was written since. */
export function takeDraft(asked: GoalOrders, draft: GoalOrders, now: Filled, at: Date): Filled {
  const mine = ordersOf(now, at)
  const orders = onlyUntouched(asked, draft, mine)
  // A number that is only half typed stays as it is typed.
  const { rounds, time } = print(orders.end) === print(mine.end) ? now : filledFrom(orders)
  return { orders, rounds, time }
}

/** The day that a time on the card is of: "today", "tomorrow" or "on" a date. */
export function dayWords(iso: string, now: Date): string {
  const [day, next] = [new Date(iso), new Date(now)]
  if (day.toDateString() === now.toDateString()) return 'today'
  next.setDate(next.getDate() + 1)
  if (day.toDateString() === next.toDateString()) return 'tomorrow'
  return `on ${day.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}`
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

type Offers = GoalView['offers']
/** The list as it stands while the card is written on. In a room all that were on it may have left: then nobody is. */
export function listOf(
  orders: GoalOrders,
  { agents }: Pick<Offers, 'agents'>,
  room: GoalView['room'] | undefined = null,
): GoalAgent[] {
  const known = agents.map(({ agentId }) => agentId)
  const named = goalMentions(orders.text, known).mentions
  const ids = [orders.starts, ...known.filter((id) => named.includes(id)), ...orders.added].filter(
    // Who had it first and left: the person says who starts now.
    (id) => id !== room?.left?.agentId,
  )
  if (room && !ids.some((id) => known.includes(id))) return []
  return [...new Set(ids)].map((agentId) => ({
    agentId,
    name: agents.find((agent) => agent.agentId === agentId)?.name ?? agentId,
    starts: agentId === orders.starts,
    named: named.includes(agentId),
    screen: orders.screens[agentId] ?? null,
  }))
}

/** The first on an empty card starts. Their name among those added puts back somebody who had left. */
export const putOn = (orders: GoalOrders, agentId: string, nobody: boolean): GoalOrders =>
  nobody
    ? { ...orders, starts: agentId, added: [agentId] }
    : { ...orders, added: [...orders.added, agentId] }

/** Whoever started before stays on the list. */
export const letStart = (orders: GoalOrders, agentId: string): GoalOrders => ({
  ...orders,
  starts: agentId,
  added: [...new Set([...orders.added.filter((id) => id !== agentId), orders.starts])].filter(
    (id) => id !== agentId,
  ),
})

/** In a room everybody may be taken off but the last one (decision 257): the next one starts then, and a name in the text stays as a word. */
export function offTheCard(
  orders: GoalOrders,
  agentId: string,
  offers: Pick<Offers, 'agents'>,
): GoalOrders {
  const others = listOf(orders, offers).filter((one) => one.agentId !== agentId)
  const starts = orders.starts === agentId ? others[0]!.agentId : orders.starts
  const text = goalMentions(orders.text, [agentId]).mentions.length
    ? orders.text.replace(new RegExp(`(^|[^\\w.+-])@${agentId}(?![\\w-])`, 'gi'), `$1${agentId}`)
    : orders.text
  const off = takeOff(orders, agentId)
  return { ...off, text, starts, added: off.added.filter((id) => id !== starts) }
}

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
