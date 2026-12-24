import type { ApiPriceView, CodingAgentsReport, Reports } from '@score/contract'

// Coding agents in Reports (RT.U1-36): amounts at API prices. A gauge, so each one says ≈ and none is added to money spent.

export type Money = (usd: number | null) => string

/** "≈ $4.10", "≈ $4.10 at most", or "no price": never $0 for what has none. */
export function apiPriceText({ usd, atMost }: ApiPriceView, money: Money): string {
  if (usd === null) return 'no price'
  const small = usd > 0 && money(usd) === money(0)
  return `≈ ${small ? `<${money(0.01)}` : money(usd)}${atMost ? ' at most' : ''}`
}

/** The same where no heading says what it is: "≈ $4.10 at API prices, at most". */
export const apiPriceInWords = ({ usd, atMost }: ApiPriceView, money: Money): string =>
  usd === null
    ? 'no price'
    : `${apiPriceText({ usd }, money)} at API prices${atMost ? ', at most' : ''}`

/** "940", "760K", "1.2M"; a dash for what the program didn't say. */
export function formatTokens(count: number | null): string {
  if (count === null) return '—'
  if (count < 1000) return String(count)
  // Above this a thousand would read "1000K".
  const [size, unit] = count < 999_500 ? [1000, 'K'] : [1_000_000, 'M']
  const value = count / size
  const fine = value < (unit === 'M' ? 99.5 : 9.95)
  return `${fine ? value.toFixed(1).replace(/\.0$/, '') : Math.round(value)}${unit}`
}

/** What each agent used, whatever programs it ran. */
export function codingByAgent(report: Reports): Map<string, ApiPriceView> {
  const all = new Map<string, ApiPriceView>()
  for (const { agentId, usd, atMost } of report.codingAgents?.rows ?? []) {
    const had = all.get(agentId)
    const sum = had?.usd == null ? usd : had.usd + (usd ?? 0)
    all.set(agentId, { usd: sum, ...(had?.atMost || atMost ? { atMost: true } : {}) })
  }
  return all
}

const runs = (count: number) => `${count} ${count === 1 ? 'run' : 'runs'}`

/** What has no price, in words; null when all of it has one. */
export const noPriceText = (noPrice: CodingAgentsReport['noPrice']): string | null =>
  noPrice
    ? `No price for ${noPrice
        .map(({ model, runs: count }) =>
          model === null ? `${runs(count)} whose model isn’t known` : `${model} (${runs(count)})`,
        )
        .join(', ')}.`
    : null

/** Runs whose tokens aren't in the numbers; null when there are none. */
export function withoutTokensText({ rows }: Pick<CodingAgentsReport, 'rows'>): string | null {
  const total = (of: 'noTokenRuns' | 'openRuns') =>
    rows.reduce((sum, row) => sum + (row[of] ?? 0), 0)
  const [none, open] = [total('noTokenRuns'), total('openRuns')]
  const said = [none && `${runs(none)} gave no tokens`, open && `${runs(open)} still going`]
  return said.some(Boolean) ? `Not counted: ${said.filter(Boolean).join(', ')}.` : null
}
