import { expect, test } from 'vitest'
import type { SandboxRequest } from '../../src/runtimes/score/tools/sandbox.ts'
import { personBox } from '../../src/start-server-score-tools.ts'

// What Code gets of the sandboxes (RT.U4-9): only a person's command, only in Docker, only without network.

const request = (change: object): SandboxRequest => ({
  ...{ requestId: 'r', timeoutMs: 1, signal: new AbortController().signal },
  ...{ for: { codeCommandId: 'c' }, program: { kind: 'shell', command: 'ls' } },
  place: { sandbox: 'docker', network: false, folder: '/x' },
  ...change,
})

test('a run of an agent, this computer, a desk and the network are refused before the sandbox hears of them', async () => {
  const ran: unknown[] = []
  const end = { kind: 'exited', code: 0, out: Buffer.of(), err: Buffer.of(), cut: false } as const
  const docker = { ready: false, reason: 'Docker isn’t running.' }
  const box = personBox({
    sandbox: { run: async (asked) => (ran.push(asked), end) },
    stopCommand: async () => 'stopped',
    status: async () => ({ docker }) as never,
  })
  const place = { sandbox: 'docker', network: false, folder: '/x' }
  for (const change of [
    { for: { runId: 'run' } },
    { place: { ...place, network: true } },
    ...['local', 'desk', 'shared-desk'].map((sandbox) => ({ place: { ...place, sandbox } })),
  ])
    expect(await box.sandbox.run(request(change))).toEqual({ kind: 'unavailable' })
  expect(ran).toEqual([])
  expect(await box.sandbox.run(request({}))).toBe(end)
  expect(await box.docker()).toEqual(docker)
})
