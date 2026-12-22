import type { AgentSummary } from '@score/contract'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { AgentChips } from './AgentChips.tsx'

afterEach(cleanup)

function agent(
  id: string,
  name: string,
  status: AgentSummary['status'],
  color = '#6B4EFF',
): AgentSummary {
  return { id, name, status, style: { color, shape: 'circle-dot' } } as unknown as AgentSummary
}

function renderChips(agents: AgentSummary[], memberIds: string[]) {
  return render(
    <MemoryRouter>
      <AgentChips agents={agents} memberIds={memberIds} />
    </MemoryRouter>,
  )
}

test('one chip per member, named and labelled with its state, in member order', () => {
  renderChips([agent('a', 'Lead', 'idle'), agent('b', 'Builder', 'waiting')], ['b', 'a'])
  const group = screen.getByRole('group', { name: 'Agents in this chat' })
  const chips = within(group).getAllByRole('link')
  expect(chips.map((chip) => chip.querySelector('.bold-room-chip-state')?.textContent)).toEqual([
    'needs you',
    'free',
  ])
  expect(chips[0]!.textContent).toContain('Builder')
  expect(chips[1]!.textContent).toContain('Lead')
})

test('links go to the agent page, with the id encoded', () => {
  renderChips([agent('a/b c', 'Odd id', 'idle')], ['a/b c'])
  expect(screen.getByRole('link', { name: /Odd id/ }).getAttribute('href')).toBe(
    '/b/agents/a%2Fb%20c',
  )
})

test('members that are not known agents are skipped', () => {
  renderChips([agent('a', 'Lead', 'idle')], ['gone', 'a', 'also-gone'])
  expect(screen.getAllByRole('link')).toHaveLength(1)
})

test('a working agent gets its name colour as the chip border, others get none', () => {
  renderChips(
    [agent('a', 'Lead', 'working', '#19C39A'), agent('b', 'Idle', 'idle', '#19C39A')],
    ['a', 'b'],
  )
  const [working, idle] = screen.getAllByRole('link')
  expect(working!.style.borderColor).toBe('var(--agent-jade-name)')
  expect(idle!.style.borderColor).toBe('')
})

test('no members render an empty group', () => {
  renderChips([], ['x'])
  expect(screen.getByRole('group', { name: 'Agents in this chat' }).children).toHaveLength(0)
})
