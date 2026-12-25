import type { HomeLooking } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { AskerDeps } from '../../apps/ask.ts'
import { nameOf } from '../plain-names.ts'
import { listProviderRows } from '../model-providers.ts'
import { PAUSED_HEADLINE, teamPausedAt } from '../team-pause.ts'
import { briefToday } from './briefs.ts'
import { clockOf } from './facts.ts'
import { lastFailed, lastLook, limitReached } from './looks.ts'
import { firstCallUsd } from './models.ts'
import { lookingOfMain, type Looking } from './settings.ts'
import { usedToday } from './spend.ts'
import type { BriefPhone } from './phone.ts'
import { openSuggestions, viewOf } from './suggestions.ts'

// What Home and Settings show of looking around and the brief.

const RULES = 'Choose another in Settings, Rules.'
export const NO_PRICE = (model: string): string =>
  `Score knows no price for ${model}, so it can’t keep to your daily limit.`

function problemOf(
  sqlite: DatabaseSync,
  prices: Pick<AskerDeps, 'priceCall'>,
  hold: string | null,
  { look, nextLookAt, agentId }: Looking,
  now: string,
): string | null {
  const { on, model } = look
  if (!on || !model) return null
  if (teamPausedAt(sqlite) !== null) return PAUSED_HEADLINE
  if (hold !== null) return hold
  if (!listProviderRows(sqlite).some(({ id }) => id === model.providerId))
    return `The connection for ${model.model} was removed. ${RULES}`
  if (firstCallUsd(prices, model) === null) return `${NO_PRICE(model.model)} ${RULES}`
  if (limitReached(sqlite, look, now))
    return `Looking around reached its limit of $${look.usdPerDay.toFixed(2)} for today. It goes on tomorrow.`
  if (lastFailed(sqlite, agentId) && nextLookAt !== null)
    return `${nameOf(sqlite, agentId)} couldn’t look around the last time. It tries again at ${clockOf(Date.parse(nextLookAt), look.timezone)}.`
  return null
}

export function homeLooking(
  sqlite: DatabaseSync,
  deps: Pick<AskerDeps, 'priceCall'> & { phone: BriefPhone },
  hold: string | null,
  now: string,
): HomeLooking | null {
  const main = lookingOfMain(sqlite)
  if (!main) return null
  const { agentId, look, brief } = main
  const last = lastLook(sqlite, agentId)
  return {
    ...{ agentId, look, brief, lookedAt: last.at, running: last.running },
    usedToday: usedToday(sqlite, look.timezone, now),
    problem: problemOf(sqlite, deps, hold, main, now),
    limitReached: look.on && limitReached(sqlite, look, now),
    telegramLinked: deps.phone.linked(sqlite),
    today: briefToday(sqlite, main, now),
    suggestions: openSuggestions(sqlite, agentId, now).map((row) => viewOf(sqlite, row)),
  }
}
