import type { AgentSummary, Trigger } from '@score/contract'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { BoldTriggers } from './BoldTriggers.tsx'
import { agents as people, renderInRoom } from './room/room-test-utils.tsx'
import type { TeamChoice } from './room/team-choice.tsx'
import {
  agentChoice,
  blankWizard,
  editWizard,
  targetChange,
  targetChosen,
} from './triggers/wizard-model.ts'

// "Who gets this?" in a trigger's form and on its card (RT.U3-16).

const trigger: Trigger = {
  id: 'trg_1',
  name: 'New question',
  app: 'Portal',
  mapping: { ref: 'id' },
  template: 'Answer {{id}}',
  reportBack: { mode: 'off' },
  url: 'http://127.0.0.1:5560/hooks/trg_1',
  sample: null,
  lastCalledAt: null,
  createdAt: '2026-12-24T10:00:00.000Z',
  teamRoomId: null,
  agentId: null,
  closeWhenAnswered: false,
}
const agent = (id: string, name: string, engine: AgentSummary['engine']): AgentSummary => ({
  ...people[0]!,
  ...{ id, name, engine },
})
const AGENTS = [
  agent('builder', 'Builder', 'score'),
  agent('coder', 'Coder', 'codex'),
  agent('helper', 'Helper', 'claude-code'),
]

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function mount(items: Trigger[], agents = AGENTS) {
  const sent: { method: string; body: Record<string, unknown> }[] = []
  let list = items
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), 'http://x')
    const method = init?.method ?? 'GET'
    if (method !== 'GET')
      sent.push({ method, body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    const answer =
      pathname === '/api/agents'
        ? { asOfSeq: 1, items: agents }
        : pathname === '/api/triggers' && method === 'GET'
          ? { items: list }
          : pathname === '/api/triggers'
            ? { trigger, secret: `whsec_${'A'.repeat(43)}=` }
            : method === 'PATCH'
              ? (list = [{ ...trigger, ...sent.at(-1)!.body } as Trigger])[0]
              : null
    return Promise.resolve(
      answer
        ? Response.json(answer, {
            status: pathname === '/api/triggers' && method === 'POST' ? 201 : 200,
          })
        : Response.json({ error: { code: 'not_found', message: 'No' } }, { status: 404 }),
    )
  })
  renderInRoom(<BoldTriggers />, ['/b'])
  return sent
}
const options = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((option) => option.textContent)

test('a new trigger can go to one agent; those that work for the person only are not offered', async () => {
  const sent = mount([])
  fireEvent.click(screen.getByRole('button', { name: 'New trigger' }))
  const dialog = within(screen.getByRole('dialog', { name: 'New trigger' }))
  expect(dialog.getByRole('group', { name: 'Who gets this?' })).toBeDefined()
  expect(dialog.getByRole<HTMLInputElement>('radio', { name: /^A team/ }).checked).toBe(true)
  fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Q' } })
  fireEvent.change(dialog.getByLabelText('App it comes from'), { target: { value: 'Portal' } })
  fireEvent.click(dialog.getByRole('radio', { name: /^One agent/ }))
  const create = dialog.getByRole<HTMLButtonElement>('button', { name: 'Create the address' })
  // Nobody is chosen for the person.
  expect(create.disabled).toBe(true)
  const select = dialog.getByRole('combobox', { name: /^Agent/ })
  await waitFor(() => expect(options(select)).toEqual(['Choose an agent', 'Builder', 'Coder']))
  expect(dialog.getByText(/work for you only/)).toBeDefined()
  fireEvent.change(select, { target: { value: 'builder' } })
  expect(create.disabled).toBe(false)
  fireEvent.click(create)
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]!.body).toMatchObject({ agentId: 'builder' })
  expect(sent[0]!.body).not.toHaveProperty('teamRoomId')
})

test('the card says who gets the calls, and why they are refused; Edit opens where to choose again', async () => {
  mount([{ ...trigger, agentId: 'builder' }])
  const card = (await screen.findByText('New question')).closest('article')!
  await waitFor(() => expect(card.textContent).toContain('Goes to Builder.'))
  expect(within(card).queryByRole('alert')).toBeNull()
  cleanup()

  const problem = 'The agent of this trigger is gone.'
  const sent = mount([{ ...trigger, agentId: 'left', problem, sample: { id: 1 } }])
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain(`Calls are refused. ${problem}`)
  expect(alert.getAttribute('data-protected')).toBe('block')
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Edit trigger' }))
  const select = dialog.getByRole<HTMLSelectElement>('combobox', { name: /^Agent/ })
  expect(select.value).toBe('')
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled).toBe(true)
  await waitFor(() => expect(options(select)).toHaveLength(3))
  fireEvent.click(dialog.getByRole('radio', { name: /^A team/ }))
  fireEvent.click(dialog.getByRole('button', { name: 'Next' }))
  fireEvent.click(dialog.getByRole('button', { name: 'Map fields' }))
  fireEvent.click(dialog.getByRole('button', { name: 'Next' }))
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]!.body).toMatchObject({ teamRoomId: null })
})

test('one that was never called can be put right too: the choice is kept before its first call is awaited', async () => {
  const problem = 'The agent of this trigger is gone.'
  const sent = mount([{ ...trigger, agentId: 'left', problem }])
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Edit trigger' }))
  const select = dialog.getByRole<HTMLSelectElement>('combobox', { name: /^Agent/ })
  await waitFor(() => expect(options(select)).toHaveLength(3))
  fireEvent.change(select, { target: { value: 'builder' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Next' }))
  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]).toEqual({ method: 'PATCH', body: { agentId: 'builder' } })
  await waitFor(() => expect(dialog.queryByRole('combobox')).toBeNull())
})

test('a coding agent is offered no report-back', async () => {
  mount([{ ...trigger, agentId: 'coder' }])
  await screen.findByText(/Goes to Coder/)
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Edit trigger' }))
  fireEvent.click(dialog.getByRole('button', { name: 'Next' }))
  expect(dialog.getAllByRole('radio')).toHaveLength(1)
  expect(dialog.getByText(/can’t report back/)).toBeDefined()
  expect(
    dialog.getByRole('checkbox', { name: 'Close the job when the agent has answered' }),
  ).toBeDefined()
})

test('a change names a target only when it changes, never two, and none that is not here', () => {
  const id = fc.constantFrom('builder', 'coder', 'helper', 'left')
  const team = fc.constantFrom(null, 'room-1', 'room-2', 'room-gone')
  const teams = {
    teams: [{ id: 'room-1' }, { id: 'room-2' }],
    several: true,
  } as unknown as TeamChoice
  const agents = agentChoice(AGENTS)
  const target = fc.oneof(
    id.map((agentId) => ({ agentId, teamRoomId: null })),
    team.map((teamRoomId) => ({ agentId: null, teamRoomId })),
  )
  fc.assert(
    fc.property(
      target,
      fc.constantFrom('agent' as const, 'team' as const),
      fc.option(id),
      team,
      (stored, to, agentId, teamRoomId) => {
        const old = { ...trigger, ...stored }
        expect(targetChange(editWizard(old), old)).toEqual({})
        const wizard = { ...editWizard(old), to, agentId, teamRoomId }
        if (!targetChosen(wizard, teams, agents)) return
        const change = targetChange(wizard, old)
        expect(Object.keys(change).length).toBeLessThanOrEqual(1)
        // What the server makes of it is what was chosen.
        const now =
          'agentId' in change
            ? { ...change, teamRoomId: null }
            : 'teamRoomId' in change
              ? { ...change, agentId: null }
              : stored
        expect(now).toEqual(
          to === 'agent' ? { agentId, teamRoomId: null } : { agentId: null, teamRoomId },
        )
        expect(['helper', 'left', 'room-gone']).not.toContain(now.agentId ?? now.teamRoomId)
      },
    ),
  )
  expect(targetChosen({ ...blankWizard(), to: 'agent' }, teams, agents)).toBe(false)
})
