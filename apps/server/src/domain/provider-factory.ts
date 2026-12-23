import type { ProviderKeys } from '../auth/provider-keys.ts'
import type { ScoreDb } from '../db/index.ts'
import type { ReadPicture } from '../runtimes/score/providers/sdk-request.ts'
import { TurnError, type ModelProvider, type ProviderFor } from '../runtimes/score/types.ts'
import { providerRow, type ModelProviderRow } from './model-providers.ts'

/**
 * Builds a provider from its row as it is at each call, so a new key or address counts from the next one on. `create` is
 * `createProvider`, or in fake mode something that answers a `FakeProvider`; it alone asks for the key.
 */
export function createProviderFor(deps: {
  db: ScoreDb
  keys: ProviderKeys
  readPicture?: ReadPicture | undefined
  create: (
    row: ModelProviderRow,
    deps: { keys: ProviderKeys; readPicture?: ReadPicture | undefined },
  ) => ModelProvider
}): ProviderFor {
  return (providerId) => {
    const row = providerRow(deps.db.sqlite, providerId)
    if (!row) throw new TurnError('provider_removed')
    return deps.create(row, { keys: deps.keys, readPicture: deps.readPicture })
  }
}
