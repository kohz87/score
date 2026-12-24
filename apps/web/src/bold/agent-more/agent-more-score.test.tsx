import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { SkillsCard } from './SkillsCard.tsx'
import { agent, setUpAgentMoreTests, type Call, type Override } from './agent-more-helpers.tsx'

// RT.R4-10: the skills of an agent on Score's own engine, beside the same card of an agent in Hermes.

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
