import { APP_MODELS_MOST, type AppAgentModels, type ModelChoice } from '@score/contract'
import type { ProviderKeys } from './auth/provider-keys.ts'
import type { ScoreDb } from './db/index.ts'
import { listProviderRows, type ModelProviderRow } from './domain/model-providers.ts'
import { createPriceStore, priceListOf } from './domain/prices/store.ts'
import { getScoreAgent } from './domain/score-agents/store.ts'
import { HttpError } from './errors.ts'
import { listedModels } from './http/provider-model-list.ts'
import { withoutKnownSecrets } from './redact.ts'
import type { ProviderFor } from './runtimes/score/types.ts'

// The models a linked phone may choose from (decision 235): those of the connections that can answer, as Score's page lists them. No
// address, no key and no word of a key leaves here, and a phone can't type a name of its own.

/** Half of what a phone waits for an answer: it gets what came, and the names of the connections that said nothing. */
const LIST_MS = 4000
/** A choice is checked against the list the phone was given, not against a second one that may differ. */
const KEPT_MS = 10 * 60_000

type Item = AppAgentModels['items'][number]
export interface ModelsFor {
  list(this: void, agentId: string): Promise<AppAgentModels>
  /** Throws when it is none of those a phone may choose now. */
  assertOffered(this: void, choice: ModelChoice): Promise<void>
}
/** It ends in time, whether or not who works on it hears the signal. */
function inTime<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController()
  return new Promise<T>((good, bad) => {
    const timer = setTimeout(() => {
      const late = new Error('no answer in time')
      bad(late)
      stop.abort(late)
    }, LIST_MS)
    void work(stop.signal)
      .then(good, bad)
      .finally(() => clearTimeout(timer))
  })
}
const notScores = () =>
  new HttpError(409, 'unsupported', 'Only the model of Score’s own agents is chosen here.')

export function modelsForPhones(deps: {
  db: ScoreDb
  provider: ProviderFor
  keys: Pick<ProviderKeys, 'describe'>
  clock: () => number
}): ModelsFor {
  const { db, provider, keys, clock } = deps
  const prices = createPriceStore(db)
  const kept = new Map<string, { origin: string; at: number; models: Item[] }>()

  /** As the page has it: a local server may need no key, any other can't answer without one. */
  const canAnswer = (row: ModelProviderRow): boolean => {
    const { key, problem } = keys.describe(row)
    return key !== null || (row.local && problem === null)
  }
  const priceOf = (row: ModelProviderRow, model: string): Item['price'] => {
    if (row.pricing === 'free') return 'free'
    const list = row.pricing === 'list' ? priceListOf(row) : null
    return prices.currentPrice(row.id, list, model) ? 'known' : 'unknown'
  }
  async function modelsOf(row: ModelProviderRow): Promise<Item[]> {
    const listed = await inTime((signal) => listedModels({ db, provider }, row, signal))
    const label = withoutKnownSecrets(row.label)
    // What a person set a price for works too, also when the provider's list lacks it.
    const typed = prices
      .personPrices(row.id)
      .map(({ model }) => model)
      .filter((model) => !listed.some((one) => one.model === model))
      .map((model) => ({ model, label: model, contextTokens: null }))
    const models = [...listed, ...typed].map((one): Item => ({
      ...{ providerId: row.id, model: one.model, label: one.label || one.model },
      ...{ connection: label, price: priceOf(row, one.model), fallback: false },
      contextTokens: prices.windowOf(row.id, one.model) ?? one.contextTokens,
    }))
    kept.set(row.id, { origin: row.origin, at: clock(), models })
    return models
  }

  return {
    async list(agentId) {
      const { agent, rows } = db.read((sqlite) => ({
        agent: getScoreAgent(sqlite, agentId),
        rows: listProviderRows(sqlite),
      }))
      if (!agent) throw notScores()
      const own = agent.model.providerId
      const ready = rows.filter(canAnswer).sort((a, b) => Number(b.id === own) - Number(a.id === own)) // prettier-ignore
      const unread: string[] = []
      const all = (
        await Promise.all(
          ready.map((row) =>
            modelsOf(row).catch((): Item[] => {
              unread.push(withoutKnownSecrets(row.label))
              return []
            }),
          ),
        )
      ).flat()
      const is = (item: Item, choice: ModelChoice) =>
        item.providerId === choice.providerId && item.model === choice.model
      // The one it has stands first, so that no limit hides it.
      const items =
        [...all.filter((one) => is(one, agent.model)), ...all.filter((one) => !is(one, agent.model))] // prettier-ignore
          .map((item) => ({
            ...item,
            fallback: agent.fallbacks.some((choice) => is(item, choice)),
          }))
      return {
        ...{ now: agent.model, changedAt: agent.updatedAt, unread: unread.sort() },
        items: items.slice(0, APP_MODELS_MOST),
        more: Math.max(0, items.length - APP_MODELS_MOST),
      }
    },
    async assertOffered({ providerId, model }) {
      const row = db.read(listProviderRows).find(({ id }) => id === providerId)
      if (!row || !canAnswer(row))
        throw new HttpError(422, 'provider_missing', 'This connection can’t answer now. Look at it in Score.') // prettier-ignore
      const last = kept.get(providerId)
      const fresh = last && last.origin === row.origin && clock() - last.at < KEPT_MS
      const models = fresh
        ? last.models
        : await modelsOf(row).catch(() => {
            throw new HttpError(502, 'provider_error', 'Score couldn’t read the list of this connection, so nothing was changed.') // prettier-ignore
          })
      if (!models.some((one) => one.model === model))
        throw new HttpError(422, 'bad_request', 'This connection doesn’t offer that model any more. Read the list again.') // prettier-ignore
    },
  }
}
