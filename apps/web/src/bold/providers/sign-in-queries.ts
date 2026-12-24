import {
  CodingSignInSchema,
  CodingSwitchesResponseSchema,
  CodingSwitchSchema,
  signsInHere,
  type CodingRuntime,
  type CodingSignIn,
  type CodingSwitch,
  type CodingSwitchPatch,
  type SwitchedCodingRuntime,
} from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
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
 * A coding program on this computer. Why an untested version can't run is known from an agent that uses it: the server
 * checks a version only for an agent.
 */
function useProgram(is: (runtime: CodingRuntime) => boolean, wanted: boolean) {
  const programs = useQuery({ ...codingRuntimesQuery, enabled: wanted })
  const info = programs.data?.find(({ runtime }) => is(runtime))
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
  const { looking, ...program } = useProgram(signsInHere, wanted)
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

const SWITCHES = 'coding-agents/switches'
/** Read again whenever it is shown: a person signs in to these programs in a terminal, where Score sees nothing of it. */
const switchesQuery = {
  queryKey: ['coding', 'switches'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    CodingSwitchesResponseSchema.parse(await apiFetch(SWITCHES, { signal })).items,
  staleTime: 0,
}

/** The coding programs that a person can turn off (RT.CC-1). To read this asks each whether it is signed in. */
export function useCodingSwitches(wanted = true) {
  const client = useQueryClient()
  const query = useQuery({ ...switchesQuery, enabled: wanted })
  const put = async (work: () => Promise<CodingSwitch[]>) => {
    const items = await work()
    await client.cancelQueries({ queryKey: switchesQuery.queryKey })
    client.setQueryData(switchesQuery.queryKey, items)
  }
  return {
    query,
    /** No mutation, for the same reason as above: it takes a password. */
    change: async (runtime: SwitchedCodingRuntime, patch: CodingSwitchPatch) => {
      await put(async () => {
        const next = CodingSwitchSchema.parse(
          await apiFetch(`${SWITCHES}/${runtime}`, {
            method: 'PATCH',
            body: JSON.stringify(patch),
          }),
        )
        return (client.getQueryData<CodingSwitch[]>(switchesQuery.queryKey) ?? []).map((one) =>
          one.runtime === runtime ? next : one,
        )
      })
      // What it runs, who can work and what an agent may be made with all follow the switch.
      for (const queryKey of [['coding', 'runtimes'], ['coding', 'agents'], ['team'], ['chat']])
        void client.invalidateQueries({ queryKey })
    },
    checkAgain: () =>
      put(
        async () => CodingSwitchesResponseSchema.parse(await apiFetch(`${SWITCHES}?fresh=1`)).items,
      ),
  }
}

/** A program with a switch, in the same shape as Codex. */
export function useSwitchedState(runtime: SwitchedCodingRuntime, wanted = true) {
  const { looking, ...program } = useProgram((one) => one === runtime, wanted)
  const { query, checkAgain } = useCodingSwitches(wanted)
  const [asking, setAsking] = useState(false)
  const status = query.data?.find((one) => one.runtime === runtime)?.program?.signedIn ?? 'unknown'
  const { programs, info, problem } = program
  return {
    ...program,
    signedIn: status === 'signed_in',
    state: programs.isPending
      ? CHECKING
      : signInState(info, { status, run: null }, query.isPending || looking, problem),
    checking: program.checking || asking,
    checkAgain: () => {
      setAsking(true)
      // An answer that doesn't come leaves what was known; the button can be pressed again.
      void checkAgain()
        .catch(() => undefined)
        .finally(() => {
          setAsking(false)
          program.checkAgain()
        })
    },
  }
}
export type ProgramState = ReturnType<typeof useSwitchedState>
