import {
  ENGINE_CAPABILITIES,
  type AgentDetail,
  type AgentProfile,
  type EngineCapabilities,
} from '@score/contract'
import { screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { coderDetail } from './bold-team-fixtures.ts'
import { open, teamState } from './bold-team-helpers.tsx'
import { provider } from './providers/providers-test-utils.tsx'

// R2-13k: the page of a Score agent, with its editors open for use, has no control for anything its engine lacks.

const scoreAgent = {
  ...coderDetail,
  id: 'builder',
  name: 'builder',
  engine: 'score',
  runtime: 'score',
  runtimeNote: undefined,
  personality: { excerpt: 'I build small changes.', source: 'SOUL.md' },
  model: { id: 'small', label: 'Small', via: 'Demo models', fallback: null },
} as AgentDetail
const profile: AgentProfile = {
  id: 'builder',
  name: 'builder',
  role: '',
  persona: { text: 'I build small changes.', revision: 1 },
  instructions: { text: '', revision: 0 },
  model: { providerId: 'demo', model: 'small' },
  effort: null,
  fallbacks: [],
  sandbox: 'docker',
  network: false,
  workspace: null,
  screen: false,
  desktop: false,
  webSearch: true,
}
function openScoreAgent(profileReply = () => Response.json(profile)) {
  teamState.agentsReply = () => Response.json({ asOfSeq: 1, items: [scoreAgent] })
  teamState.detailReply = () => Response.json(scoreAgent)
  const rest = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), 'http://x')
    if (pathname === '/api/agents/builder/profile') return Promise.resolve(profileReply())
    if (pathname === '/api/model-providers')
      return Promise.resolve(Response.json({ items: [provider({ local: true })] }))
    return rest(input, init)
  })
  open('/b/agents/builder')
}

/** What a control for each capability is called. A capability without one here fails the typecheck. */
const CONTROL: Record<keyof EngineCapabilities, RegExp> = {
  rooms: /\b(room|team chat|bring .* in)\b/i,
  lead: /\b(lead|reports to)\b/i,
  worker: /start a (job|run)/i,
  approvals:
    /asks? you first|without asking|never allow|approv|permission|ask (me )?before|go ahead|\brules?\b/i,
  compact: /compact/i,
  memory: /memory|\bforget\b/i,
  skills: /skill/i,
  subagents: /subagent|helpers/i,
  tasks: /\btask/i,
  schedules: /schedule|routine|repeating/i,
  outside: /trigger/i,
  screen: /screen|take over/i,
  quota: /quota|limits?\b/i,
  apiCost: /cost|spend/i,
  ownProviders: /endpoint|change the model/i,
  stepsInAnswer: /earlier lists?/i,
  rewind: /rewind/i,
}
/** Every control of the page by its name; the list of sections only leads to their one line. */
const controls = () =>
  ['button', 'link', 'checkbox', 'switch', 'radio', 'combobox', 'textbox', 'spinbutton', 'menuitem']
    .flatMap((role) => screen.queryAllByRole(role))
    .filter((item) => item.closest('main') && !item.closest('nav'))
    .map(
      (item) =>
        `${item.getAttribute('aria-label') ?? ''} ${item.textContent} ${
          (item as HTMLInputElement).labels?.[0]?.textContent ?? ''
        }`,
    )

test('no control for what the Score engine lacks, and its own editors are there', async () => {
  openScoreAgent()
  await screen.findByRole('button', { name: 'Change the model' })
  const names = controls()
  expect(names.length).toBeGreaterThan(6)
  for (const [capability, pattern] of Object.entries(CONTROL)) {
    const has = ENGINE_CAPABILITIES.score[capability as keyof EngineCapabilities]
    if (has === false || has === 'no')
      expect(
        names.filter((name) => pattern.test(name)),
        capability,
      ).toEqual([])
  }
  expect(names.some((name) => CONTROL.ownProviders.test(name))).toBe(true)
  expect(screen.getByLabelText<HTMLTextAreaElement>(/^Persona who/).value).toBe(
    profile.persona.text,
  )
})

test('RT.R4-9: its memory, skills and helpers are on its page, as its engine has them', async () => {
  openScoreAgent()
  expect(await screen.findByRole('meter', { name: 'Room in every chat' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Manage skills' })).toBeDefined()
  expect(document.querySelectorAll('#agent-memory-skills')).toHaveLength(1)
  const runsOn = within(document.getElementById('agent-model')!)
  expect(await runsOn.findByText('Subagents')).toBeDefined()
  expect(runsOn.getByRole('button', { name: 'Edit subagents' })).toBeDefined()
})

test('RT.U1-23: its helpers can be set while its profile can’t be read', async () => {
  openScoreAgent(() => new Response('{}', { status: 500 }))
  expect(await screen.findByRole('button', { name: 'Edit subagents' })).toBeDefined()
  expect(screen.queryByText('Engine')).toBeNull()
})

test('the same patterns do find those controls on a Hermes agent’s page', async () => {
  open('/b/agents/builder')
  await screen.findByRole('link', { name: 'Its screen' })
  await waitFor(() => {
    const names = controls()
    for (const capability of ['approvals', 'memory', 'skills', 'subagents', 'screen'] as const)
      expect(
        names.some((name) => CONTROL[capability].test(name)),
        capability,
      ).toBe(true)
  })
})

test('NEW-3: the page of a coding agent says its quota once and breaks its folder at a slash', async () => {
  open('/b/agents/coder')
  const persona = await screen.findByRole('region', { name: 'Personality and instructions' })
  await within(persona).findByText('Workspace')
  expect(document.body.textContent!.match(/ChatGPT plan quota/g)).toHaveLength(1)
  const path = persona.querySelector('.path-text')!
  expect(path.textContent).toBe('/home/user/score-workspaces/coder')
  expect([...path.children].map((part) => part.textContent)).toEqual([
    '/',
    'home/',
    'user/',
    'score-workspaces/',
    'coder',
  ])
  // One title per section, above what it holds.
  const runsOn = document.getElementById('agent-model')!
  expect(within(runsOn).getAllByRole('heading', { level: 2 })).toHaveLength(1)
})
