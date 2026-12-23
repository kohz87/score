import type { AppDetail, AppLimits } from '@score/contract'

// The limits of asking a model, as a person types and reads them (RT.U3-7; pure). A refused text names no number: a limit is
// never guessed.

type Read<T> = { value: T } | { problem: string }

const TOKENS_MAX = 100_000_000
const MONEY_MAX = 10_000
const digits = (n: number) => n.toLocaleString('en-US')

export function readTokens(text: string): Read<number> {
  const typed = text.trim()
  if (!/^(\d+|\d{1,3}(,\d{3})+|\d{1,3}([ \u00a0\u202f]\d{3})+)$/.test(typed))
    return { problem: 'Write the tokens as a whole number, like 100,000.' }
  const value = Number(typed.replace(/\D/g, ''))
  return value >= 1 && value <= TOKENS_MAX
    ? { value }
    : { problem: `Between 1 and ${digits(TOKENS_MAX)} tokens a day are possible.` }
}

/** An empty field: no limit in money. */
export function readMoney(text: string): Read<number | null> {
  const typed = text.trim()
  if (typed === '') return { value: null }
  if (!/^\$?\s?\d+(\.\d+)?$/.test(typed))
    return { problem: 'Write the amount in US dollars, like 2 or 2.50, or leave it empty.' }
  const value = Number(typed.replace(/[$\s]/g, ''))
  return value > 0 && value <= MONEY_MAX
    ? { value }
    : { problem: `More than $0 and up to $${digits(MONEY_MAX)} a day are possible.` }
}

export const tokensText = (limits: AppLimits) => digits(limits.tokensPerDay)
export const moneyText = ({ moneyPerDay }: AppLimits) =>
  moneyPerDay === null
    ? ''
    : // 0.0000001 would be written as 1e-7, which nobody types and `readMoney` doesn't take.
      moneyPerDay.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })

/** An amount smaller than a cent is not "$0.00". */
const dollars = (usd: number) => (usd > 0 && usd < 0.01 ? 'less than $0.01' : `$${usd.toFixed(2)}`)

/** Today's use in sentences; `near`: more than 60% of a limit is gone, `over`: all of it. */
export function todaysUse({ today, limits }: Pick<AppDetail, 'today' | 'limits'>): {
  words: string
  level: 'fine' | 'near' | 'over'
} {
  const { tokens, cost, calls, unknown } = today
  if (calls === 0) return { words: 'It hasn’t asked a model today.', level: 'fine' }
  const share = Math.max(
    tokens / limits.tokensPerDay,
    limits.moneyPerDay === null || cost === null ? 0 : cost / limits.moneyPerDay,
  )
  const level = share >= 1 ? 'over' : share >= 0.6 ? 'near' : 'fine'
  const questions = calls === 1 ? '1 question' : `${digits(calls)} questions`
  const words = [
    `Today: ${questions}, ${digits(tokens)} of ${digits(limits.tokensPerDay)} tokens, ` +
      `${cost === null ? 'cost not known' : dollars(cost)}.`,
    unknown > 0 &&
      `For ${digits(unknown)} of them the use isn’t known. They count as much as they could have used.`,
    level === 'near' && `${Math.floor(share * 100)}% of the limit for today is used.`,
    level === 'over' && 'The limit for today is used up. It can ask again tomorrow.',
  ]
  return { words: words.filter(Boolean).join(' '), level }
}
