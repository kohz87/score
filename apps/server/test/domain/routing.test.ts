import { expect, test } from 'vitest'
import { handoffTargets, messageTurnId, routeMessage } from '../../src/domain/routing.ts'

const agents = ['lead', 'builder', 'reviewer', 'designer']
test.each([
  ['hello', [], 'lead', ['lead']],
  ['@builder please ask @reviewer', [], 'lead', ['builder', 'reviewer']],
  [
    '@builder @reviewer @builder',
    ['designer', 'builder'],
    'lead',
    ['designer', 'builder', 'reviewer'],
  ],
  ['@unknown hello', [], 'builder', ['builder']],
  ['`@builder` hello', [], 'lead', ['lead']],
] as const)('routes %s preserving recipient order', (text, to, leadAgentId, expected) => {
  expect(routeMessage(text, [...to], { leadAgentId }, agents).routedTo).toEqual(expected)
})
test('a room without a recipient rejects before admission', () => {
  expect(() => routeMessage('hello', [], { leadAgentId: null }, agents)).toThrow(
    'no agent to receive',
  )
})
test.each([
  { from: 'lead', mentions: ['builder'], targets: ['builder'] },
  { from: 'builder', mentions: ['builder'], targets: [] },
  { from: 'builder', mentions: ['reviewer', 'reviewer'], targets: ['reviewer'] },
  { from: 'builder', mentions: ['lead', 'reviewer'], targets: ['lead', 'reviewer'] },
])('hand-off targets %#', ({ from, mentions, targets }) => {
  expect(handoffTargets(from, mentions)).toEqual(targets)
})
test('turn identities are deterministic per message and agent', () => {
  expect(messageTurnId('message', 'builder')).toBe(messageTurnId('message', 'builder'))
  expect(messageTurnId('message', 'lead')).not.toBe(messageTurnId('message', 'builder'))
})
