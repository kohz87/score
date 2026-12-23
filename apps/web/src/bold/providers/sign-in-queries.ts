import { CodingSignInSchema, type CodingSignIn } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'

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
