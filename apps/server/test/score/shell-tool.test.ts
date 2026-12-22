import fc from 'fast-check'
import { expect, test } from 'vitest'
import { registerKnownSecret } from '../../src/redact.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { allow } from '../../src/runtimes/score/tools/allowed.ts'
import { RESULT_MAX_BYTES } from '../../src/runtimes/score/tools/limits.ts'
import type { SandboxEnd, SandboxRequest } from '../../src/runtimes/score/tools/sandbox.ts'
import { createShellTool, NO_SANDBOX } from '../../src/runtimes/score/tools/shell-tool.ts'
import { DOCKER } from './gate-helpers.ts'

const permission = (command = 'make') =>
  allow({
    call: { tool: 'shell', command, timeoutMs: 120_000 },
    ...{ place: DOCKER, digest: 'd', requestId: 'r:1:1', runId: 'r', agentId: 'builder' },
  })
const run = async (end: SandboxEnd, signal = new AbortController().signal) => {
  const asked: SandboxRequest[] = []
  const sandbox = { run: (request: SandboxRequest) => (asked.push(request), Promise.resolve(end)) }
  const result = await createShellTool({ sandbox, redactKeys }).run(permission(), signal)
  return { ...result, asked }
}
const [out, err] = [Buffer.from('built\n'), Buffer.from('a warning\n')]
const NOTHING = Buffer.alloc(0)

test('what the sandbox said, in words for the model', async () => {
  const aborted = AbortSignal.abort()
  const cut = { out, err: NOTHING, cut: true } as const
  expect(await run({ kind: 'exited', code: 0, out, err, cut: false })).toMatchObject({
    state: 'ok',
    text: 'built\n\na warning\n',
    asked: [{ requestId: 'r:1:1', place: DOCKER, program: { kind: 'shell', command: 'make' } }],
  })
  const silent = { out: NOTHING, err: NOTHING, cut: false }
  expect(await run({ kind: 'exited', code: 0, ...silent })).toMatchObject({ text: '(no output)' })
  expect(await run({ kind: 'exited', code: 2, out, err: NOTHING, cut: false })).toMatchObject({
    state: 'error',
    text: 'Exit code 2.\nbuilt\n',
  })
  const late = await run({ kind: 'timeout', ...cut })
  expect([late.state, late.text]).toEqual([
    'error',
    expect.stringMatching(/^Stopped after 120 s\./),
  ])
  expect(await run({ kind: 'stopped', ...cut }, aborted)).toMatchObject({ state: 'error' })
  // Nobody stopped it: it may have done everything, or nothing.
  expect(await run({ kind: 'stopped', ...cut })).toMatchObject({ state: 'unknown' })
  expect(await run({ kind: 'unavailable' })).toMatchObject({ state: 'error', text: NO_SANDBOX })
})

test('one permission runs one command, and only a command', async () => {
  const sandbox = { run: () => Promise.resolve({ kind: 'unavailable' } as const) }
  const tool = createShellTool({ sandbox, redactKeys })
  const allowed = permission()
  await tool.run(allowed, new AbortController().signal)
  await expect(tool.run(allowed, new AbortController().signal)).rejects.toThrow('permission')
  const page = allow({ ...permission(), call: { tool: 'web_fetch', url: 'https://a.example/' } })
  await expect(tool.run(page, new AbortController().signal)).rejects.toThrow('shell only')
})

test('no key and no half of one comes through either stream, however it was cut', async () => {
  const key = 'made-up-secret-0123456789-abcdefghij'
  registerKnownSecret(key)
  await fc.assert(
    fc.asyncProperty(
      fc.nat({ max: 90_000 }),
      fc.nat({ max: 90_000 }),
      fc.integer({ min: 0, max: key.length }),
      fc.boolean(),
      async (before, other, kept, inErr) => {
        // The sandbox keeps the first part of a stream, so its end can stand anywhere in the key.
        const text = `${'x'.repeat(before)}${key.slice(0, kept)}`
        const streams = [Buffer.from(text), Buffer.from('y'.repeat(other))]
        const [a, b] = inErr ? streams.reverse() : streams
        const { text: told } = await run({ kind: 'timeout', out: a!, err: b!, cut: true })
        expect(told).not.toContain(key.slice(0, 8))
        expect(Buffer.byteLength(told)).toBeLessThan(RESULT_MAX_BYTES + 200)
        const whole = Buffer.from(`${'x'.repeat(before)}${key} end`)
        const { text: all } = await run({
          ...{ kind: 'exited', code: 0, out: whole, err: NOTHING, cut: false },
        })
        expect(all).not.toContain(key.slice(0, 8))
      },
    ),
    { numRuns: 60 },
  )
})
