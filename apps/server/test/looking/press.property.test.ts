import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { HttpError } from '../../src/errors.ts'
import { createPresses } from '../../src/domain/looking/act.ts'
import { digestOf } from '../../src/domain/looking/suggestions.ts'
import { setRule } from '../../src/domain/main-agent/rules.ts'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import type { WrittenElsewhere } from '../../src/http/rooms/post-message.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { about, allRows, lookingWorld, script, suggest, type LookingWorld } from './world.ts'

// "The button says exactly what happens; pressing it is the person's own act, goes by the rules, and shows the whole text first
// when words from outside are in it." Pressed in any order, twice at once, unread, after Never, by the wrong main agent.

engineSuite()
withMemory()

const ACTIONS = {
  give: { do: 'give', agent: 'builder', title: 'Go on', text: 'All of it' },
  task: { do: 'task', title: 'Follow up', text: 'Ask Mei' },
  note: { do: 'note', title: 'About Mei', text: 'What is known' },
  answer: { do: 'answer', text: 'How is it going?' },
} as const
type What = keyof typeof ACTIONS

/** Writes the message as the chat does, as far as a press depends on it. */
function presses(w: LookingWorld) {
  const posted: string[] = []
  const press = createPresses({
    ...{ db: w.db, ingest: w.ingest, vault: w.vault, clock: () => w.time },
    async post(roomId, body, from?: WrittenElsewhere) {
      const id = randomUUID()
      w.db.tx((tx) => {
        const jobId = w.home().jobId
        tx.prepare(
          `INSERT INTO messages (id, room_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at, job_id)
           VALUES (?, ?, 'you', NULL, '[]', ?, '[]', 0, ?, ?, ?)`,
        ).run(id, roomId, JSON.stringify([{ kind: 'text', text: body.text }]), w.now(), w.now(), jobId) // prettier-ignore
        from!.also(tx, { id, roomId, jobId } as never, w.now())
      })
      posted.push(body.text)
    },
  })
  return { press, posted }
}
async function suggested(w: LookingWorld, what: What, outside: boolean) {
  const id = w.task(`Mei ${randomUUID()}`)
  if (outside) w.sqlite.prepare("INSERT INTO outside_words (kind, id, source) VALUES ('task', ?, 'web')").run(id) // prettier-ignore
  w.model.scripts = script([], () => suggest(about(id, { action: ACTIONS[what] })))
  await w.look()
  const row = w.open().at(-1)!
  expect(row).toMatchObject({ outside, action: { do: what } })
  return row
}
const count = (w: LookingWorld) => ({
  tasks: allRows(w, "SELECT 1 FROM score_tasks WHERE title IN ('Go on', 'Follow up')").length,
  notes: allRows(w, "SELECT 1 FROM knowledge_notes WHERE path LIKE 'Suggestions/%'").length,
  said: allRows(w, "SELECT 1 FROM messages WHERE author_kind = 'you'").length,
})
const all = (w: LookingWorld) => Object.values(count(w)).reduce((sum, n) => sum + n, 0)

test('a press does its one thing once, only after what has to be read was read', async () => {
  const w = await lookingWorld()
  w.set({ look: { usdPerDay: 100 } })
  const { press } = presses(w)
  const what = fc.constantFrom<What>('give', 'task', 'note', 'answer')
  const go = fc.constantFrom('unseen', 'wrong', 'seen', 'twice', 'not now', 'never', 'other main', 'late') // prettier-ignore
  await fc.assert(
    fc.asyncProperty(what, fc.boolean(), fc.array(go, { minLength: 1, maxLength: 4 }), async (does, outside, steps) => {
      w.sqlite.prepare('DELETE FROM home_suggestions').run()
      w.sqlite.prepare("DELETE FROM outside_words WHERE kind IN ('job', 'task')").run()
      const row = await suggested(w, does, outside)
      const seen = digestOf(row.action!)
      let done = false
      let open = true
      for (const one of steps) {
        const before = all(w)
        const request = one === 'not now' ? { do: 'not_now' as const } : { do: 'go' as const, ...(one === 'unseen' ? {} : { seen: one === 'wrong' ? `${seen}x` : seen }) } // prettier-ignore
        const kind = does === 'note' ? 'draft' : does === 'answer' ? 'send' : 'give'
        const rule = (to: 'never' | 'ask') => w.db.tx((tx) => setRule(tx, { agentId: 'lead', kind, rule: to, verified: false }, w.now())) // prettier-ignore
        if (one === 'never') rule('never')
        if (one === 'other main') { w.db.tx((tx) => chooseMain(tx, 'reviewer', w.now())); open = false }
        if (one === 'late') { w.time += 73 * 3_600_000; open = false }
        const results = await Promise.allSettled([press(row.id, request), ...(one === 'twice' ? [press(row.id, request)] : [])])
        if (one === 'never') rule('ask')
        if (one === 'other main') { w.db.tx((tx) => chooseMain(tx, 'lead', w.now())); w.set({ look: { usdPerDay: 100 } }) }
        const good = results.filter(({ status }) => status === 'fulfilled').length
        const may = open && one !== 'never' && one !== 'wrong' && !(one === 'unseen' && outside)
        expect(good).toBe(may ? 1 : 0)
        for (const result of results)
          if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(HttpError)
        const acted = may && one !== 'not now'
        expect(all(w) - before).toBe(acted ? 1 : 0)
        if (may) { open = false; done = acted }
      }
      if (!done) return
      // Where it landed the words from outside are marked, and only then.
      const marks = allRows(w, does === 'answer'
        ? `SELECT 1 FROM outside_words WHERE kind = 'job' AND id = '${w.home().jobId}'`
        : does === 'note'
          ? "SELECT 1 FROM outside_words WHERE kind = 'note' AND id = (SELECT path FROM knowledge_notes WHERE path LIKE 'Suggestions/%' ORDER BY rowid DESC LIMIT 1)"
          : 'SELECT 1 FROM outside_words WHERE kind = \'task\' AND id = (SELECT id FROM score_tasks ORDER BY n DESC LIMIT 1)')
      if (does !== 'note') expect(marks.length > 0).toBe(outside)
      else if (outside) expect(marks.length > 0).toBe(true)
    }),
    { numRuns: 120 },
  ) // prettier-ignore
  expect(w.errors).toEqual([])
}, 240_000)

test('given work starts by itself, a made task waits, and a second note gets a name of its own', async () => {
  const w = await lookingWorld()
  w.set({ look: {} })
  const { press, posted } = presses(w)
  const go = async (what: What) => press((await suggested(w, what, false)).id, { do: 'go' })
  const given = await go('give')
  const [made] = allRows(w, "SELECT id FROM score_tasks WHERE title = 'Go on'")
  expect(given).toMatchObject({ link: `/b/tasks/${String((made as { id: string }).id)}` })
  await go('task')
  expect(
    allRows(
      w,
      "SELECT title, assignee, wanted, created_by, origin FROM score_tasks WHERE title NOT LIKE 'Mei%'",
    ),
  ).toEqual([
    // prettier-ignore
    { title: 'Go on', assignee: 'builder', wanted: 1, created_by: 'you', origin: 'person' },
    { title: 'Follow up', assignee: null, wanted: 0, created_by: 'you', origin: 'person' },
  ])
  const first = await go('note')
  const second = await go('note')
  expect([first.link, second.link]).toEqual(['/b/knowledge?note=Suggestions%2FAbout%20Mei.md', '/b/knowledge?note=Suggestions%2FAbout%20Mei%202.md']) // prettier-ignore
  await go('answer')
  expect(posted).toEqual(['How is it going?'])
})
