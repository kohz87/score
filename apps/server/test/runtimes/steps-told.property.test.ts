import fc from 'fast-check'
import { afterAll, expect, test } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { deliver } from '../../src/runtimes/coding/run-files.ts'
import {
  NO_SCREEN_HERE,
  OWN_STEPS,
  SCREEN_SWITCHED_OFF,
} from '../../src/runtimes/coding/instructions.ts'
import { cliSessionFor, cliSessionTold, NOTHING_TOLD, rememberCliInstructions, rememberCliSession } from '../../src/runtimes/coding/store.ts' // prettier-ignore

// NEW LW-u13 (decision 260): for any row of turns, an agent that may work has Score's words on its steps in every turn, and an open
// session of Codex hears them once.
// DT-25: in each turn without a screen an agent whose screen is switched on knows when it has one, and an open session of Codex hears it
// once; one that never had it switched on hears nothing of it.

const home = mkdtempSync(join(tmpdir(), 'score-steps-told-'))
afterAll(() => rmSync(home, { recursive: true, force: true }))

const turnArb = fc.record({
  /** Another session than before, with a new id. */
  anew: fc.boolean(),
  looks: fc.boolean(),
  words: fc.constantFrom(OWN_STEPS.tools, OWN_STEPS.items),
  /** Null: this turn has its screen. */
  screen: fc.constantFrom(null, '', ...Object.values(NO_SCREEN_HERE)),
  frame: fc.constantFrom('', 'FRAME'),
  /** The program never took it. */
  fails: fc.boolean(),
})

test.each([true, false])('by a file for each launch: %s', (byFile) => {
  fc.assert(
    fc.property(fc.array(turnArb, { maxLength: 12 }), fc.boolean(), (turns, isOld) => {
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`CREATE TABLE coding_sessions (job_id TEXT, agent_id TEXT, session_id TEXT, updated_at TEXT,
        instructions_hash TEXT, steps_hash TEXT, PRIMARY KEY (job_id, agent_id))`)
      if (isOld) rememberCliSession(sqlite, 'job', 'a', 'old', 'now')
      /** What the program itself holds: the words it was last told, in the conversation or in its recorded prompt. */
      let has: string | null = null
      let knows = ''
      for (const [n, { anew, looks, words, screen, frame, fails }] of turns.entries()) {
        const session = anew ? null : cliSessionFor(sqlite, 'job', 'a')
        const steps = looks ? '' : words
        const out = deliver({
          ...{ home, agentId: 'a', launch: String(n), byFile, frame, memory: '', steps, screen },
          ...(session ? cliSessionTold(sqlite, 'job', 'a') : NOTHING_TOLD),
          ...{ resumed: session !== null, message: 'go', temporary: [] },
        })
        const file = out.file !== null && (session === null || out.refresh) ? readFileSync(out.file, 'utf8') : '' // prettier-ignore
        const said = byFile ? file : out.prompt
        const given = said.includes('When the work takes several steps')
        const heard = Object.values(NO_SCREEN_HERE).filter((one) => said.includes(one))
        const nowOff = said.includes(SCREEN_SWITCHED_OFF)
        const before = session === null ? '' : knows
        // Claude Code reads the file of this launch, or goes on with the prompt it recorded.
        const now = nowOff ? '' : (heard[0] ?? (byFile && (session === null || out.refresh) ? '' : before)) // prettier-ignore
        if (screen !== null) expect(now).toBe(screen)
        if (screen === null || (!byFile && screen === before)) expect([heard, nowOff]).toEqual([[], false]) // prettier-ignore
        if (!fails && (!byFile || session === null)) knows = now
        if (looks) expect(given).toBe(false)
        else {
          expect(given || (session !== null && has === words)).toBe(true)
          // Never again what an open session of Codex has.
          if (!byFile && session !== null) expect(given).toBe(has !== words)
        }
        expect(out.prompt.endsWith('go')).toBe(true)
        if (fails) continue
        if (session === null) has = null
        if (given && (!byFile || session === null)) has = words
        rememberCliSession(sqlite, 'job', 'a', session ?? `s${n}`, 'now')
        rememberCliInstructions(sqlite, 'job', 'a', out.told)
      }
      sqlite.close()
    }),
  )
})
