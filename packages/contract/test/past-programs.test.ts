import { expect, test } from 'vitest'
import * as contract from '../src/index.ts'

// RT.CC-10: what is stored of a past program is read; nothing that a person or an agent asks for may name one.

const GONE = 'Antigravity is no longer part of Score. Make an agent with a Gemini key instead.'
const PAST = 'antigravity'

test('what is stored is read, and no engine of today is called that', () => {
  expect(contract.RuntimeSchema.parse(PAST)).toBe(PAST)
  expect(contract.CodingRuntimeSchema.parse(PAST)).toBe(PAST)
  expect(contract.EngineSchema.safeParse(PAST).success).toBe(false)
  for (const engine of contract.EngineSchema.options)
    expect(contract.isPastProgram(engine)).toBe(false)
})

test('a request is refused with what to do instead', () => {
  const asked = contract.CodingAgentCreateSchema.safeParse({
    ...{ id: 'gem', name: 'Gem', runtime: PAST, acknowledgeReads: true },
    style: { color: '#19C39A', shape: 'hexagon' },
  })
  expect(asked.error?.issues.map(({ message }) => message)).toContain(GONE)
  expect(contract.EngineSchema.safeParse(PAST).error?.issues[0]?.message).toBe(GONE)
})

test('the news names each agent, one or several', () => {
  expect(contract.pastAgentsRemoved(PAST, ['Gem'])).toBe(
    'Antigravity is no longer part of Score. Gem was removed; its chats are kept.',
  )
  expect(contract.pastAgentsRemoved(PAST, ['Gem', 'Dex', 'Kit'])).toBe(
    'Antigravity is no longer part of Score. Gem, Dex and Kit were removed; their chats are kept.',
  )
})
