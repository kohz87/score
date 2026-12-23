import { WAITS_FOR_PLACE } from '@score/contract'
import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { RoomTyping } from './RoomTyping.tsx'
import { agents } from './room-test-utils.tsx'

test('a turn that waits for its place is said by its reply alone, not twice (RT.CC-1)', () => {
  const [first, second] = agents
  const { container } = render(
    <RoomTyping
      agents={agents}
      typing={{ [first!.id]: `${WAITS_FOR_PLACE}: one at a time`, [second!.id]: 'is typing' }}
    />,
  )
  expect(container.querySelectorAll('.bold-typing')).toHaveLength(1)
  expect(container.textContent).toContain('is typing')
})
