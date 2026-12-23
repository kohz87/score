import {
  EngineChangedSchema,
  HermesCopyPreviewSchema,
  HermesLeftResponseSchema,
  LeftInHermesSchema,
  type CopyBlocker,
  type CopyPart,
  type EngineChanged,
  type HermesCommand,
  type HermesCopyPreview,
  type HermesCopyRequest,
  type HermesCopyTarget,
} from '@score/contract'
import {
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { ApiError, apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { itemsOf } from './move-model.ts'

// Moving an agent from Hermes, the way back, and "Leave in Hermes" (contract sections 24 and 26, RT.R7-6).

const pathOf = (agentId: string, rest: string) => `agents/${encodeURIComponent(agentId)}/${rest}`
const readCopy = async (
  agentId: string,
  to: HermesCopyTarget,
  signal: AbortSignal,
  part?: CopyPart,
) =>
  HermesCopyPreviewSchema.parse(
    await apiFetch(
      `${pathOf(agentId, 'hermes-copy')}?to=${to}${part === undefined ? '' : `&part=${part}`}`,
      { signal },
    ),
  )

/** Read afresh each time the dialog opens (`opened`), and again only when the person asks: what is shown is what is moved. */
export const copyPreviewQuery = (agentId: string, to: HermesCopyTarget, opened: string) =>
  queryOptions({
    queryKey: ['hermes-copy', agentId, to, opened],
    queryFn: ({ signal }) => readCopy(agentId, to, signal),
    staleTime: Infinity,
    retry: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })

/**
 * "Show all" of a part whose texts didn't fit. Null when Hermes has something else by now: then these aren't the words of
 * the preview on the screen, and it has to be looked at again.
 */
export const wholePartQuery = ({ agentId, to, digest }: HermesCopyPreview, part: CopyPart) =>
  queryOptions({
    queryKey: ['hermes-copy-whole', agentId, to, digest, part],
    queryFn: async ({ signal }) => {
      const whole = await readCopy(agentId, to, signal, part)
      return whole.digest === digest ? itemsOf(whole, part) : null
    },
    enabled: false,
    staleTime: Infinity,
    // Texts of up to 20 MB aren't kept for a dialog that is closed.
    gcTime: 0,
    retry: false,
  })

/** The server has no such copy for this agent (or is one without these routes). */
const notOffered = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 404 || error.status === 422)

export const hermesLeftQuery = queryOptions({
  queryKey: ['hermes-left'],
  queryFn: async ({ signal }) => {
    try {
      return HermesLeftResponseSchema.parse(await apiFetch('settings/hermes-left', { signal }))
    } catch (error) {
      if (notOffered(error)) return null
      throw error
    }
  },
  retry: false,
})

/** Whether the server would copy this agent. Only the server knows; its engine's name isn't asked here. */
export const useCopyOffered = (agentId: string) =>
  useQuery({
    ...hermesLeftQuery,
    select: (left) => left?.onHermes.some((agent) => agent.agentId === agentId) ?? false,
    staleTime: 5 * 60_000,
  })

type Unanswered = { what: string; key: string }
/** The requests on their way, and per agent the key of the last one that got no answer. */
const books = new WeakMap<
  QueryClient,
  { running: Map<string, Promise<unknown>>; unanswered: Map<string, Unanswered> }
>()
const noAnswer = (error: unknown): boolean =>
  error instanceof TypeError ||
  (error instanceof ApiError && (error.status === 0 || error.code === 'idempotency_pending'))

/**
 * Sends a change of one agent. Each attempt has a new key. Pressing again after no answer came sends the same attempt with
 * the same key, so the server does it once; pressing twice at once is one request. `known`: what makes it the same attempt,
 * without the password.
 */
async function sendOnce(
  client: QueryClient,
  agentId: string,
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: object,
  known: object | undefined = body,
): Promise<unknown> {
  const book = books.get(client) ?? { running: new Map(), unanswered: new Map() }
  books.set(client, book)
  const what = JSON.stringify([method, path, known])
  const running = book.running.get(what)
  if (running) return running
  const before = book.unanswered.get(agentId)
  const key = before?.what === what ? before.key : newId()
  const sent = apiFetch(path, {
    method,
    headers: { 'Idempotency-Key': key },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  book.running.set(what, sent)
  try {
    const answer = await sent
    book.unanswered.delete(agentId)
    return answer
  } catch (error) {
    if (noAnswer(error)) book.unanswered.set(agentId, { what, key })
    else book.unanswered.delete(agentId)
    throw error
  } finally {
    book.running.delete(what)
  }
}

function readAgain(client: QueryClient, agentId: string) {
  for (const queryKey of [
    ['team'],
    ['chat', 'agents'],
    ['coding'],
    ['mcp-servers'],
    ['hermes-left'],
    ['hermes-back', agentId],
    // The copied jobs, which a move makes and the way back turns off.
    ['bold', 'repeating'],
  ])
    void client.invalidateQueries({ queryKey })
}

/** What a move did, and what is left to do after it. */
export interface Moved {
  to: HermesCopyTarget
  changed: EngineChanged
  jobs: number
  /** The commands that were left when it was moved. */
  after: readonly HermesCommand[]
}
export type MoveState = 'moving' | Moved | null
/** Outlives the dialog and the page of the old engine: closing in the middle changes nothing. Never holds a password. */
export const moveStateQuery = (agentId: string) =>
  queryOptions<MoveState>({
    queryKey: ['hermes-move', agentId],
    queryFn: skipToken,
    gcTime: Infinity,
  })
export function useMoveState(agentId: string): MoveState {
  return useQuery(moveStateQuery(agentId)).data ?? null
}

/** A plain function: the password must not be in any cache. */
export async function moveAgent(
  client: QueryClient,
  agentId: string,
  request: HermesCopyRequest,
  after: readonly HermesCommand[],
): Promise<void> {
  const { queryKey } = moveStateQuery(agentId)
  const known = { ...request, password: undefined }
  client.setQueryData(queryKey, 'moving')
  try {
    const answer = await sendOnce(
      ...([client, agentId, 'POST', pathOf(agentId, 'hermes-copy'), request, known] as const),
    )
    const changed = EngineChangedSchema.parse(answer)
    const moved: Moved = { to: request.to, changed, jobs: request.jobs.length, after }
    client.setQueryData(queryKey, moved)
  } catch (error) {
    client.setQueryData(queryKey, null)
    throw error
  } finally {
    // Also after a refusal or no answer: it may have moved.
    readAgain(client, agentId)
  }
}

/** A plain function, for the same reason. */
export async function returnToHermes(
  client: QueryClient,
  agentId: string,
  password: string,
): Promise<EngineChanged> {
  const known = { engine: 'hermes', confirm: true }
  const answer = await sendOnce(
    ...([
      client,
      agentId,
      'PUT',
      pathOf(agentId, 'engine'),
      { ...known, password },
      known,
    ] as const),
  )
  return EngineChangedSchema.parse(answer)
}
export async function leaveInHermes(client: QueryClient, agentId: string) {
  const answer = await sendOnce(client, agentId, 'PUT', pathOf(agentId, 'left-in-hermes'))
  return LeftInHermesSchema.parse(answer)
}
export async function takeBack(client: QueryClient, agentId: string): Promise<void> {
  await sendOnce(client, agentId, 'DELETE', pathOf(agentId, 'left-in-hermes'))
}
/** After the way back, leaving and taking back. */
export function useReadAgain(agentId: string): () => void {
  const client = useQueryClient()
  return () => readAgain(client, agentId)
}

export const copyChanged = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'copy_changed'
const Refused = HermesCopyPreviewSchema.pick({ blockers: true })
/** What stands in the way now, from a refusal of something that was free when it was shown. */
export function blockersNow(error: unknown): CopyBlocker[] | null {
  if (!(error instanceof ApiError)) return null
  if (error.code !== 'engine_change_blocked' && error.code !== 'agent_busy') return null
  const { data } = Refused.safeParse(error.details)
  return data && data.blockers.length > 0 ? data.blockers : null
}
