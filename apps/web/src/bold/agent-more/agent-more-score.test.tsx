import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { RemembersCard } from './RemembersCard.tsx'
import { SkillsCard } from './SkillsCard.tsx'
import { agent, setUpAgentMoreTests, type Call, type Override } from './agent-more-helpers.tsx'

// RT.R4-10: the memory and skills of an agent on Score's own engine, beside the same cards of an agent in Hermes.

const own = { ...agent, runtime: 'score' as const, engine: 'score' as const }
let calls: Call[] = []
let override: Override | null = null
const { mount, sent } = setUpAgentMoreTests({
  calls: () => calls,
  override: () => override,
  memory: () => [],
  setMemory: () => {},
  reset: () => {
    calls = []
    override = null
  },
})

test('a Score agent has the team’s skills to turn on and off, and no hub', async () => {
  mount(<SkillsCard agent={own} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on sketching' }))
  await waitFor(() => expect(sent('PATCH', '/skills/sketching')?.body).toEqual({ enabled: true }))
  expect(screen.queryByRole('search')).toBeNull()
  expect(document.body.textContent).not.toMatch(/hub|Install/)
  expect(
    screen.getByRole('link', { name: 'Add or change them in Settings' }).getAttribute('href'),
  ).toBe('/b/settings/tools')
})

test('an agent in Hermes keeps its hub', async () => {
  mount(<SkillsCard agent={agent} />)
  expect(await screen.findByRole('search', { name: 'Search the skills hub' })).toBeTruthy()
  expect(screen.queryByRole('link')).toBeNull()
})

test('a Score agent’s notes say who writes them; a refused one says why', async () => {
  const why = 'This looks like a key or password. Take it out first.'
  override = (path, method) =>
    method === 'POST' && path.endsWith('/memory')
      ? Response.json({ error: { code: 'bad_request', message: why } }, { status: 400 })
      : null
  mount(<RemembersCard agent={own} />)
  expect(await screen.findByText('Nothing remembered yet.')).toBeTruthy()
  expect(screen.getByText(/reads these in every chat\. It can add notes itself/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText('New memory'), { target: { value: 'the key is …' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(await screen.findByText(why)).toBeTruthy()
  // What was typed stays, so it can be put right.
  expect(screen.getByLabelText<HTMLInputElement>('New memory').value).toBe('the key is …')
})

test('the line about notes is not said of an agent in Hermes', async () => {
  mount(<RemembersCard agent={agent} />)
  await screen.findByText('Nothing remembered yet.')
  expect(screen.queryByText(/It can add notes itself/)).toBeNull()
})
