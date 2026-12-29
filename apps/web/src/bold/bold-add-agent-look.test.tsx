import type { AgentStyle, AgentSummary } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { createQueryClient } from '../data/query-client.ts'
import { builder } from './bold-team-fixtures.ts'
import { serve } from './providers/providers-test-utils.tsx'
import { useAddAgent } from './use-add-agent.ts'

// NEW LW-s-30: the look of a new agent is a free one until the person picks it, so it changes when the list of agents does.
// The changes of a Hermes profile that were on their way then were thrown away without a word.

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const preview = {
  ...{ kind: 'create', targetName: 'writer', hash: 'a'.repeat(64), exportPath: null },
  inherited: {
    ...{ memories: [], skills: [], plugins: [], approvalSettings: [], credentialsPresent: [] },
  },
  ...{ effects: ['Create profile writer'], blockers: [] },
  pendingWork: {
    ...{ activeRuns: 0, queuedTurns: 0, pendingApprovals: 0, assignments: 0, disposition: '' },
  },
}

function form(answer: () => Promise<Response>) {
  const { sent } = serve({ 'POST agents/preview': answer })
  const client = createQueryClient()
  const { result, rerender } = renderHook(
    ({ agents }: { agents: AgentSummary[] }) => useAddAgent(agents, false, () => {}),
    {
      initialProps: { agents: [] as AgentSummary[] },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  )
  act(() => {
    result.current.setEngine('hermes')
    result.current.setName('writer')
    result.current.setRole('Writes.')
    result.current.hermes.setChosen({ model: 'fake-model' })
  })
  const styleSent = (path: string) =>
    (
      sent.findLast((item) => item.method === 'POST' && item.path === path)?.body as
        { style: AgentStyle } | undefined
    )?.style
  return { result, rerender, styleSent }
}
/** An agent that has the very look the new one was given. */
const with_ = (style: AgentStyle): AgentSummary => ({
  ...builder,
  id: 'other',
  name: 'other',
  style,
})

test('the list of agents comes while the preview is on its way: its answer shows, and the agent gets that look', async () => {
  let arrive!: (response: Response) => void
  const { result, rerender, styleSent } = form(() => new Promise((resolve) => (arrive = resolve)))
  const look = result.current.style
  act(() => result.current.draft.send())
  await waitFor(() => expect(styleSent('agents/preview')).toEqual(look))
  rerender({ agents: [with_(look)] })
  expect(result.current.style).toEqual(look)
  act(() => arrive(Response.json(preview)))
  await waitFor(() => expect(result.current.preview?.effects).toEqual(['Create profile writer']))
  // One more change of the list once the preview is there.
  rerender({ agents: [with_({ color: '#123456', shape: 'square' })] })
  expect(result.current.preview).not.toBeNull()
  act(() => result.current.draft.send())
  await waitFor(() => expect(styleSent('agents')).toEqual(look))
})

test('a refusal shows too, whatever the list of agents did meanwhile', async () => {
  let arrive!: (response: Response) => void
  const { result, rerender } = form(() => new Promise((resolve) => (arrive = resolve)))
  act(() => result.current.draft.send())
  await waitFor(() => expect(result.current.draft.busy).toBe(true))
  rerender({ agents: [with_(result.current.style)] })
  await waitFor(() => expect(arrive).toBeDefined())
  act(() =>
    arrive(Response.json({ error: { code: 'conflict', message: 'Busy.' } }, { status: 409 })),
  )
  await waitFor(() => expect(result.current.draft.problem?.text).toBe('Busy.'))
})

test('what the person changes takes the preview away: a name, and a look of their own', async () => {
  const { result } = form(() => Promise.resolve(Response.json(preview)))
  act(() => result.current.draft.send())
  await waitFor(() => expect(result.current.preview).not.toBeNull())
  act(() => result.current.setStyle({ color: '#8bd450', shape: 'flower' }))
  expect(result.current.preview).toBeNull()
  expect(result.current.style).toEqual({ color: '#8bd450', shape: 'flower' })
  act(() => result.current.draft.send())
  await waitFor(() => expect(result.current.preview).not.toBeNull())
  act(() => result.current.setName('editor'))
  expect(result.current.preview).toBeNull()
})

test('a preview that comes back with its name has the look it was shown with, whatever was asked for since', async () => {
  let refuse = false
  const { result, rerender, styleSent } = form(() =>
    Promise.resolve(
      refuse
        ? Response.json({ error: { code: 'conflict', message: 'Busy.' } }, { status: 409 })
        : Response.json(preview),
    ),
  )
  const look = result.current.style
  act(() => result.current.draft.send())
  await waitFor(() => expect(result.current.preview).not.toBeNull())
  refuse = true
  act(() => result.current.setName('editor'))
  rerender({ agents: [with_(look)] })
  act(() => result.current.draft.send())
  await waitFor(() => expect(result.current.draft.problem?.text).toBe('Busy.'))
  expect(styleSent('agents/preview')).not.toEqual(look)
  act(() => result.current.setName('writer'))
  expect(result.current.preview).not.toBeNull()
  expect(result.current.style).toEqual(look)
  act(() => result.current.draft.send())
  await waitFor(() => expect(styleSent('agents')).toEqual(look))
})
