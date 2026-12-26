import { expect, test } from 'vitest'
import {
  addAgent,
  makeRoom,
  request,
  setupCodingRuntime,
} from '../runtimes/coding-runtime-helpers.ts'
import { hermesTeam } from './hermes-beside.ts'

// RT.R1b review: the guard changed what some reads answer for a Codex agent. Each per-agent GET the web calls answers what
// it did before the guard (compared by running both versions; the refusals now name the engine, as the contract says).

setupCodingRuntime(undefined, hermesTeam)

const PATHS: Record<string, [status: number, code?: string]> = {
  '': [200],
  '/context': [200],
  '/sessions/score-ROOM-coder/context': [200],
  '/direct': [200],
  '/chat-models': [200],
  '/efforts': [200],
  '/watch': [200],
  '/bot-screen': [200],
  '/bot-screen/frame': [409, 'conflict'],
  '/history': [200],
  '/subagents': [200],
  '/mcp': [200],
  '/workspace': [200],
  '/workspace/tree?path=': [200],
  '/runs-on': [404, 'not_found'],
  '/files/SOUL.md': [409, 'unsupported'],
  '/files/AGENTS.md': [409, 'unsupported'],
  // Score's own list since RT.R5-6; the server of this test had no part for it before.
  '/routines': [200],
  '/model-settings': [409, 'unsupported'],
  '/skills': [409, 'unsupported'],
  '/channels': [409, 'unsupported'],
  '/todos': [409, 'unsupported'],
  '/memory': [409, 'unsupported'],
}

test('every per-agent read answers for a Codex agent what it answered before the guard', async () => {
  await addAgent({
    runtime: 'codex',
    permission: 'read-only',
    acknowledgeReads: true,
  })
  const roomId = await makeRoom()
  const answers: typeof PATHS = {}
  for (const path of Object.keys(PATHS)) {
    const response = await request('GET', `/api/agents/coder${path.replace('ROOM', roomId)}`)
    const code = response.statusCode < 400 ? undefined : response.json().error.code
    answers[path] = code ? [response.statusCode, code] : [response.statusCode]
  }
  expect(answers).toEqual(PATHS)
  for (const [url, status] of [
    ['/api/tasks?agent=coder', 200],
    ['/api/models?agentId=coder', 200],
    ['/api/coding-agents/coder/quota', 200],
    ['/api/settings/plugins?agent=coder', 409],
    ['/api/outside-sessions/preview?agentId=coder&sessionId=s', 409],
  ] as const)
    expect((await request('GET', url)).statusCode, url).toBe(status)
})

test.each(['codex', 'claude-code'])(
  'Screens learns that a %s agent has no desktop, so its card shows its last picture',
  async (runtime) => {
    await addAgent({ runtime, permission: 'read-only', acknowledgeReads: true })
    const status = await request('GET', '/api/agents/coder/bot-screen')
    expect(status.json()).toEqual({
      state: 'unavailable',
      reason: 'This agent has no desktop to show.',
    })
    expect((await request('GET', '/api/agents/coder/bot-screen/frame')).json().error).toMatchObject(
      { code: 'conflict', details: { state: 'unavailable' } },
    )
  },
)
