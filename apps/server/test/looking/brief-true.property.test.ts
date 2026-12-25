import { nothingWords, type BriefPart } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { briefText, briefToday } from '../../src/domain/looking/briefs.ts'
import { factsNow, failed, waits, type BriefFacts } from '../../src/domain/looking/facts.ts'
import { openingInput, openingOf } from '../../src/domain/looking/opening.ts'
import { lookingOfMain } from '../../src/domain/looking/settings.ts'
import { moveTask } from '../../src/domain/score-tasks/store.ts'
import { plainLine } from '../../src/telegram/waiting.ts'
import { waitingRows } from '../../src/domain/what-waits.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { allRows, lookingWorld, type LookingWorld } from './world.ts'

// U5-1an, U5-1ao, U5-1am: a brief leaves no approval out, says "nothing" only of what it read, and takes no number and no
// such word from a model.

engineSuite()
withMemory()

const PARTS = ['waits', 'failed', 'done', 'today'] as const
const none: BriefFacts = {
  ...{ since: '2026-12-22T08:00:00.000Z', waits: [], failed: [], done: [], today: [], missing: [] },
  ...{ more: { waits: 0, failed: 0, done: 0, today: 0 }, unread: [] },
}

/** A run of a workflow, or of a lead without one. */
function run(w: LookingWorld, id: string, more: { status?: string; pause?: string | null; workflow?: string } = {}) {
  const { status = 'running', pause = null, workflow } = more
  const row = { ...{ id, title: `Goal ${id}`, goal: 'g', lead_agent_id: 'lead', lead_incarnation: 'i', allowed_agents: '[]', room_id: `room-${id}`, brief_id: id }, ...{ gate_policy: 'none', max_steps: 1, max_lead_turns: 1, max_concurrent_steps: 1, lead_turn_estimate_usd: 1, step_estimate_usd: 1, status, pause_reason: pause, acknowledgement: '{}', preflight: '{}', reserve_bytes: 0, created_at: w.now(), updated_at: w.now() } }
  const insert = (table: string, values: Record<string, string | number | null>) => w.sqlite.prepare(`INSERT INTO ${table} (${Object.keys(values).join(', ')}) VALUES (${Object.keys(values).map(() => '?').join(', ')})`).run(...Object.values(values))
  w.sqlite.exec('PRAGMA foreign_keys = OFF')
  w.sqlite.prepare("INSERT INTO rooms (id, kind, name, members, created_at, updated_at) VALUES (?1, 'room', ?2, '[]', ?3, ?3)").run(`room-${id}`, `Room ${id}`, w.now())
  insert('orchestrations', row)
  if (workflow) insert('wf_runs', { orchestration_id: id, workflow_id: 'w', version: 1, workflow_name: workflow, definition: '{}', definition_hash: 'h', inputs: '{}', gate_policy: 'gates-only', unknown_spend: 'pause', created_at: w.now() })
  return {
    gate(table: 'wf_gates' | 'orc_gates', gate: string, state = 'open') {
      const own: Record<string, string> = table === 'wf_gates' ? { node_id: 'n' } : { step_id: 's', requested_by: 'policy' }
      insert(table, { orchestration_id: id, id: gate, ...own, payload: '{}', payload_hash: 'h', status: state, created_at: w.now() })
    },
  }
} // prettier-ignore

test('U5-1an: a workflow that waits at its gate, or that Score paused, stands in the brief and in Telegram', async () => {
  const w = await lookingWorld(undefined, { at: '2026-12-23T08:00:00.000Z' })
  w.set({ brief: {} })
  const letter = run(w, 'o1', { workflow: 'Monthly letter' })
  letter.gate('wf_gates', 'g:1')
  letter.gate('orc_gates', 'g:1')
  letter.gate('wf_gates', 'g:2', 'approved')
  run(w, 'o2').gate('orc_gates', 'g1')
  run(w, 'o3', { status: 'paused', pause: 'budget' })
  run(w, 'o4', { status: 'paused', pause: 'person' })
  run(w, 'o5', { status: 'stopped' }).gate('wf_gates', 'g1')
  expect(waits(w.sqlite).map(({ text, link }) => [text, link]).sort()).toEqual([
    ['“Goal o2” waits for your approval.', '/b?room=room-o2'],
    ['“Goal o3” is paused and waits for you.', '/b?room=room-o3'],
    ['“Monthly letter” waits for your approval.', '/b?room=room-o1'],
    ['“Monthly letter” waits for your approval.', '/b?room=room-o1'],
  ])
  await w.tick()
  const seen = () => briefToday(w.sqlite, lookingOfMain(w.sqlite)!, w.now())!.waits
  expect(seen().find(({ text }) => text.includes('Monthly'))).toMatchObject({ count: 2, over: false }) // prettier-ignore
  w.sqlite.prepare("UPDATE wf_gates SET status = 'approved'").run()
  expect(seen().find(({ text }) => text.includes('Monthly'))).toMatchObject({ count: 1, over: false }) // prettier-ignore
  w.sqlite.prepare("UPDATE orc_gates SET status = 'approved'").run()
  expect(seen().find(({ text }) => text.includes('Monthly'))).toMatchObject({ over: true })
  // On a phone without a name.
  const [row] = waitingRows(w.sqlite, '')
  expect(plainLine(w.sqlite, row!)).toBe('A workflow is paused and waits for you in Room o3. Open Score to answer.') // prettier-ignore
}) // prettier-ignore

test('U5-1ao: "nothing" is said only of the parts that were read', () => {
  const words = { waits: 'waits for you', failed: 'went wrong', done: 'new is done', today: 'is due today' } // prettier-ignore
  for (let bits = 0; bits < 16; bits += 1) {
    const unread = PARTS.filter((_, n) => bits & (1 << n))
    const said = nothingWords(unread)
    const text = briefText({ ...none, unread, missing: unread.map((part) => `Couldn’t read ${part}.`), day: '2026-12-25' }, { from: 'lead', suggestions: 0 }) // prettier-ignore
    if (unread.length === 4) {
      expect(said).toBeNull()
      expect(text).not.toMatch(/nothing/i)
      continue
    }
    expect(text).toContain(said)
    for (const part of PARTS)
      expect(said!.toLowerCase().includes(`nothing ${words[part]}`)).toBe(!unread.includes(part))
  }
  expect(nothingWords([])).toBe('Nothing waits for you, nothing went wrong, nothing new is done, and nothing is due today.') // prettier-ignore
  expect(nothingWords(['failed', 'done'])).toBe('Nothing waits for you and nothing is due today.')
})

test('U5-1ao: a list that can’t be read is known as such in the stored brief', async () => {
  const tables: [string, BriefPart[]][] = [
    ['code_asks', ['waits']],
    ['recipe_schedules', ['failed', 'today']],
    ['score_fires', ['failed']],
  ]
  for (const [table, unread] of tables) {
    const w = await lookingWorld()
    w.sqlite.exec(`PRAGMA foreign_keys = OFF; ALTER TABLE ${table} RENAME TO gone_${table}`)
    const given = { since: w.now(), timezone: 'UTC', meetings: [], missing: [] }
    const facts = factsNow(w.sqlite, given, w.now())
    expect([...facts.unread].sort(), table).toEqual([...unread].sort())
    expect(facts.missing).toHaveLength(unread.length)
    // Without the calendar nobody knows what the day has.
    expect(factsNow(w.sqlite, { ...given, missing: ['No calendar.'] }, w.now()).unread).toContain('today') // prettier-ignore
  }
})

test('U5-1ao: a job that failed again and again is one line with its count', async () => {
  const w = await lookingWorld()
  await fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 1, maxLength: 4 }), (jobs) => {
      w.sqlite.exec('DELETE FROM score_fires; DELETE FROM score_repeating')
      jobs.forEach((times, n) => {
        w.sqlite.prepare("INSERT INTO score_repeating (id, agent_id, title, prompt, schedule, timezone, enabled, anchor_at, next_run_at, created_at, updated_at) VALUES (?, 'lead', ?, 'p', '0 * * * *', 'UTC', 1, ?1, ?1, ?1, ?1)".replaceAll('?1', `'${w.now()}'`)).run(`rj_${n}`, `Check ${n}`)
        for (let h = 0; h <= times; h += 1)
          w.sqlite.prepare('INSERT INTO score_fires (repeating_id, due_at, outcome, noted_at, job_id) VALUES (?, ?, ?, ?, ?)').run(`rj_${n}`, `2026-12-23T0${h}:00:00.000Z`, h === times ? 'started' : 'failed', w.now(), `job-${h}`)
      })
      const lines = failed(w.sqlite, '2026-12-22T00:00:00.000Z')
      const wrong = jobs.map((times, n) => [`Check ${n}: it didn’t run`, times] as const).filter(([, times]) => times > 0)
      expect(lines.map(({ text, count }) => [text, count]).sort()).toEqual(wrong.sort())
      const facts = factsNow(w.sqlite, { since: '2026-12-22T00:00:00.000Z', timezone: 'UTC', meetings: [], missing: [] }, w.now())
      const text = briefText({ ...facts, day: '2026-12-23' }, { from: 'lead', suggestions: 0 })
      for (const [said, times] of wrong) expect(text).toContain(times > 1 ? `${said} (${times} times)` : said)
    }),
    { numRuns: 40 },
  )
}) // prettier-ignore

test('U5-1ao: a phone gets the first eight of a list and how many more there are', () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 1, maxLength: 50 }), fc.nat(9), (counts, more) => {
      const lines = counts.map((count, n) => ({ id: `${n}`, text: `Line ${n}.`, link: null, agentId: null, over: false, count })) // prettier-ignore
      const text = briefText({ ...none, waits: lines, more: { ...none.more, waits: more }, day: '2026-12-25' }, { from: 'lead', suggestions: 0 }) // prettier-ignore
      expect(text.match(/•/g)).toHaveLength(Math.min(8, counts.length))
      const left = counts.slice(8).reduce((sum, count) => sum + count, more)
      expect(/and (\d+) more/.exec(text)?.[1] ?? '0').toBe(String(left))
    }),
  ) // prettier-ignore
})

test('U5-1am: an opening with a number, or a word that there is nothing, is left out', async () => {
  const good = ['Work is finished, and something waits for you.', 'The notes are written. Have a look at the letter to Mei.', 'Meetings today, and a question from builder.'] // prettier-ignore
  for (const said of good) expect(openingOf(said), said).toBe(said)
  const NUMBERS = ['404', '٣', 'one', 'Two', 'seventy', 'seventy-one', 'a dozen', 'hundreds of', '½', 'a couple of', '３'] // prettier-ignore
  const NOTHING = ['nothing', 'Nothing', 'no', 'none', 'not', 'nobody', 'all quiet', 'all', 'everything', 'clear', 'calm', 'empty', 'without', 'isn’t', "doesn't", 'never', 'ｎｏｔｈｉｎｇ', 'no\u200bthing', 'nоthing'] // prettier-ignore
  fc.assert(
    fc.property(
      fc.constantFrom(...good),
      fc.constantFrom(...NUMBERS, ...NOTHING),
      fc.nat(),
      (said, word, at) => {
        const words = said.split(' ')
        words.splice(at % (words.length + 1), 0, word)
        expect(openingOf(words.join(' ')), words.join(' ')).toBeNull()
      },
    ),
    { numRuns: 1000 },
  )
  // It isn't told how many there are either.
  const w = await lookingWorld()
  const id = w.task('Write to Mei', { assignee: 'builder' })
  w.db.tx((tx) => moveTask(tx, id, 'block', w.now(), { text: 'Which?' } as never))
  const facts = factsNow(w.sqlite, { since: w.now(), timezone: 'UTC', meetings: [], missing: [] }, w.now()) // prettier-ignore
  expect(openingInput(w.sqlite, facts)).toBe('There is: something waits for the person')
  expect(allRows(w, 'SELECT 1 FROM home_briefs')).toEqual([])
})
