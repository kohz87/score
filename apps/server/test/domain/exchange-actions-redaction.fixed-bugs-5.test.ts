import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { redactSettledActions } from '../../src/domain/exchanges/actions.ts'

// 11.12a (4564a0b1, a0f7b0bd): a staged action keeps its text while the turn runs (it is applied from there); once the
// turn settles, every action that is no longer staged is redacted, and routing ids survive.
let dir: string
let db: ScoreDb
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-actions-redact-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const STATES = ['staged', 'refused', 'replaced', 'applied', 'dropped'] as const
const secret = fc.stringMatching(/^[A-Za-z0-9]{12,30}$/u).map((body) => `sk-${body}`)
const id = fc.stringMatching(/^[a-z0-9-]{4,24}$/u)

function insert(turn: string, command: string, state: string, args: unknown): void {
  db.sqlite
    .prepare(
      `INSERT INTO exchange_actions (turn_id, command_id, action, args, channel, state, receipt, created_at)
       VALUES (?, ?, 'ask', ?, 'bridge', ?, '{}', 'now')`,
    )
    .run(turn, command, JSON.stringify(args), state)
}
const args = (turn: string, command: string) =>
  JSON.parse(
    (
      db.sqlite
        .prepare('SELECT args FROM exchange_actions WHERE turn_id = ? AND command_id = ?')
        .get(turn, command) as { args: string }
    ).args,
  ) as Record<string, unknown>

test('settled actions lose any secret in their text; staged ones and other turns keep it; ids survive', () => {
  let n = 0
  fc.assert(
    fc.property(secret, id, id, (key, to, note) => {
      const turn = `turn-${n++}`
      const sent = { action: 'ask', to, question: `use ${key} to log in`, note }
      for (const state of STATES) insert(turn, state, state, sent)
      insert(`other-${turn}`, 'applied', 'applied', sent)
      redactSettledActions(db.sqlite, turn)
      for (const state of STATES) {
        const stored = args(turn, state)
        if (state === 'staged') expect(stored).toEqual(sent)
        else {
          expect(JSON.stringify(stored), state).not.toContain(key)
          expect(stored).toMatchObject({ action: 'ask', to, note })
        }
      }
      expect(args(`other-${turn}`, 'applied')).toEqual(sent)
    }),
    { numRuns: 40 },
  )
})
