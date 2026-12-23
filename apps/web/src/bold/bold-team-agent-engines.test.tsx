import type { AgentDetail } from '@score/contract'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AGENT_SECTIONS, HASH_TARGETS } from './agent-page/agent-sections.ts'
import { builder, coderDetail } from './bold-team-fixtures.ts'
import { disposers, open, teamState, openAgentEdit } from './bold-team-helpers.tsx'

// RT.U1-7: what an engine lacks on the agent page, a Score agent's page, and every link into the page.

const scoreAgent = {
  ...coderDetail,
  id: 'builder',
  name: 'builder',
  engine: 'score',
  runtime: 'score',
  runtimeNote: undefined,
  personality: { excerpt: 'I build small changes.', source: 'SOUL.md' },
  model: { id: 'demo/one', label: 'Demo one', via: 'Demo keys', fallback: null },
} as AgentDetail

function openScoreAgent() {
  teamState.agentsReply = () => Response.json({ asOfSeq: 1, items: [scoreAgent] })
  teamState.detailReply = () => Response.json(scoreAgent)
  open('/b/agents/builder')
}
const sentTo = (method: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === method)
    .map(([input, init]) => ({
      path: new URL(String(input), 'http://x').pathname,
      headers: new Headers(init?.headers),
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : null,
    }))

test('a Score agent’s page shows what it is, one line for each section it lacks, and no control for them', async () => {
  openScoreAgent()
  const persona = await screen.findByRole('region', { name: 'Profile' })
  expect(within(persona).getByText('I build small changes.')).toBeDefined()
  expect(
    within(screen.getByRole('region', { name: 'Runs on' })).getByText('Demo one'),
  ).toBeDefined()
  expect(screen.queryByText(/no longer available/)).toBeNull()
  // RT.R6-8: it can have a screen now.
  expect(screen.getByRole('link', { name: 'Its screen' }).getAttribute('href')).toBe(
    '/b/screen/builder',
  )
  const memory = document.getElementById('agent-memory-skills')!
  // RT.R4-9: it has both now, and the line that said it doesn't is gone.
  expect(within(memory).getByRole('button', { name: 'Open memory' })).toBeDefined()
  expect(within(memory).getByRole('button', { name: 'Manage skills' })).toBeDefined()
  expect(within(memory).queryByText(/don’t have memory or skills/)).toBeNull()
  // RT.R3-16: it runs commands and has tools now, so the lines that said it can't are gone.
  expect(screen.queryByText(/nothing to ask you about|don’t have tools yet/)).toBeNull()
  expect(
    within(document.getElementById('agent-safety')!).getByText(/Where its commands run/),
  ).toBeDefined()
  expect(
    within(document.getElementById('agent-section-tools')!).getByText(/the connectors ticked here/),
  ).toBeDefined()
})

test('removing a Score agent asks its own route, not the coding agents’', async () => {
  openScoreAgent()
  const menu = await screen.findByRole('navigation', { name: 'Sections' })
  fireEvent.click(within(menu).getByRole('button', { name: 'Remove builder' }))
  const panel = await screen.findByRole('group', { name: 'Remove builder' })
  const box = within(panel).queryByRole('textbox')
  if (box) fireEvent.change(box, { target: { value: 'builder' } })
  const confirm = within(panel)
    .getAllByRole('button')
    .find((button) => button.textContent !== 'Cancel')!
  fireEvent.click(confirm)
  await waitFor(() => expect(sentTo('DELETE')).toHaveLength(1))
  expect(sentTo('DELETE')[0]!.path).toBe('/api/score-agents/builder')
  expect(sentTo('DELETE')[0]!.headers.get('Idempotency-Key')).toBeTruthy()
})

test('a Score agent’s name and role are saved in its own profile', async () => {
  openScoreAgent()
  await openAgentEdit()
  const role = await screen.findByLabelText(/role/i, { selector: 'input, textarea' })
  fireEvent.change(role, { target: { value: 'Builds the feed' } })
  fireEvent.submit(role.closest('form')!)
  await waitFor(() => expect(sentTo('PATCH')).toHaveLength(1))
  expect(sentTo('PATCH')[0]).toMatchObject({
    path: '/api/agents/builder/profile',
    body: { name: 'builder', role: 'Builds the feed' },
  })
})

test('every link into the page, old and new, lands on a part of it', async () => {
  const landed: string[] = []
  Element.prototype.scrollIntoView = function (this: Element) {
    landed.push(this.id)
  }
  const links = [
    ...AGENT_SECTIONS.map(({ id }) => ({ id, section: id as string })),
    ...Object.entries(HASH_TARGETS).map(([id, target]) => ({ id, section: target.section })),
  ]
  for (const agent of ['builder', 'coder'])
    for (const { id, section } of links) {
      landed.length = 0
      open(`/b/agents/${agent}#${id}`)
      await waitFor(() => expect(landed, `${agent} #${id}`).not.toEqual([]))
      const at = document.getElementById(landed.at(-1)!)!
      // The card itself, or the section that holds it.
      expect(document.getElementById(section)!.contains(at), `${agent} #${id} → ${at.id}`).toBe(
        true,
      )
      cleanup()
      disposers.splice(0).forEach((dispose) => dispose())
    }
}, 30_000)

test('the Hermes agent keeps its screen link; a Codex agent has none', async () => {
  open('/b/agents/builder')
  expect(await screen.findByRole('link', { name: 'Its screen' })).toBeDefined()
  expect(builder.runtime).toBeUndefined()
  cleanup()
  open('/b/agents/coder')
  await screen.findByRole('navigation', { name: 'Sections' })
  expect(screen.queryByRole('link', { name: 'Its screen' })).toBeNull()
})
