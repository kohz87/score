import type { ProviderKeys } from '../../../auth/provider-keys.ts'
import type { SearchServiceRow } from '../../../domain/web-search/services.ts'
import { guardedFetch, GuardedFetchError } from '../../../net/guarded-fetch.ts'
import type { PinnedDeps } from '../../../net/pinned-client.ts'
import { pinnedFetch } from '../../../net/pinned-fetch.ts'
import { codeOfStatus, fromGuard, retryAfterMs } from '../providers/errors.ts'
import { SERVICE_TIMEOUT_MS, WEB_MAX_BYTES } from '../tools/limits.ts'
import { ModelError, TurnError } from '../types.ts'
import { searxng } from './searxng.ts'
import { tavily } from './tavily.ts'
import type { SearchService, ServiceAdapter } from './types.ts'

/**
 * The service of one row, and beside `providers/create.ts` the only place that asks for a whole key (invariant R2-2a). The key
 * stays inside this function. Every request goes to an address that was looked up and checked for it: one in the person's own
 * network only when they marked it so, and no redirect is followed. Throws `TurnError('no_key')` before anything is sent.
 */
export function createSearchService(
  row: SearchServiceRow,
  { keys, net }: { keys: Pick<ProviderKeys, 'keyFor'>; net?: PinnedDeps | undefined },
): SearchService {
  const { origin, local } = row
  const fetch = guardedFetch(
    {
      ...{ origin, maxBytes: WEB_MAX_BYTES, firstByteMs: SERVICE_TIMEOUT_MS },
      ...{ idleMs: SERVICE_TIMEOUT_MS, totalMs: SERVICE_TIMEOUT_MS },
    },
    pinnedFetch({ origin, maxBytes: WEB_MAX_BYTES, allow: local ? 'typed_local' : 'public' }, net),
  )
  const { request, read, codes } = adapterOf(row, keys)
  return {
    async search(query, signal) {
      signal.throwIfAborted()
      const { url, init } = request(query)
      let answered = false
      try {
        const response = await fetch(url, { ...init, signal })
        answered = true
        const { status } = response
        if (!response.ok) {
          // Its words are not read: they can repeat the key.
          await response.body?.cancel()
          throw new ModelError(codes[status] ?? codeOfStatus(status), {
            status,
            retryAfterMs: retryAfterMs(response.headers.get('retry-after'), Date.now()),
          })
        }
        const found = read(parsed(await response.text()))
        if (!found) throw new ModelError('protocol')
        return found
      } catch (error) {
        if (signal.aborted) throw signal.reason
        if (error instanceof ModelError) throw error
        throw error instanceof GuardedFetchError
          ? fromGuard(error, answered)
          : new ModelError('protocol')
      }
    },
  }
}

function adapterOf(row: SearchServiceRow, keys: Pick<ProviderKeys, 'keyFor'>): ServiceAdapter {
  if (row.service === 'searxng') return searxng(row.baseUrl)
  const key = row.key && keys.keyFor(row.key)
  if (key === null) throw new TurnError('no_key')
  return tavily(key)
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
