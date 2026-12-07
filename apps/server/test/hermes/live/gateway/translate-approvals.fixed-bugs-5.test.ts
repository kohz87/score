import fc from 'fast-check'
import { expect, test } from 'vitest'
import { translateRunEvent } from '../../../../src/hermes/live/translate.ts'
import { admitted, env, installTranslateHooks } from './translate-helpers.ts'

installTranslateHooks()

// Property version of 2.1.1 (6aa5259a): an approval's id is request_id (older Hermes) or prompt_id (0.22.5), and its
// expiry is expires_at or else the event time plus timeout_s.
const ident = fc.stringMatching(/^[a-z0-9-]{3,20}$/u)

test('any request_id/prompt_id/timeout_s combination stores the right id and expiry', async () => {
  const context = await admitted()
  const metrics = { unknownEvents: 0 }
  let seq = 0
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        requestId: fc.option(ident, { nil: undefined }),
        promptId: fc.option(ident, { nil: undefined }),
        timeoutS: fc.option(fc.integer({ min: 1, max: 86400 }), { nil: undefined }),
        expiresAtMs: fc.option(fc.integer({ min: 1_800_000_000_000, max: 1_900_000_000_000 }), {
          nil: undefined,
        }),
        at: fc.integer({ min: 1_700_000_000, max: 1_800_000_000 }),
      }),
      async (draft) => {
        const n = seq++
        // A unique id per case: the approvals table is keyed by it.
        const requestId = draft.requestId && `r${n}-${draft.requestId}`
        const promptId = draft.promptId && `p${n}-${draft.promptId}`
        const body = {
          run_id: context.runId,
          timestamp: draft.at,
          seq: n,
          event: 'approval.request',
          command: 'ls',
          description: 'list',
          choices: ['once', 'deny'],
          ...(requestId ? { request_id: requestId } : {}),
          ...(promptId ? { prompt_id: promptId } : {}),
          ...(draft.timeoutS ? { timeout_s: draft.timeoutS } : {}),
          ...(draft.expiresAtMs ? { expires_at: new Date(draft.expiresAtMs).toISOString() } : {}),
        }
        const wanted = requestId ?? promptId
        if (!wanted) {
          expect(() => translateRunEvent(context, body, metrics)).toThrow()
          return
        }
        await env.ingest.submit(translateRunEvent(context, body, metrics))
        const row = env.db.sqlite
          .prepare('SELECT expires_at FROM approvals WHERE run_id = ? AND request_id = ?')
          .get(context.runId, wanted) as { expires_at: string | null } | undefined
        expect(row, wanted).toBeDefined()
        const expiry = draft.expiresAtMs
          ? new Date(draft.expiresAtMs).toISOString()
          : draft.timeoutS
            ? new Date((draft.at + draft.timeoutS) * 1000).toISOString()
            : null
        // With neither, Score applies its own default window: only the stated expiries are pinned here.
        if (expiry) expect(row!.expires_at).toBe(expiry)
      },
    ),
    { numRuns: 60 },
  )
  expect(metrics.unknownEvents).toBe(0)
})

test('approval.settled is a known event whatever its prompt id', () => {
  const context = { profile: 'builder', runId: 'run-x', credentialGeneration: 1 }
  fc.assert(
    fc.property(ident, fc.integer({ min: 0, max: 50 }), (prompt, generation) => {
      const metrics = { unknownEvents: 0 }
      translateRunEvent(
        context,
        {
          run_id: 'run-x',
          timestamp: 1791290587,
          seq: 1,
          event: 'approval.settled',
          prompt_id: prompt,
          execution_generation: generation,
        },
        metrics,
      )
      expect(metrics.unknownEvents).toBe(0)
    }),
    { numRuns: 40 },
  )
})
