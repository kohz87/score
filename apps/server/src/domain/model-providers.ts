import {
  ModelPricingSchema,
  ModelProviderKindSchema,
  type CreateModelProviderRequest,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// The model providers as stored (RT-runtime.md 5.1): the only SQL that writes `model_providers`, and the only one that reads
// a sealed key. Whoever needs no key reads through model-provider-ref.ts.

export interface ModelProviderRow extends CreateModelProviderRequest {
  origin: string
  keySealed: string | null
}
/** What a person may change. `baseUrl` comes here in its one stored spelling. */
export type ProviderFields = Pick<ModelProviderRow, 'label' | 'baseUrl' | 'local' | 'pricing'>

const RowSchema = z
  .object({
    id: z.string(),
    kind: ModelProviderKindSchema,
    label: z.string(),
    base_url: z.string(),
    origin: z.string(),
    is_local: z.literal([0, 1]),
    pricing: ModelPricingSchema,
    key_sealed: z.string().nullable(),
  })
  .transform((row): ModelProviderRow => ({
    id: row.id,
    kind: row.kind,
    label: row.label,
    baseUrl: row.base_url,
    origin: row.origin,
    local: row.is_local === 1,
    pricing: row.pricing,
    keySealed: row.key_sealed,
  }))
const LIVE = 'SELECT * FROM model_providers WHERE removed_at IS NULL'

export const originOf = (baseUrl: string): string => new URL(baseUrl).origin

/** The provider, or null when there is none or it was removed. */
export function providerRow(sqlite: DatabaseSync, id: string): ModelProviderRow | null {
  const row = sqlite.prepare(`${LIVE} AND id = ?`).get(id)
  return row === undefined ? null : RowSchema.parse(row)
}

export const listProviderRows = (sqlite: DatabaseSync): ModelProviderRow[] =>
  sqlite
    .prepare(`${LIVE} ORDER BY id`)
    .all()
    .map((row) => RowSchema.parse(row))

/** False when the id is taken, also by a provider that was removed. */
export function insertProvider(
  sqlite: DatabaseSync,
  body: CreateModelProviderRequest,
  now: string,
): boolean {
  const { changes } = sqlite
    .prepare(
      `INSERT INTO model_providers (id, kind, label, base_url, origin, is_local, pricing, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
    )
    .run(
      body.id,
      body.kind,
      body.label,
      body.baseUrl,
      originOf(body.baseUrl),
      Number(body.local),
      body.pricing,
      now,
      now,
    )
  return Number(changes) === 1
}

/** A key belongs to one origin: the same statement that changes the origin deletes the key (R2-10b). */
export function patchProvider(
  sqlite: DatabaseSync,
  id: string,
  fields: ProviderFields,
  now: string,
): void {
  sqlite
    .prepare(
      `UPDATE model_providers SET label = :label, base_url = :baseUrl, is_local = :local, pricing = :pricing,
         key_sealed = CASE WHEN origin = :origin THEN key_sealed END,
         key_last4 = CASE WHEN origin = :origin THEN key_last4 END,
         origin = :origin, updated_at = :now
       WHERE id = :id AND removed_at IS NULL`,
    )
    .run({
      id,
      label: fields.label,
      baseUrl: fields.baseUrl,
      local: Number(fields.local),
      pricing: fields.pricing,
      origin: originOf(fields.baseUrl),
      now,
    })
}

/** The row stays without its key: its id is taken for good, and past calls keep their provider. */
export function removeProvider(sqlite: DatabaseSync, id: string, now: string): void {
  sqlite
    .prepare(
      `UPDATE model_providers SET removed_at = ?, updated_at = ?, key_sealed = NULL, key_last4 = NULL
       WHERE id = ? AND removed_at IS NULL`,
    )
    .run(now, now, id)
}

/** Stores a key sealed for `origin`; false, and nothing stored, when the provider is not at that origin any more. */
export function setSealedKey(
  sqlite: DatabaseSync,
  id: string,
  origin: string,
  key: { sealed: string; last4: string },
  now: string,
): boolean {
  const { changes } = sqlite
    .prepare(
      `UPDATE model_providers SET key_sealed = ?, key_last4 = ?, updated_at = ?
       WHERE id = ? AND origin = ? AND removed_at IS NULL`,
    )
    .run(key.sealed, key.last4, now, id, origin)
  return Number(changes) === 1
}

export function clearKey(sqlite: DatabaseSync, id: string, now: string): void {
  sqlite
    .prepare(
      `UPDATE model_providers SET key_sealed = NULL, key_last4 = NULL, updated_at = ?
       WHERE id = ? AND removed_at IS NULL`,
    )
    .run(now, id)
}

/** The agents, not removed, whose model or one of whose fallbacks is this provider's. */
export const agentsUsing = (sqlite: DatabaseSync, id: string): string[] =>
  sqlite
    .prepare(
      `SELECT a.id FROM agent_profiles a WHERE a.removed_at IS NULL AND (a.provider_id = :id OR EXISTS (
         SELECT 1 FROM json_each(a.fallbacks) f WHERE f.value ->> '$.providerId' = :id))
       ORDER BY a.id`,
    )
    .all({ id })
    .map((row) => z.object({ id: z.string() }).parse(row).id)
