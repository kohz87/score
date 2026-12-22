import fc from 'fast-check'
import { randomBytes } from 'node:crypto'
import { expect, test } from 'vitest'
import type { Orchestrator } from '../../src/domain/orchestration/executor.ts'
import { redact } from '../../src/redact.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { allow } from '../../src/runtimes/score/tools/allowed.ts'
import { createLeadTools, LEAD_NAMES } from '../../src/runtimes/score/tools/lead.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import { realClock } from './engine-helpers.ts'
import { DOCKER } from './gate-helpers.ts'

type CommandResult = Awaited<ReturnType<Orchestrator['handleTool']>>

// R3-11a at the tools themselves: whatever the executor answers or throws, the model and the log never read the capability.

const permission = (
  runId: string,
  agentId: string,
  name: string,
  args: object,
  requestId: string,
) =>
  allow({
    ...{ call: { tool: 'own' as const, name, args: { ...args } }, place: DOCKER },
    ...{ digest: 'a'.repeat(64), requestId, runId, agentId },
  })

/** Like a real one, or a word that no pattern of the redactor knows. */
const capabilities = fc
  .constantFrom('orc_', 'plain')
  .map((kind) => kind + randomBytes(32).toString('hex'))

test('R3-11a: no answer and no error of a lead’s call has its capability in it, and each call goes with its own', async () => {
  await fc.assert(
    fc.asyncProperty(
      capabilities,
      fc.string(),
      fc.constantFrom('ok', 'refused', 'throws', 'unauthorized', 'retry'),
      fc.integer({ min: 0, max: 2 }),
      async (capability, around, how, pending) => {
        const calls: Record<string, unknown>[] = []
        const errors: unknown[] = []
        let left = how === 'retry' ? pending : 0
        const tools = createLeadTools({
          clock: { sleep: () => Promise.resolve() },
          toolText: (bytes) => toolText(bytes, redactKeys),
          onError: (error) => errors.push(error),
          orchestrator: () => ({
            handleTool(_agentId, _tool, args): Promise<CommandResult> {
              calls.push(args as Record<string, unknown>)
              const message = `${around}${capability}${around}`
              if (how === 'throws') return Promise.reject(new Error(message))
              if (how === 'unauthorized') return Promise.resolve({ kind: 'unauthorized', message })
              const status = left-- > 0 ? 'retry' : how === 'refused' ? 'refused' : 'ok'
              const receipt = { status, commandId: 'sr_1:1:1', message }
              return Promise.resolve({ kind: 'receipt', receipt } as CommandResult)
            },
          }),
        })
        tools.began({ runId: 'sr_1', agentId: 'lead', capability })
        const { signal } = new AbortController()
        const run = (runId: string, agentId: string) =>
          tools.runner.run(
            permission(runId, agentId, 'orch.note', { text: around + 'x' }, 'sr_1:1:1'),
            signal,
          )
        const answer = await run('sr_1', 'lead')
        expect(answer.text).not.toContain(capability)
        expect(errors.map(String).join()).not.toContain(capability)
        expect(answer.state).toBe(
          how === 'throws' ? 'unknown' : how === 'ok' || how === 'retry' ? 'ok' : 'error',
        )
        const sent = calls.length
        expect(sent).toBe(1 + (how === 'retry' ? pending : 0))
        // The request's id, however often it is asked again: the executor makes the note once.
        for (const call of calls)
          expect(call).toEqual({ text: around + 'x', capability, commandId: 'sr_1:1:1' })

        // Another run, another agent, and the same run once it is over: the executor isn't even asked.
        expect((await run('sr_2', 'lead')).state).toBe('error')
        expect((await run('sr_1', 'builder')).state).toBe('error')
        tools.ended('sr_1')
        expect((await run('sr_1', 'lead')).state).toBe('error')
        expect(calls).toHaveLength(sent)
        expect(tools.specs('sr_1')).toEqual([])
        expect(tools.right('lead', 'orch.note')).toBe('not_allowed')
        // Nothing is kept of a turn that is over.
        if (capability.startsWith('plain')) expect(redact(capability)).toBe(capability)
      },
    ),
    { numRuns: 60 },
  )
})

test('a model can’t name a capability or a command id, for any of the tools', async () => {
  const tools = createLeadTools({
    clock: realClock,
    toolText: (bytes) => bytes.toString(),
    onError: () => undefined,
    orchestrator: () => ({ handleTool: () => Promise.reject(new Error('It was asked')) }),
  })
  tools.began({ runId: 'sr_1', agentId: 'lead', capability: `orc_${'a'.repeat(43)}` })
  expect(tools.specs('sr_1').map(({ name }) => name)).toEqual(LEAD_NAMES)
  for (const name of LEAD_NAMES)
    for (const field of ['capability', 'commandId']) {
      const spec = tools.specs('sr_1').find((tool) => tool.name === name)!
      expect(JSON.stringify(spec)).not.toContain(field)
      const answer = await tools.runner.run(
        permission('sr_1', 'lead', name, { [field]: 'orc_x' }, 'sr_1:1:1'),
        new AbortController().signal,
      )
      expect(answer.state).toBe('error')
    }
  tools.ended('sr_1')
})
