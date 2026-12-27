import { ProviderModelSchema, type ProviderModel } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import type { ModelProviderRow } from '../domain/model-providers.ts'
import { keepProviderWindows } from '../domain/prices/provider-windows.ts'
import type { ProviderFor } from '../runtimes/score/types.ts'
import { holdsSecret } from './key-door.ts'

export const MOST_MODELS = 2000

/** The models a connection has, as its provider lists them now. The page and a linked phone (decision 235) both read this. */
export async function listedModels(
  { db, provider }: { db: ScoreDb; provider: ProviderFor },
  { id, origin }: Pick<ModelProviderRow, 'id' | 'origin'>,
  signal: AbortSignal,
): Promise<ProviderModel[]> {
  const listed = await provider(id).listModels(signal)
  // One odd entry must not cost the person the whole list, and a provider may repeat a key it was sent.
  const items = listed
    .filter(
      (entry) =>
        ProviderModelSchema.safeParse(entry).success &&
        !holdsSecret(entry.model) &&
        !holdsSecret(entry.label),
    )
    .slice(0, MOST_MODELS)
  // The address may have changed while the provider answered: this list is of the one that was asked.
  keepProviderWindows(db, { id, origin }, items)
  return items
}
