import { expect, test } from 'vitest'
import type { AgentBoxes } from '../../src/runtimes/coding/agent-box/agent-box.ts'
import { noBox } from '../../src/runtimes/coding/agent-box/availability.ts'
import { driverFor } from '../../src/runtimes/coding/drivers.ts'

const boxes = { unready: () => null } as unknown as AgentBoxes
test.each([
  ['2.1.358', true],
  ['2.1.400', true],
  ['2.2.0', true],
  ['10.0.0', true],
  ['2.1.357', false],
  ['2.1.99', false],
  ['1.9.999', false],
  [null, false],
])('Claude Code %s can have a box: %s', (version, can) => {
  expect(noBox(boxes, driverFor('claude-code'), version, '/x') === null).toBe(can)
})
test('Codex has none, and neither has a Score without boxes', () => {
  expect(noBox(boxes, driverFor('codex'), '9.9.9', '/x')).not.toBeNull()
  expect(noBox(undefined, driverFor('claude-code'), '2.1.358', '/x')).not.toBeNull()
})
