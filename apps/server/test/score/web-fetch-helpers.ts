import { allow } from '../../src/runtimes/score/tools/allowed.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'
import { createWebFetch } from '../../src/runtimes/score/tools/web-fetch.ts'
import type { FakeNet } from '../net/pinned-helpers.ts'

export const permit = (call: CheckedCall) =>
  allow({
    call,
    place: { sandbox: 'docker', network: false, folder: '/work/example' },
    digest: 'a'.repeat(64),
    requestId: 'run-1:1:1',
    runId: 'run-1',
    agentId: 'builder',
  })

export function fetchPage(
  fake: FakeNet,
  url: string,
  signal = new AbortController().signal,
  toolText = (bytes: Buffer) => bytes.toString(),
) {
  return createWebFetch({ toolText, net: fake.net }).run(permit({ tool: 'web_fetch', url }), signal)
}
