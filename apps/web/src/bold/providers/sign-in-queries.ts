import { CodingSignInSchema, signsInHere, type CodingSignIn } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { codingAgentsQuery, codingRuntimesQuery } from '../../routes/team/coding-agent-queries.ts'
import { CHECKING, isInstalled, programProblem, signInState } from './sign-in-model.ts'

const PATH = 'coding-agents/runtimes/codex/sign-in'
const KEY = ['coding', 'sign-in', 'codex']

const runs = (signIn: CodingSignIn | undefined) =>
  Boolean(signIn?.run && signIn.run.state !== 'ended')

/** Asked every two seconds while a sign-in runs, so a second window shows the same one. Not kept once nobody looks. */
export function useCodexSignIn(enabled = true) {
  const client = useQueryClient()
  const query = useQuery({
    queryKey: KEY,
    queryFn: async ({ signal }) => CodingSignInSchema.parse(await apiFetch(PATH, { signal })),
    enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: ({ state }) => (runs(state.data) ? 2000 : false),
  })
  // Plain functions, not mutations: React Query keeps what a mutation was called with, and this one takes a password.
  const send = async (path: string, init?: RequestInit) => {
    const answer = CodingSignInSchema.parse(await apiFetch(path, init))
    await client.cancelQueries({ queryKey: KEY })
    client.setQueryData(KEY, answer)
  }
  return {
    query,
    start: (password: string) => send(PATH, { method: 'POST', body: JSON.stringify({ password }) }),
    cancel: (id: string) => send(`${PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    checkAgain: () => send(`${PATH}?fresh=1`),
  }
}

/**
 * Codex on this computer, as Add an agent and Settings show it. Why an untested version can't run is known from an agent
 * that uses it: the server checks a version only for an agent.
 */
export function useCodexState(wanted = true) {
  const programs = useQuery({ ...codingRuntimesQuery, enabled: wanted })
  const info = programs.data?.find(({ runtime }) => signsInHere(runtime))
  const installed = isInstalled(info)
  const checked = useQuery({
    ...codingAgentsQuery,
    enabled: wanted && info?.state === 'untested_version',
  })
  const problem = programProblem(info, checked.data)
  const { query: signIn } = useCodexSignIn(wanted && installed)
  return {
    ...{ programs, info, installed, problem },
    signIn: signIn.data,
    state: programs.isPending
      ? CHECKING
      : signInState(info, signIn.data, signIn.isPending || checked.isLoading, problem),
    checking: programs.isFetching || checked.isFetching,
    checkAgain: () => {
      void programs.refetch()
      if (info?.state === 'untested_version') void checked.refetch()
    },
  }
}
