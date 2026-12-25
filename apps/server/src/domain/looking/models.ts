import type { HomeLookingChoices, LookModel } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { mostOf } from '../../apps/ask-limit.ts'
import type { ScoreDb } from '../../db/index.ts'
import type { AskerDeps } from '../../apps/ask.ts'
import { listProviderRows } from '../model-providers.ts'
import { mcpToolsFor, mcpLevel } from '../mcp-servers/tools.ts'
import { mcpServerRow } from '../mcp-servers/store.ts'
import { createPriceStore } from '../prices/store.ts'
import { getScoreAgent } from '../score-agents/store.ts'
import type { SearchModels } from '../web-search/models.ts'
import { ownRight } from '../../runtimes/score/tools/own-tools.ts'
import { connectorReads } from '../../runtimes/score/looking/connector-reads.ts'
import { MOST_OUTPUT } from '../../runtimes/score/looking/run.ts'

// What can be chosen for looking around: models whose price Score knows, and what the main agent may read.

const LIST_TIMEOUT_MS = 5000
/** A small first request: with less than it can cost at most, nothing would ever be read. */
const FIRST_TOKENS = 8000

type Prices = Pick<AskerDeps, 'priceCall'>

/** What the first call can cost at most; null: no price is known. */
export const firstCallUsd = ({ priceCall }: Prices, model: LookModel): number | null =>
  mostOf(priceCall, model, FIRST_TOKENS, MOST_OUTPUT).usd

export function sourcesFor(sqlite: DatabaseSync, agentId: string): HomeLookingChoices['sources'] {
  const servers = new Set(
    mcpToolsFor(sqlite, agentId)
      .filter((tool) => mcpLevel(sqlite, agentId, tool) === 'run' && connectorReads(sqlite, tool))
      .map(({ serverId }) => serverId),
  )
  const own = ownRight(sqlite, agentId, 'knowledge.search') === 'allowed'
  const files = getScoreAgent(sqlite, agentId)?.workspace != null
  return [
    // Without the switch for Score's own tools it is only told of the tasks.
    { id: 'lists', label: own ? 'Tasks, rooms, boards and apps' : 'Tasks' },
    ...(own ? [{ id: 'notes' as const, label: 'Notes' }] : []),
    ...(files ? [{ id: 'files' as const, label: 'Files in its folder' }] : []),
    ...[...servers].map((id) => ({
      id: `mcp:${id}` as const,
      label: mcpServerRow(sqlite, id)?.label ?? id,
    })),
  ]
}

export async function choicesFor(
  deps: Prices & { db: ScoreDb; models: SearchModels; provider: AskerDeps['provider'] },
  agentId: string,
): Promise<HomeLookingChoices> {
  const { db, models, provider } = deps
  const { rows, agent } = db.read((sqlite) => ({
    rows: listProviderRows(sqlite),
    agent: getScoreAgent(sqlite, agentId),
  }))
  const prices = createPriceStore(db)
  const own = agent?.model.providerId
  const of = async (row: (typeof rows)[number]) => {
    const signal = AbortSignal.timeout(LIST_TIMEOUT_MS)
    const listed = await (
      row.pricing === 'free'
        ? provider(row.id)
            .listModels(signal)
            .then((all) => all.map(({ model }) => model))
        : models.inOrder(row, signal)
    ).catch(() => [])
    // A list that didn't come, or that lacks what a person set a price for.
    const known = [
      ...listed,
      ...[agent?.model, ...(agent?.fallbacks ?? [])].flatMap((one) => (one?.providerId === row.id ? one.model : [])), // prettier-ignore
      ...prices.personPrices(row.id).map(({ model }) => model),
    ]
    return [...new Set(known)]
      .map((model) => ({ model, usd: firstCallUsd(deps, { providerId: row.id, model }) }))
      .flatMap(({ model, usd }) => (usd === null ? [] : [{ model, usd }]))
      .sort((a, b) => a.usd - b.usd)
      .map(({ model }) => ({ providerId: row.id, model, connection: row.label, own: row.id === own })) // prettier-ignore
  }
  const all = (await Promise.all(rows.map(of))).flat()
  const mine = all.filter((one) => one.own)
  return {
    models: [...mine, ...all.filter((one) => !one.own)],
    cheapest: mine[0] ? { providerId: mine[0].providerId, model: mine[0].model } : null,
    sources: db.read((sqlite) => sourcesFor(sqlite, agentId)),
  }
}
