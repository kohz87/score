import { expect, test } from 'vitest'
import {
  addAgent,
  calls,
  finished,
  makeRoom,
  request,
  say,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// S6-8: a program is never given a level of effort that its model doesn't take.

setupCodingRuntime()

test.each([
  ['claude-code', 'claude-haiku-4-5', 'opus', /--effort high/],
  ['codex', 'gpt-4o', 'gpt-5-codex', /model_reasoning_effort="high"/],
])('%s: a level kept from another model is not sent', async (runtime, without, taking, flag) => {
  await addAgent({ runtime, model: taking })
  await makeRoom()
  const patch = (body: object) => request('PATCH', '/api/coding-agents/coder', body)
  expect((await patch({ effort: 'high' })).statusCode).toBe(200)
  await say('@coder one')
  await finished(1)
  expect((await patch({ model: without })).statusCode).toBe(200)
  await say('@coder two')
  await finished(2)
  const turns = calls().filter(({ args }) => args.some((arg) => arg === taking || arg === without))
  expect(turns).toHaveLength(2)
  expect(turns[0]!.args.join(' ')).toMatch(flag)
  expect(turns[1]!.args.join(' ')).not.toMatch(/effort/)
})
