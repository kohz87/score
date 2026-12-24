import {
  FinishSignInResponseSchema,
  StartSignInResponseSchema,
  type FinishSignInRequest,
  type McpServer,
  type StartGoogleSignInRequest,
  type StartSignInRequest,
} from '@score/contract'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { useStream } from '../../data/query-client.ts'
import { watchList } from '../../data/watch-list.ts'
import { connectorsQuery, useConnectors } from './connector-queries.ts'
import { waitingPrograms, type WaitingProgram } from './program-model.ts'
import { endedSignIns, type EndedSignIn } from './sign-in-model.ts'

// Signing in and out (contract section 24). No `Idempotency-Key`: a start and a return each count once, and the answer of a
// start leads to a page that nobody else may see. Plain functions, as nothing here may stay in a cache.

const post = (path: string, body: unknown) =>
  apiFetch(path, { method: 'POST', body: JSON.stringify(body) })
const pathOf = (id: string, what: string) => `mcp-servers/${encodeURIComponent(id)}/${what}`

export const startSignIn = async (id: string, body: StartSignInRequest): Promise<string> =>
  StartSignInResponseSchema.parse(await post(pathOf(id, 'sign-in'), body)).address
export const startGoogle = async (body: StartGoogleSignInRequest): Promise<string> =>
  StartSignInResponseSchema.parse(await post('mcp-sign-ins/google', body)).address
export const finishSignIn = async (body: FinishSignInRequest): Promise<string[]> =>
  FinishSignInResponseSchema.parse(await post('mcp-sign-ins/finish', body)).ids

export function useSignOut() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => post(pathOf(id, 'sign-out'), {}),
    onSettled: () => client.invalidateQueries({ queryKey: connectorsQuery.queryKey }),
  })
}

const NONE: readonly McpServer[] = []
/** What of the connectors waits for a person, for the bell. Reads them again when one changes anywhere. */
export function useWaitingConnectors(): {
  signIns: EndedSignIn[]
  programs: WaitingProgram[]
  isPending: boolean
  isError: boolean
} {
  const client = useQueryClient()
  const stream = useStream()
  useEffect(
    () =>
      watchList(client, stream, {
        ...{ queryKey: connectorsQuery.queryKey, type: 'connector.updated' },
      }),
    [client, stream],
  )
  const { data = NONE, error, isPending } = useConnectors()
  // A browser that isn't paired can do neither, and an older server has none.
  const none = error instanceof ApiError && [401, 403, 404].includes(error.status)
  return {
    signIns: endedSignIns(data),
    programs: waitingPrograms(data),
    isPending,
    isError: error !== null && !none,
  }
}
