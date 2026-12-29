import type { GoalUse as Use } from '@score/contract'
import { formatMoney, useDisplayCurrency } from '../../data/currency.ts'
import { freshQuota, leftPercent, planLabel, windowTitle } from '../../routes/team/quota-view.ts'
import { apiPriceInWords, formatTokens } from '../bold-usage-coding.ts'

/** "Claude plan: 5 hours 80% left, Week 61% left"; nothing for a plan that says nothing. */
export function limitWords(limits: Use['limits'], now = new Date()): string[] {
  return limits.flatMap((quota) => {
    const said = freshQuota(quota, now).windows.flatMap((window) => {
      const left = leftPercent(window)
      return left === null ? [] : [`${windowTitle(window)} ${left}% left`]
    })
    return said.length ? [`${planLabel(quota.runtime)}: ${said.join(', ')}`] : []
  })
}

/** What the goal has used so far: a goal has no cap, so the person can always look. */
export function GoalUse({
  use,
  over = false,
  heading: Heading = 'h3',
}: {
  use: Use | null
  over?: boolean
  heading?: 'h3' | 'h4'
}) {
  const { data: currency } = useDisplayCurrency()
  if (!use) return null
  const money = (usd: number | null) => formatMoney(usd, currency)
  const said = [
    use.tokens > 0
      ? `${formatTokens(use.tokens)} tokens, ${apiPriceInWords(use.price, money)}`
      : '',
    use.spentUsd === null ? '' : `${money(use.spentUsd)} spent`,
  ].filter(Boolean)
  return (
    <div className="goal-use">
      <Heading>{over ? 'Used' : 'Used so far'}</Heading>
      {[...(said.length ? [said.join(' · ')] : []), ...limitWords(use.limits)].map((line) => (
        <p key={line} className="goal-quiet">
          {line}
        </p>
      ))}
    </div>
  )
}
