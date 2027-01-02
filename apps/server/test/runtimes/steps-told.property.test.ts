import fc from 'fast-check'
import { afterAll, expect, test } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { deliver } from '../../src/runtimes/coding/run-files.ts'
import {
  blockHash,
  NO_SCREEN_HERE,
  OWN_NOTES,
  OWN_STEPS,
  SCREEN_SWITCHED_OFF,
  SHOW_PICTURES,
  SHOW_PICTURES_BEFORE,
} from '../../src/runtimes/coding/instructions.ts'
import { cliSessionFor, cliSessionTold, NOTHING_TOLD, rememberCliInstructions, rememberCliSession } from '../../src/runtimes/coding/store.ts' // prettier-ignore

// NEW LW-u13 (decision 260): for any row of turns, an agent that may work has Score's words on its steps in every turn, and an open
// session of Codex hears them once.
// DT-25: in each turn without a screen an agent whose screen is switched on knows when it has one, and an open session of Codex hears it
// once; one that never had it switched on hears nothing of it.
// NEW AM-i2: the same for the words on its notes and on pictures, in whatever turns these parts come and go, and for a session that
// has the words of the version before decisions 273 and 275.

const home = mkdtempSync(join(tmpdir(), 'score-steps-told-'))
afterAll(() => rmSync(home, { recursive: true, force: true }))

/** What a session was told by the version that ran before these words: null, it was told nothing. */
const oldArb = fc.option(
  fc.record({
    steps: fc.constantFrom('', ...Object.values(OWN_STEPS)),
    screen: fc.constantFrom('', ...Object.values(NO_SCREEN_HERE)),
  }),
)

const turnArb = fc.record({
  /** Another session than before, with a new id. */
  anew: fc.boolean(),
  looks: fc.boolean(),
  words: fc.constantFrom(OWN_STEPS.tools, OWN_STEPS.items),
  /** Null: this turn has its screen. */
  screen: fc.constantFrom(null, '', ...Object.values(NO_SCREEN_HERE)),
  notes: fc.constantFrom('', OWN_NOTES),
  frame: fc.constantFrom('', 'FRAME'),
  /** The program never took it. */
  fails: fc.boolean(),
})

test.each([true, false])('by a file for each launch: %s', (byFile) => {
  fc.assert(
    fc.property(fc.array(turnArb, { maxLength: 12 }), oldArb, (turns, old) => {
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`CREATE TABLE coding_sessions (job_id TEXT, agent_id TEXT, session_id TEXT, updated_at TEXT,
        instructions_hash TEXT, steps_hash TEXT, PRIMARY KEY (job_id, agent_id))`)
      if (old) {
        rememberCliSession(sqlite, 'job', 'a', 'old', 'now')
        const hash = blockHash([old.steps, old.screen].filter(Boolean).join('\n\n'))
        rememberCliInstructions(sqlite, 'job', 'a', { sent: '', steps: hash })
      }
      /** What the program itself holds: the words it was last told, in the conversation or in its recorded prompt. */
      let has: string | null = old?.steps || null
      let knows = old?.screen ?? ''
      let extras = { notes: false, pictures: false }
      for (const [n, { anew, looks, words, screen, notes, frame, fails }] of turns.entries()) {
        const session = anew ? null : cliSessionFor(sqlite, 'job', 'a')
        const steps = looks ? '' : words
        const out = deliver({
          ...{
            home,
            agentId: 'a',
            launch: String(n),
            byFile,
            frame,
            memory: '',
            steps,
            screen,
            notes,
          },
          ...(session ? cliSessionTold(sqlite, 'job', 'a') : NOTHING_TOLD),
          ...{ resumed: session !== null, message: 'go', temporary: [] },
        })
        const file = out.file !== null && (session === null || out.refresh) ? readFileSync(out.file, 'utf8') : '' // prettier-ignore
        const said = byFile ? file : out.prompt
        const given = said.includes('When the work takes several steps')
        const told = { notes: said.includes(OWN_NOTES), pictures: said.includes(SHOW_PICTURES) }
        const had = session === null ? { notes: false, pictures: false } : extras
        // How to show a picture goes with the steps.
        for (const [part, wanted] of [
          ['notes', notes !== ''],
          ['pictures', !looks],
        ] as const) {
          if (!wanted) expect(told[part]).toBe(false)
          else if (!byFile) expect(told[part]).toBe(!had[part])
          else expect(told[part] || had[part]).toBe(true)
        }
        // Whatever is said is said once.
        for (const one of [OWN_NOTES, SHOW_PICTURES]) expect(said.split(one).length).toBeLessThan(3)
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
        if (!byFile || session === null)
          extras = { notes: had.notes || told.notes, pictures: had.pictures || told.pictures }
        rememberCliSession(sqlite, 'job', 'a', session ?? `s${n}`, 'now')
        rememberCliInstructions(sqlite, 'job', 'a', out.told)
      }
      sqlite.close()
    }),
  )
})

// Decisions 273 and 284: a session from before this was said has the words on its steps already, and perhaps the older ones on pictures.
test.each([
  OWN_STEPS.items,
  `${OWN_STEPS.items}\n\n${NO_SCREEN_HERE.desktop}`,
  `${OWN_STEPS.items}\n\n${SHOW_PICTURES_BEFORE}`,
  `${OWN_STEPS.items}\n\n${NO_SCREEN_HERE.desktop}\n\n${SHOW_PICTURES_BEFORE}`,
])('a session that runs already hears what Score draws once, and nothing else again', (before) => {
  const screen = before.includes(NO_SCREEN_HERE.desktop) ? NO_SCREEN_HERE.desktop : ''
  const turn = (byFile: boolean, stepsSent: string) =>
    deliver({
      ...{ home, agentId: 'b', launch: 'x', byFile, frame: '', memory: '', sent: '' },
      ...{ steps: OWN_STEPS.items, screen, stepsSent, resumed: true, message: 'go' },
      temporary: [],
    })
  const first = turn(false, blockHash(before))
  expect(first.prompt).toContain(SHOW_PICTURES)
  for (const known of [OWN_STEPS.items, NO_SCREEN_HERE.desktop]) expect(first.prompt).not.toContain(known) // prettier-ignore
  expect(turn(false, first.told.steps!).prompt).toBe('go')
  // Claude Code reads its file in each turn, the very same text: what is cached of it stays good.
  const texts = [1, 2].map(() => readFileSync(turn(true, blockHash(before)).file!, 'utf8'))
  expect(texts[0]).toContain(SHOW_PICTURES)
  expect(texts[1]).toBe(texts[0])
})
