import type { CodingBox } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { codingRecord } from '../quota/quota-test-data.ts'
import { refusal, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { CommandsCard } from './CommandsCard.tsx'

// Decision 266: where a coding agent's commands run is one choice on its page, with no password, and not on a phone.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const BOX = 'In a closed box, without asking'
const HERE = 'On this computer, asks each time'

function open(first: CodingBox, answer?: () => Response) {
  let now = first
  const server = serve({
    'PATCH coding-agents/builder': (body) => {
      if (answer) return answer()
      now = { ...now, on: (body as { box: boolean }).box }
      return Response.json(codingRecord({ box: now }))
    },
  })
  function Page() {
    const [box, setBox] = useState(now)
    return <CommandsCard coding={codingRecord({ box })} box={box} onChanged={() => setBox(now)} />
  }
  renderInRoom(<Page />)
  return server
}
const radio = (name: string) =>
  screen.getByRole<HTMLInputElement>('radio', { name: new RegExp(`^${name}`) })

test('one press changes it, both ways, and asks for no password', async () => {
  const { by } = open({ on: true, problem: null })
  expect(radio(BOX).checked).toBe(true)
  expect(screen.getByText(/can’t reach your other files/)).toBeDefined()
  fireEvent.click(radio(HERE))
  await waitFor(() => expect(radio(HERE).checked && !radio(HERE).disabled).toBe(true))
  fireEvent.click(radio(BOX))
  await waitFor(() => expect(radio(BOX).checked && !radio(BOX).disabled).toBe(true))
  expect(by('PATCH').map(({ body }) => body)).toEqual([{ box: false }, { box: true }])
})

test('a box that can’t start keeps the choice and says why', () => {
  const problem = 'The box can’t start: made up. Commands ask as before.'
  open({ on: true, problem })
  expect(radio(BOX).checked).toBe(true)
  expect(screen.getByText(problem).dataset['warn']).toBe('true')
  expect(screen.queryByText(/can’t reach your other files/)).toBeNull()
})

test('a refusal is said, and the choice is what it was', async () => {
  open({ on: true, problem: null }, () =>
    refusal('forbidden', 403, undefined, 'Change this on a computer.'),
  )
  fireEvent.click(radio(HERE))
  expect((await screen.findByRole('alert')).textContent).toContain('Change this on a computer.')
  expect(radio(BOX).checked).toBe(true)
})

test('on a phone it says what is chosen and changes nothing', () => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: media.includes('860'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  open({ on: false, problem: null })
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.getByText(HERE)).toBeDefined()
  expect(screen.getByText('You can change this on a computer.')).toBeDefined()
})
