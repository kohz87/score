import type { AgentDetail, AgentSubagents, AgentSubagentsRequest } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, jsonResponse, renderInRoom } from '../room/room-test-utils.tsx'
import { OwnSubagentsCard } from './OwnSubagentsCard.tsx'
import { atOnceIn } from './subagent-model.ts'

// "Own sub-agents" under Tools: may it split up its work, and how many at once (decision 270).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const agent = { id: 'coder', name: 'coder', runtime: 'claude-code' } as unknown as AgentDetail

function open(over: Partial<AgentSubagents> = {}, phone = false) {
  let now: AgentSubagents = {
    ...{ agentId: 'coder', control: 'limits', enabled: true, maxConcurrent: 4 },
    ...{ model: null, maxIterations: null, timeoutSeconds: null, ...over },
  }
  const puts: AgentSubagentsRequest[] = []
  vi.stubGlobal('fetch', async (_input: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as Pick<AgentSubagents, 'enabled'>
      puts.push(body)
      now = { ...now, ...body }
    }
    return jsonResponse(now)
  })
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...{ matches: phone && query.includes('860px'), media: query },
    ...{ addEventListener: () => undefined, removeEventListener: () => undefined },
  }))
  renderInRoom(<OwnSubagentsCard agent={agent} />)
  return puts
}
const field = async () => {
  const found = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'At once' })
  await waitFor(() => expect(found.value).not.toBe(''))
  return found
}
const type = (at: HTMLElement, value: string) => fireEvent.change(at, { target: { value } })

test('a number is saved once it is left or after Enter, not at every sign', async () => {
  const puts = open()
  const at = await field()
  expect([at.value, at.min, at.max]).toEqual(['4', '1', '16'])
  type(at, '1')
  type(at, '12')
  expect(puts).toEqual([])
  fireEvent.keyDown(at, { key: 'Enter' })
  fireEvent.blur(at)
  await waitFor(() => expect(puts).toEqual([{ maxConcurrent: 12 }]))
  await waitFor(() => expect(at.value).toBe('12'))
  type(at, '3')
  fireEvent.blur(at)
  await waitFor(() => expect(puts.at(-1)).toEqual({ maxConcurrent: 3 }))
})

test.each(['', '0', '17', '2.5', '-1'])(
  '%j is no number to save: the one before is back',
  async (wrong) => {
    const puts = open()
    const at = await field()
    type(at, wrong)
    expect(at.getAttribute('aria-invalid')).toBe('true')
    fireEvent.blur(at)
    expect(at.value).toBe('4')
    expect(puts).toEqual([])
  },
)

test('switched off, the row stays where it is with its number, and can’t be changed', async () => {
  const puts = open({ maxConcurrent: 7 })
  const at = await field()
  const row = at.closest('.bold-lw-row')!
  const before = [...row.parentElement!.children]
  fireEvent.click(screen.getByRole('switch', { name: 'May split up its work' }))
  await waitFor(() => expect(at.disabled).toBe(true))
  expect(puts).toEqual([{ enabled: false }])
  expect(at.value).toBe('7')
  expect([...row.parentElement!.children]).toEqual(before)
})

test('a phone shows the number only', async () => {
  open({ maxConcurrent: 6 }, true)
  const row = (await screen.findByText('At once')).closest<HTMLElement>('.bold-lw-row')!
  await waitFor(() => expect(within(row).getByText('6')).toBeTruthy())
  expect(screen.queryByRole('spinbutton')).toBeNull()
})

test('property: what is typed counts only as a whole number from 1 to 16', () => {
  fc.assert(
    fc.property(fc.oneof(fc.integer({ min: -40, max: 40 }), fc.double(), fc.string()), (typed) => {
      const value = atOnceIn(String(typed))
      if (value !== null) expect([value >= 1, value <= 16, value % 1]).toEqual([true, true, 0])
      if (typeof typed === 'number' && Number.isInteger(typed) && typed >= 1 && typed <= 16)
        expect(value).toBe(typed)
    }),
  )
})
