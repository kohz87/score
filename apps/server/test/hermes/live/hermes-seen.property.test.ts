import { needsHermesCheck, SystemStatusSchema } from '@score/contract'
import fc from 'fast-check'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { computeFingerprint, type TestedFingerprint } from '../../../src/hermes/live/fingerprint.ts'
import { LivePort } from '../../../src/hermes/live/live-port.ts'
import { HERMES_SIGNS } from '../../../src/hermes/live/seen.ts'
import { setup } from './gateway/helpers.ts'

// RT.U1-15: a home that never saw a Hermes says nothing of one; a Hermes that was there is guarded, also when it is gone.

const cli = 'Hermes Agent fixture v0.21.5'
const shas = { same: 'a'.repeat(40), changed: 'b'.repeat(40) }
/** One start of Score. `gone`: nothing answers and the folder is empty. `sign`: one thing of a Hermes that is off. */
type Start =
  { is: 'gone' | 'same' | 'changed' } | { is: 'sign'; sign: (typeof HERMES_SIGNS)[number] }
const oneStart: fc.Arbitrary<Start> = fc.oneof(
  { weight: 3, arbitrary: fc.constant<Start>({ is: 'gone' }) },
  { weight: 1, arbitrary: fc.constantFrom<Start>({ is: 'same' }, { is: 'changed' }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(...HERMES_SIGNS).map((sign): Start => ({ is: 'sign', sign })),
  },
)

let env: ReturnType<typeof setup> | undefined
async function clean() {
  await env?.ingest.close()
  env?.db.close()
  if (env) rmSync(env.home, { recursive: true, force: true })
  env = undefined
}
afterEach(clean)

test('property: the notice, the agents and the approvals follow what was seen of Hermes', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(oneStart, { minLength: 1, maxLength: 4 }), async (starts) => {
      await clean()
      const made = (env = setup())
      const hermesHome = join(made.home, 'upstream')
      const put = (sha: string) => {
        mkdirSync(hermesHome, { recursive: true })
        const state = { code_sha: sha, code_version: '0.21.5', served_profiles: ['default'] }
        writeFileSync(join(hermesHome, 'gateway_state.json'), JSON.stringify(state))
      }
      put(shas.same)
      const readCliVersion = vi.fn(async () => cli)
      const known = await computeFingerprint({ hermesHome, gateway: made.gateway, readCliVersion })
      const tested: TestedFingerprint[] = [
        { ...known, testedAt: '2026-12-01T00:00:00.000Z', notes: 'x' },
      ]
      let seen = false
      for (const start of starts) {
        rmSync(hermesHome, { recursive: true, force: true })
        if (start.is === 'same' || start.is === 'changed') put(shas[start.is])
        if (start.is === 'sign') mkdirSync(join(hermesHome, start.sign), { recursive: true })
        const answers = start.is === 'same' || start.is === 'changed'
        seen ||= start.is !== 'gone'
        readCliVersion.mockClear()
        const port = new LivePort({
          ...{ scoreHome: made.home, hermesHome, db: made.db, testedFingerprints: tested },
          fetch: answers ? made.fake.fetch : () => Promise.reject(new TypeError('fetch failed')),
          readCliVersion,
        })
        try {
          await port.start(made.ingest)
          const status = SystemStatusSchema.parse({ mode: 'live', ...port.status() })
          const { disabled } = status.compatibility
          expect(status.hermes.neverSeen).toBe(seen ? undefined : true)
          // Changed, away or emptied after it was seen: the notice stands, and its approvals wait.
          expect(needsHermesCheck(status)).toBe(seen && start.is !== 'same')
          expect(disabled.includes('gateway-approvals')).toBe(start.is !== 'same')
          // Those of Score's own agents never do.
          expect(disabled).not.toContain('score-agents')
          if (!seen) {
            expect([status.degraded, await port.listAgents()]).toEqual([[], []])
            expect(readCliVersion).not.toHaveBeenCalled()
            expect(existsSync(hermesHome)).toBe(false)
          } else expect((await port.listAgents()).map(({ id }) => id)).toContain('default')
        } finally {
          await port.stop()
        }
      }
    }),
    { numRuns: 40, examples: [[[{ is: 'gone' }]], [[{ is: 'same' }, { is: 'gone' }]], [[{ is: 'changed' }]]] }, // prettier-ignore
  )
})
