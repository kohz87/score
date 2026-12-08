import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../db/index.ts'
import { answerText, readQuestionRow, requestRunQuestion } from './questions.ts'

// Fixed bug (a47ca596, 2.3.0 review): the agent's options are stored trimmed (blank ones dropped, at most 50), so the
// answers the person picks, which are trimmed by the contract, still match them.
let dir: string
let db: ScoreDb
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-q-options-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
})
afterAll(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

let counter = 0
const ask = (options: string[], multiSelect: boolean) => {
  const promptId = `p${counter++}`
  requestRunQuestion(
    db.sqlite,
    {
      profile: 'builder',
      runId: 'run-1',
      promptId,
      generation: null,
      question: 'Which?',
      options,
      multiSelect,
      expiresAt: null,
    },
    '2026-10-25T00:00:00.000Z',
  )
  const row = db.sqlite
    .prepare('SELECT id FROM agent_questions WHERE run_id = ? AND prompt_id = ?')
    .get('run-1', promptId) as { id: string }
  return readQuestionRow(db.sqlite, row.id)!
}

test('stored options are trimmed, non-blank, at most 50, and each is a valid single answer', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.tuple(
          fc.constantFrom('', ' ', '  \t'),
          fc.string({ maxLength: 12 }),
          fc.constantFrom('', ' ', '\n'),
        ),
        { maxLength: 70 },
      ),
      (parts) => {
        const offered = parts.map(([a, b, c]) => `${a}${b}${c}`)
        const row = ask(offered, false)
        const stored = JSON.parse(row.options) as string[]
        expect(stored.length).toBeLessThanOrEqual(50)
        for (const option of stored) {
          expect(option).toBe(option.trim())
          expect(option).not.toBe('')
          expect(answerText(row, option)).toBe(option)
        }
        const expected = offered
          .map((option) => option.trim())
          .filter(Boolean)
          .slice(0, 50)
        expect(stored).toEqual(expected)
      },
    ),
    { numRuns: 60 },
  )
})
