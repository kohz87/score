import { fireEvent, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { RemembersCard } from './RemembersCard.tsx'
import {
  agent,
  at,
  initialMemory,
  setUpAgentMoreTests,
  type Call,
  type Memory,
  type Override,
} from './agent-more-helpers.tsx'

// Fixed bug (e4910957, 3.1.0 review): where lowercasing changes a note's length ("İ" becomes two characters) the match
// offsets drift, so no mark is drawn rather than a wrong one; the text stays whole.
let calls: Call[] = []
let override: Override | null = null
let memory: Memory[] = initialMemory()
const { mount } = setUpAgentMoreTests({
  calls: () => calls,
  override: () => override,
  memory: () => memory,
  setMemory: (next) => {
    memory = next
  },
  reset: () => {
    calls = []
    override = null
    memory = initialMemory()
  },
})

test('a note whose lowercase form is longer is shown whole with no mismatched mark', async () => {
  memory = [
    { id: 'm1', text: 'İstanbul office hours', source: 'you', at },
    { id: 'm2', text: 'Stanbul is also a plain note', source: 'you', at },
  ]
  mount(<RemembersCard agent={agent} />)
  expect(await screen.findByText('İstanbul office hours')).toBeDefined()
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search memory' }), {
    target: { value: 'stanbul' },
  })
  expect(screen.getByText('İstanbul office hours')).toBeDefined()
  const marks = [...document.querySelectorAll('mark')].map((mark) => mark.textContent)
  expect(marks).toEqual(['Stanbul'])
})
