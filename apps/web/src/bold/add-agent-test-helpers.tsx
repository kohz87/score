import type { AgentSummary, CodingRuntimeInfo } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, vi } from 'vitest'
import { createQueryClient } from '../data/query-client.ts'
import { JoinedNotice } from './agent-page/JoinedNotice.tsx'
import { BoldAddAgent } from './BoldAddAgent.tsx'
import { field, provider, serve } from './providers/providers-test-utils.tsx'

// The dialog as the Agents page opens it, over a made-up Score server.

const system = (withHermes: boolean) => ({
  mode: 'fake',
  hermes: {
    ...{ version: null, reachable: withHermes, apiServer: withHermes },
    ...{ capabilities: [], servedProfiles: [] },
    ...(!withHermes && { neverSeen: true }),
  },
  bridge: { producers: 0, lastSeenAt: null, isolation: 'unknown' },
  compatibility: { fingerprint: 'x', tested: true, disabled: [] },
  agentIsolation: 'same_user',
  degraded: [],
})
export const codexInfo = (over: Partial<CodingRuntimeInfo> = {}) => ({
  ...{ runtime: 'codex', label: 'Codex', state: 'ready', version: '0.160.1' },
  ...{ testedVersions: ['0.160.1'], quota: '', message: null },
  ...{ unverifiedPermissions: [], ...over },
})
export const codexAgent = (id: string, cli: object = {}) => ({
  ...{ id, name: id, role: '', instructions: '', instructionsEtag: 'e', runtime: 'codex' },
  ...{ workspace: `/data/${id}`, permission: 'workspace-write', model: null },
  ...{ style: { color: '#6b8cff', shape: 'circle-dot' }, quota: '', quotaFloorPercent: 10 },
  cli: {
    ...{ state: 'ready', version: '0.160.1', testedVersions: ['0.160.1'], problem: null },
    ...cli,
  },
  ...{ heldGroups: [], createdAt: '2026-10-24T10:00:00.000Z' },
})
export const scoreAgent = (id: string, over: object = {}) => ({
  ...{ id, name: id, role: '', effort: null, fallbacks: [] },
  persona: { text: '', revision: 0 },
  instructions: { text: '', revision: 0 },
  model: { providerId: 'demo', model: 'small' },
  ...{ sandbox: 'docker', network: false, workspace: `/data/${id}`, folderProblem: null },
  ...{ screen: false, desktop: false, webSearch: true, ...over },
})

type Answers = Parameters<typeof serve>[0]
const disposers: (() => void)[] = []
beforeEach(() => window.localStorage.clear())
afterEach(() => {
  cleanup()
  disposers.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})

export function openAdd(
  answers: Answers = {},
  { agents = [], hermes = false }: { agents?: AgentSummary[]; hermes?: boolean } = {},
) {
  const { sent, by } = serve({
    'GET system': () => Response.json(system(hermes)),
    'GET model-providers': () => Response.json({ items: [provider()] }),
    'GET model-providers/demo/models': () =>
      Response.json({ items: [{ model: 'small', label: 'Small', contextTokens: null }] }),
    'GET coding-agents/runtimes': () => Response.json({ items: [codexInfo()] }),
    'GET coding-agents/runtimes/codex/sign-in': () =>
      Response.json({ status: 'signed_in', run: null }),
    'GET coding-agents/runtimes/codex/models': () =>
      Response.json({ models: [{ id: 'fast', name: 'Fast' }], source: 'cache' }),
    ...answers,
  })
  const client = createQueryClient()
  const router = createMemoryRouter(
    [
      { path: '/b/agents', element: <BoldAddAgent agents={agents} phone={false} /> },
      { path: '/b/agents/:id', element: <JoinedNotice /> },
      { path: '*', element: null },
    ],
    { initialEntries: ['/b/agents?add=agent'] },
  )
  disposers.push(() => {
    router.dispose()
    client.clear()
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { sent, by, router }
}

export const type = (label: string | RegExp, value: string) =>
  fireEvent.change(field(label), { target: { value } })
export const where = (router: ReturnType<typeof openAdd>['router']) => router.state.location
export const opened = (router: ReturnType<typeof openAdd>['router'], id: string) =>
  waitFor(() => {
    if (where(router).pathname !== `/b/agents/${id}` || screen.queryByRole('dialog'))
      throw new Error(`Still at ${where(router).pathname}`)
  })
export async function chooseCodex() {
  type('Engine', 'codex')
  await screen.findByText('Ready · uses your ChatGPT plan')
}
export const moreOptions = () =>
  fireEvent.click(screen.getByRole('button', { name: 'More options' }))
