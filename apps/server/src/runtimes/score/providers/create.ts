import type { ProviderKeys } from '../../../auth/provider-keys.ts'
import { guardedFetch } from '../../../net/guarded-fetch.ts'
import type { PinnedDeps } from '../../../net/pinned-client.ts'
import { pinnedFetch } from '../../../net/pinned-fetch.ts'
import { WEB_SEARCH_TIMEOUT_MS } from '../tools/limits.ts'
import { LIMITS, TurnError, type ModelProvider, type ProviderKind } from '../types.ts'
import { anthropic } from './anthropic.ts'
import { google } from './google.ts'
import type { Connection, KindAdapter } from './kind.ts'
import { LIST_MS, listModels } from './list-models.ts'
import { openaiCompatible } from './openai-compatible.ts'
import { openai } from './openai.ts'
import { stepsOf } from './sdk-replay.ts'
import { toCallOptions, type ReadPicture } from './sdk-request.ts'
import { readReply } from './sdk-stream.ts'
import { searchOnce } from './search.ts'
import { oneRequest } from './wire.ts'

export interface ProviderRow {
  id: string
  kind: ProviderKind
  baseUrl: string
  origin: string
  local: boolean
  keySealed: string | null
}

const KINDS: Readonly<Record<ProviderKind, (connection: Connection) => KindAdapter>> = {
  anthropic,
  google,
  openai,
  'openai-compatible': openaiCompatible,
}
const MAX_BYTES = 32 * 1024 * 1024
/** Always given: without a key a package looks for one in the environment. */
const NO_KEY_WORD = 'local'

/**
 * The provider of one row, and the only place that asks for a whole key of one (invariant R2-2a). The key stays inside these
 * functions: the object has no property that holds it. Throws `TurnError('no_key')` before anything is sent.
 */
export function createProvider(
  row: ProviderRow,
  deps: {
    keys: ProviderKeys
    fetch?: typeof fetch
    net?: PinnedDeps
    readPicture?: ReadPicture | undefined
  },
): ModelProvider {
  const key = deps.keys.keyFor(row) ?? (row.local ? NO_KEY_WORD : null)
  if (key === null) throw new TurnError('no_key')
  const adapter = KINDS[row.kind]({ baseUrl: row.baseUrl, origin: row.origin, key })
  // A local address is a name in this network, or this computer: it goes to the address that was checked (5.4).
  const base =
    deps.fetch ??
    (row.local ? pinnedFetch({ origin: row.origin, maxBytes: MAX_BYTES }, deps.net) : undefined)
  const guard = (firstByteMs: number, idleMs: number, answerMs?: number) =>
    guardedFetch({ origin: row.origin, maxBytes: MAX_BYTES, firstByteMs, idleMs, answerMs }, base)
  // The loop times the silence between events. Here a long one is allowed, because a model that thinks may send no byte.
  const forReplies = guard(LIMITS.firstEventMs, LIMITS.firstEventMs, LIMITS.answerMs)
  const forLists = guard(LIST_MS, LIST_MS)
  // A search is answered whole, so it is silent until its end. The tool has the limit that counts.
  const forSearches = guard(WEB_SEARCH_TIMEOUT_MS, WEB_SEARCH_TIMEOUT_MS)
  return {
    async *stream({ signal, ...req }) {
      const wire = oneRequest(forReplies, adapter.doneLine)
      const origin = { providerId: row.id, model: req.model }
      const options = toCallOptions(req, adapter, row.id, deps.readPicture)
      const model = adapter.model(req.model, wire.fetch)
      const turn = { origin, before: stepsOf(req.replay, origin) }
      yield* readReply(adapter, model, options, wire, signal, turn)
    },
    listModels: (signal) => listModels(adapter, forLists, signal),
    ...(adapter.search && { search: (req) => searchOnce(adapter, forSearches, req) }),
  }
}
