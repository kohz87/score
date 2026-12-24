import {
  CodingSignInSchema,
  type CodingRuntime,
  type CodingSignIn,
  type PersonalCodingRuntime,
} from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { apiFetch } from '../../data/api.ts'
import { codingAgentsQuery, codingRuntimesQuery } from '../../routes/team/coding-agent-queries.ts'
import { CHECKING, isInstalled, programProblem, signInState } from './sign-in-model.ts'

const pathOf = (runtime: CodingRuntime) => `coding-agents/runtimes/${runtime}/sign-in`
const PATH = pathOf('codex')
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
 * A coding program on this computer. Why an untested version can't run is known from an agent that uses it: the server
 * checks a version only for an agent.
 */
function useProgram(which: CodingRuntime, wanted: boolean) {
  const programs = useQuery({ ...codingRuntimesQuery, enabled: wanted })
  const info = programs.data?.find(({ runtime }) => runtime === which)
  const checked = useQuery({
    ...codingAgentsQuery,
    enabled: wanted && info?.state === 'untested_version',
  })
  return {
    ...{ programs, info, installed: isInstalled(info) },
    problem: programProblem(info, checked.data),
    looking: checked.isLoading,
    checking: programs.isFetching || checked.isFetching,
    checkAgain: () => {
      void programs.refetch()
      if (info?.state === 'untested_version') void checked.refetch()
    },
  }
}

/** Codex, as Add an agent and Settings show it. */
export function useCodexState(wanted = true) {
  const { looking, ...program } = useProgram('codex', wanted)
  const { programs, info, installed, problem } = program
  const { query: signIn } = useCodexSignIn(wanted && installed)
  return {
    ...program,
    signedIn:
      signIn.data?.status === 'signed_in' &&
      (!signIn.data.run || signIn.data.run.state === 'ended'),
    state: programs.isPending
      ? CHECKING
      : signInState(info, signIn.data, signIn.isPending || looking, problem),
  }
}

/**
 * A program the person signs in to in a terminal, in the same shape as Codex. Score sees nothing of that, so the program is
 * asked whenever this is shown.
 */
export function usePersonalState(runtime: PersonalCodingRuntime, wanted = true) {
  const { looking, ...program } = useProgram(runtime, wanted)
  const { programs, info, installed, problem } = program
  const client = useQueryClient()
  const queryKey = ['coding', 'sign-in', runtime]
  const ask = async (query = '', signal?: AbortSignal) =>
    CodingSignInSchema.parse(
      await apiFetch(`${pathOf(runtime)}${query}`, signal === undefined ? {} : { signal }),
    )
  const signIn = useQuery({
    ...{ queryKey, staleTime: 0, enabled: wanted && installed },
    queryFn: ({ signal }) => ask('', signal),
  })
  const [asking, setAsking] = useState(false)
  return {
    ...program,
    signedIn: signIn.data?.status === 'signed_in',
    state: programs.isPending
      ? CHECKING
      : signInState(info, signIn.data, signIn.isPending || looking, problem),
    checking: program.checking || asking,
    checkAgain: () => {
      setAsking(true)
      // An answer that doesn't come leaves what was known; the button can be pressed again.
      void ask('?fresh=1')
        .then(async (answer) => {
          await client.cancelQueries({ queryKey })
          client.setQueryData(queryKey, answer)
        })
        .catch(() => undefined)
        .finally(() => {
          setAsking(false)
          program.checkAgain()
        })
    },
  }
}
export type ProgramState = ReturnType<typeof usePersonalState>
