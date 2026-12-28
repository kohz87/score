import { ApprovalSchema, type Approval, type ApprovalChoice } from '@score/contract'
import { hashKey, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMemo, useSyncExternalStore } from 'react'
import { pairingProblem } from '../../bold/bold-errors.ts'
import { settingProblem } from '../../bold/setting-problem.ts'
import { requestState } from '../../bold/room/approval-queue.ts'
import { ApiError, apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { useStreamQuery } from '../../data/query-client.ts'
import type { StreamSnapshot } from '../../data/resync.ts'
import { refusedAlways, unsentTicks, type ListPress } from './approval-list-model.ts'
import { approvalsQuery } from './queries.ts'

// RT.U1-20: the answers this tab has given. A card leaves the moment it is answered, so where its answer stands can't live
// in the card: it lives here, and every list, badge and card reads the requests through it.

type Answer =
  | { state: 'sending' }
  /** `bases`: the request as every list held it when it was answered. A list that holds another one is newer. */
  | { state: 'answered'; bases: readonly Approval[]; result: Approval }
  | { state: 'failed'; reason: string }

interface Store {
  answers: ReadonlyMap<string, Answer>
  listeners: Set<() => void>
}
const stores = new WeakMap<QueryClient, Store>()

function storeOf(client: QueryClient): Store {
  const known = stores.get(client)
  if (known) return known
  const made: Store = { answers: new Map(), listeners: new Set() }
  stores.set(client, made)
  return made
}

function put(store: Store, id: string, answer: Answer | null) {
  const next = new Map(store.answers)
  if (answer) next.set(id, answer)
  else next.delete(id)
  store.answers = next
  store.listeners.forEach((listener) => listener())
}

export function useAnswers(): ReadonlyMap<string, Answer> {
  const store = storeOf(useQueryClient())
  return useSyncExternalStore(
    (listener) => {
      store.listeners.add(listener)
      return () => store.listeners.delete(listener)
    },
    () => store.answers,
  )
}

/** The request as this tab knows it: with its own answer on it until the server's word of it arrives. */
export function withAnswer(approval: Approval, answers: ReadonlyMap<string, Answer>): Approval {
  const answer = answers.get(approval.id)
  if (answer?.state === 'sending') return { ...approval, delivery: 'intent' }
  if (answer?.state === 'answered' && answer.bases.includes(approval)) return answer.result
  return approval
}

/** Every request, newest first, with this tab's answers on them. All that ask, count or show requests read this. */
export function useApprovals() {
  const read = useStreamQuery(approvalsQuery)
  const answers = useAnswers()
  const data = useMemo(
    () => read.data?.map((approval) => withAnswer(approval, answers)),
    [read.data, answers],
  )
  return { status: read.status, data }
}

/** The request as each list holds it now: the shared one, and one agent's waiting ones (Screens). */
function held(client: QueryClient, id: string): Approval[] {
  const lists = client.getQueriesData<StreamSnapshot<Approval[]>>({
    predicate: ({ queryKey }) =>
      hashKey(queryKey) === hashKey(approvalsQuery.key) || queryKey[1] === 'pending-approvals',
  })
  return lists.flatMap(([, list]) => list?.data.filter((item) => item.id === id) ?? [])
}

/** An answer the server took but never said more about: after this the list's own word counts again. */
const HEARD_MS = 30_000

/** Sends one answer for one request, once: a second press while it is on its way does nothing. */
export async function sendAnswer(
  client: QueryClient,
  id: string,
  shown: Approval | undefined,
  choice: ApprovalChoice,
  list: ListPress = {},
): Promise<Approval | null> {
  const store = storeOf(client)
  if (store.answers.get(id)?.state === 'sending') return null
  const bases = [...held(client, id), ...(shown ? [shown] : [])]
  put(store, id, { state: 'sending' })
  const settle = (result: Approval) => {
    unsentTicks.delete(id)
    refusedAlways.delete(id)
    const answer: Answer = { state: 'answered', bases, result }
    put(store, id, answer)
    setTimeout(() => {
      if (store.answers.get(id) === answer && result.status === 'pending') put(store, id, null)
    }, HEARD_MS)
    return result
  }
  try {
    return settle(
      ApprovalSchema.parse(
        await apiFetch(`approvals/${encodeURIComponent(id)}/decision`, {
          method: 'POST',
          headers: { 'Idempotency-Key': newId() },
          body: JSON.stringify({ choice, ...list }),
        }),
      ),
    )
  } catch (caught) {
    const refused = caught instanceof ApiError && caught.status === 409 ? caught : null
    const now = ApprovalSchema.safeParse(refused?.details).data
    // Answered in another tab or over meanwhile: it shows as it is now.
    if (now?.id === id && requestState(now) !== 'waiting') return settle(now)
    if (list.ticked) unsentTicks.set(id, list.ticked)
    if (list.forAgent) refusedAlways.add(id)
    // "Forbidden" also stands for a browser that isn't paired: with a password it is about the password.
    const secret = list.password === undefined ? null : settingProblem(caught, '')
    put(store, id, {
      state: 'failed',
      reason:
        (secret?.password && secret.text) ||
        pairingProblem(caught) ||
        (caught instanceof ApiError ? caught.message : 'Couldn’t send your answer. Try again.'),
    })
    return null
  }
}
