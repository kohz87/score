import { randomUUID } from 'node:crypto'
import type { Ingest } from '../../hub/ingest.ts'

/** Tells every open page that these connectors are others now, so that it reads them again. */
export const connectorsChanged =
  (ingest: Pick<Ingest, 'submit'>, onError: (error: unknown) => void) =>
  (ids: readonly string[]): void => {
    if (ids.length === 0) return
    ingest
      .submit({
        source: 'connectors',
        identity: randomUUID(),
        apply: () => ids.map((id) => ({ type: 'connector.updated' as const, data: { id } })),
      })
      .catch(onError)
  }
