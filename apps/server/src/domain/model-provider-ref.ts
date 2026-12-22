import type { ModelPricing, ModelProviderKind } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'

/** What the rest of Score may know of a model provider. Keys and changes belong to its own routes. */
export interface ModelProviderRef {
  id: string
  kind: ModelProviderKind
  label: string
  origin: string
  pricing: ModelPricing
}

/** The provider, or null when there is none or it was removed. Past calls of a removed one are priced with `removed: true`. */
export function providerRef(
  sqlite: DatabaseSync,
  id: string,
  options: { removed?: boolean } = {},
): ModelProviderRef | null {
  const row = sqlite
    .prepare(
      `SELECT id, kind, label, origin, pricing FROM model_providers
       WHERE id = ? AND (removed_at IS NULL OR ? = 1)`,
    )
    .get(id, options.removed === true ? 1 : 0) as ModelProviderRef | undefined
  return row === undefined ? null : { ...row }
}
