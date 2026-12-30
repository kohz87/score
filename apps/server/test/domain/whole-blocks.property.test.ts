import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { appendRunMessage } from '../../src/domain/message-runs.ts'
import { insertRow } from '../db-helpers.ts'

// docs/bugs/v2.md, NEW RF-2: Codex and Claude Code send whole blocks of text, and the last word of each waited for the next one.

const MIGRATIONS = fileURLToPath(new URL('../../migrations/', import.meta.url))
const AT = '2026-12-30T02:00:00.000Z'
let dir: string
let db: ScoreDb
let made = 0
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-blocks-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, MIGRATIONS)
  insertRow(db.sqlite, 'rooms', {
    id: 'room',
    name: 'Room',
    kind: 'room',
    members: '[]',
    created_at: AT,
    updated_at: AT,
  })
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function reply() {
  const id = `run-${++made}`
  db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, started_at, updated_at) VALUES (?1, 'coder', 'score', 'running', ?2, ?2)`,
    )
    .run(id, AT)
  db.sqlite
    .prepare(
      `INSERT INTO messages (id, room_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at)
       VALUES (?1, 'room', 'agent', 'coder', '[]', '[]', '[]', 1, ?2, ?2)`,
    )
    .run(id, AT)
  db.sqlite
    .prepare(
      `INSERT INTO message_runs (message_id, run_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents, created_at)
       VALUES (?1, ?1, 'room', 'coder', ?1, 0, ?1, ?1, '', '[]', ?2)`,
    )
    .run(id, AT)
  return {
    say: (text: string, whole: boolean) => appendRunMessage(db.sqlite, id, text, AT, { whole }),
    shown: () => {
      const { parts } = db.sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(id) as { parts: string } // prettier-ignore
      return (JSON.parse(parts) as { text?: string }[]).map(({ text }) => text ?? '').join('')
    },
  }
}

test('a finished block is there with its last word; a part of one still waits, and so does what may be half a secret', () => {
  const whole = reply()
  whole.say('The test suite is still running', true)
  expect(whole.shown()).toBe('The test suite is still running')
  whole.say('\n\nAll pass', true)
  expect(whole.shown()).toBe('The test suite is still running\n\nAll pass')
  const part = reply()
  part.say('The test suite is still run', false)
  expect(part.shown()).toBe('The test suite is still ')
  const label = reply()
  label.say('Found it.\nThe password:', true)
  expect(label.shown()).toBe('Found it.\nThe ')
  label.say('\n\nhunter2-made-up', true)
  expect(label.shown()).not.toContain('hunter2')
})

const SECRETS = ['sk-' + 'abcdefghijklmnopqrstuv', 'hunter2-made-up']
const times = (text: string, word: string) => text.split(word).length - 1

test('no secret shows that waited or was hidden when the same words came with the next line', () => {
  const word = fc.constantFrom(
    ...[
      'still',
      'password:',
      'Bearer',
      'api_key = "',
      '"',
      'sk-' + 'abcdefghijklmnopqrstuv',
      '\n',
      'done.',
      'token',
    ],
    ...['-----BEGIN PRIVATE' + ' KEY-----', '-----END PRIVATE' + ' KEY-----', 'hunter2-made-up'],
  )
  const block = fc.array(word, { minLength: 1, maxLength: 6 }).map((words) => words.join(' '))
  fc.assert(
    fc.property(fc.array(block, { minLength: 1, maxLength: 4 }), (blocks) => {
      const now = reply()
      const later = reply()
      blocks.forEach((text, at) => {
        now.say(at ? `\n\n${text}` : text, true)
        later.say(text, false)
        later.say('\n\n', false)
        for (const secret of SECRETS)
          expect(times(now.shown(), secret)).toBeLessThanOrEqual(times(later.shown(), secret))
      })
    }),
    { numRuns: 400 },
  )
})
