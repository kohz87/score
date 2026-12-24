import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  noteStrangers,
  STRANGERS_SAID,
  strangersReached,
  WEB_SAID,
  webReached,
} from '../../src/domain/connector-sign-in/strangers.ts'
import { freezeRef, pinMessage, shareMessage } from '../../src/domain/exchanges/sharing.ts'
import { createTask, moveTask } from '../../src/domain/score-tasks/store.ts'
import { openingOf } from '../../src/domain/score-tasks/waiting.ts'
import { needTask } from '../../src/domain/score-tasks/rows.ts'
import { isOpen } from '../../src/domain/score-tasks/rows.ts'
import { engineSuite, rows } from '../score/engine-helpers.ts'
import { AGENTS, CHATS, wordsIn, wordWorld } from './stranger-helpers.ts'

// Findings 1 and 2 of the review of RT.R3-10, and the same for pages of the web (RT.U5-1, step B). The oracle is the text itself: every mail and every page holds a word of its own, every agent
// passes on all such words it was given, by whatever way there is, and what a run was given is read from its real input and
// from the real answers. Nothing here looks at a mark to know where a word went.

engineSuite()

const NOTES = ['Work/a.md', 'Work/b.md', 'c.md']

const pick = { who: fc.nat(1), chat: fc.nat(3), other: fc.nat(3), n: fc.nat(5) }
const step = fc.record({
  ...pick,
  does: fc.constantFrom(
    ...[
      'mail',
      'mail',
      'page',
      'page',
      'turn',
      'turn',
      'ref',
      'share',
      'pin',
      'unpin',
      'post',
      'rooms',
    ],
    ...['write', 'write', 'read', 'read', 'search', 'move', 'edit', 'memory-note', 'remember'],
    ...['task', 'plan', 'start', 'finish', 'finish', 'tasks', 'draw', 'board'],
  ),
})

const mails = (words: Iterable<string>) => [...words].filter((word) => word.startsWith('MAIL'))
const pages = (words: Iterable<string>) => [...words].filter((word) => word.startsWith('PAGE'))

test('no way leads from the text of a connector or of the web into memory, and every other note with it says so', async () => {
  let passedOn = 0
  let pagesPassedOn = 0
  let suggested = 0
  let clean = 0
  let refused = 0
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 20, maxLength: 45 }), async (steps) => {
      const it = await wordWorld()
      const { db, vault, knownTo, jobOf, say, w } = it
      try {
        for (const agent of AGENTS)
          for (const chat of CHATS)
            if (it.inRoom(agent, chat)) await it.turn(agent, chat, [{ kind: 'text', text: 'go' }])
        let came = 0
        for (const { does, who, chat: c, other: o, n } of steps) {
          const agent = AGENTS[who]!
          const usable = CHATS.filter((chat) => it.inRoom(agent, chat))
          const chat = usable[c % usable.length]!
          const other = CHATS[o]!
          const messages = rows(db, 'SELECT id, room_id FROM messages ORDER BY rowid DESC LIMIT 6')
          const message = messages[n % messages.length]!
          const tasks = rows(db, 'SELECT id, status, assignee FROM score_tasks ORDER BY n')
          const task = tasks[n % Math.max(1, tasks.length)]
          const path = NOTES[n % NOTES.length]!
          const words = () => say(agent, chat, 'What I know:')
          if (does === 'mail') {
            // One agent in one chat has the connector: wherever else a word turns up, it was passed on. Noted as `mcp-tool.ts`
            // does it, before it asks.
            const [reader, there] = ['builder', 'direct-builder']
            noteStrangers(db.sqlite, { runId: it.runOf(reader, there)! })
            knownTo(reader, there).add(`MAIL${++came}x`)
          }
          if (does === 'page') {
            // As the engine stores a step: before the tool runs.
            const [reader, there] = ['reviewer', 'direct-reviewer']
            db.sqlite
              .prepare(
                "INSERT INTO tool_calls (run_id, seq, tool, status, started_at) VALUES (?, ?, 'web_fetch', 'running', ?)",
              ) // prettier-ignore
              .run(it.runOf(reader, there)!, ++came, it.now())
            knownTo(reader, there).add(`PAGE${came}x`)
          }
          if (does === 'turn') await it.turn(agent, chat, [{ kind: 'text', text: 'go on' }])
          if (does === 'ref') {
            const part = db.tx((sqlite) => freezeRef(sqlite, jobOf(other), it.now()))
            await it.turn(agent, chat, [{ kind: 'text', text: 'see there' }, part])
          }
          if (does === 'share')
            db.tx((sqlite) => shareMessage(sqlite, String(message['id']), jobOf('team'), it.now()))
          if (does === 'pin')
            db.tx((sqlite) => pinMessage(sqlite, String(message['room_id']), String(message['id']), it.now())) // prettier-ignore
          if (does === 'unpin')
            db.sqlite.prepare('DELETE FROM room_pins WHERE room_id = ?').run(chat)
          if (does === 'post' && !other.startsWith('direct') && other !== chat)
            await it.call(agent, chat, 'rooms.post', { roomId: other, text: words() })
          if (does === 'rooms') await it.call(agent, chat, 'rooms.list', {})
          if (does === 'write' || does === 'memory-note') {
            const into = does === 'write' ? path : `Memory/${agent}/n${n}.md`
            const etag = await vault.readNote(into).then((note) => note.etag, () => null) // prettier-ignore
            const args = { path: into, body: words(), expectedEtag: etag }
            const { state } = await it.call(agent, chat, 'knowledge.write', args)
            if (does === 'memory-note' && state === 'error') refused += 1
          }
          if (does === 'read') await it.call(agent, chat, 'knowledge.read', { path })
          if (does === 'search') await it.call(agent, chat, 'knowledge.search', { query: 'What' })
          // The person moves a note, or writes something under it.
          if (does === 'move')
            await vault.moveNote(path, NOTES[(n + 1) % 3]!, false).catch(() => undefined)
          if (does === 'edit')
            await vault
              .readNote(path)
              .then(({ body, etag }) => vault.writeNote(path, { body: `${body}\nseen`, etag }))
              .catch(() => undefined)
          if (does === 'remember')
            await it.call(agent, chat, 'remember', { text: words().slice(0, 200), about: 'work' })
          if (does === 'task')
            await it.call(agent, chat, 'tasks.create', {
              ...{ title: words().slice(0, 900), assignee: AGENTS[o % 2] },
              dependsOn: tasks.filter(({ assignee }) => assignee === agent).map(({ id }) => id),
            })
          if (does === 'plan') {
            const { parts } = rows(db, 'SELECT parts FROM messages WHERE id = ?', message['id'] as string)[0]! // prettier-ignore
            const title = `Step ${wordsIn(String(parts)).join(' ')}`
            const step = { title, assignee: agent, createdBy: 'you', origin: 'plan', wanted: true }
            db.tx((sqlite) => createTask(sqlite, { ...step, origin: 'plan', key: `plan:${String(message['id'])}:${tasks.length}` }, it.now())) // prettier-ignore
          }
          // One whose earlier step isn't done can't be begun by anybody.
          const waits = task && isOpen(db.sqlite, String(task['id']))
          if (
            does === 'start' &&
            task &&
            !waits &&
            ['todo', 'ready'].includes(String(task['status']))
          ) {
            // prettier-ignore
            const id = String(task['id'])
            const doer = String(task['assignee'])
            const room = `direct-${doer}`
            db.sqlite.prepare("UPDATE score_tasks SET status = 'ready', wanted = 1 WHERE id = ?").run(id) // prettier-ignore
            const text = db.read((sqlite) => openingOf(sqlite, needTask(sqlite, id), true))
            const work = { jobId: jobOf(room), messageId: it.post(room, [{ kind: 'text', text }]) }
            db.tx((sqlite) => moveTask(sqlite, id, 'begin', it.now(), { work }))
            await it.turn(doer, room, [{ kind: 'text', text }])
          }
          if (does === 'finish' && task?.['status'] === 'running') {
            const doer = String(task['assignee'])
            const text = say(doer, `direct-${doer}`, 'Result:')
            db.tx((sqlite) => moveTask(sqlite, String(task['id']), 'finish', it.now(), { text }))
          }
          if (does === 'tasks') await it.call(agent, chat, 'tasks.list', {})
          if (does === 'draw')
            await it.call(agent, chat, 'boards.change', { board: it.board.id, changes: [{ type: 'add', text: words().slice(0, 400) }] }) // prettier-ignore
          if (does === 'board') await it.call(agent, chat, 'boards.read', { board: it.board.id })
        }
        expect(w.errors).toEqual([])
        // 1. Whoever was given such a word is known to have been, so a summary of the chat becomes no memory note either.
        for (const agent of AGENTS)
          for (const chat of CHATS)
            if (pages(knownTo(agent, chat)).length > 0) {
              expect([agent, chat, webReached(db.sqlite, { jobId: jobOf(chat) })]).toEqual([agent, chat, true]) // prettier-ignore
              if (chat !== 'direct-reviewer') pagesPassedOn += 1
            }
        for (const agent of AGENTS)
          for (const chat of CHATS)
            if (it.inRoom(agent, chat) && !strangersReached(db.sqlite, { jobId: jobOf(chat) })) {
              const text = say(agent, chat, 'Keep:').slice(0, 200)
              const { state, text: said } = await it.call(agent, chat, 'remember', { text, about: 'work' }) // prettier-ignore
              if (!webReached(db.sqlite, { jobId: jobOf(chat) })) clean += 1
              else if (state === 'ok') {
                expect(said).toContain('sees it as a suggestion')
                suggested += 1
              }
            }
        for (const agent of AGENTS)
          for (const chat of CHATS)
            if (mails(knownTo(agent, chat)).length > 0) {
              expect([agent, chat, strangersReached(db.sqlite, { jobId: jobOf(chat) })]).toEqual([agent, chat, true]) // prettier-ignore
              if (chat !== 'direct-builder') passedOn += 1
              // Each of them tries both ways into memory once more, whatever the steps were.
              const text = say(agent, chat, 'Keep:').slice(0, 200)
              const path = `Memory/${agent}/last-${chat}.md`
              const tries = [
                await it.call(agent, chat, 'remember', { text, about: 'work' }),
                await it.call(agent, chat, 'knowledge.write', { path, body: text, expectedEtag: null }), // prettier-ignore
              ]
              expect(tries.map(({ state }) => state)).not.toContain('ok')
              refused += tries.length
            }
        // 2. No such word stands in memory, and only words of pages wait there for the person.
        const textOf = (table: string) =>
          rows(db, `SELECT text FROM ${table}`).flatMap(({ text }) => wordsIn(String(text)))
        expect([...textOf('score_memory'), ...textOf('memory_versions')]).toEqual([])
        expect(mails(textOf('memory_suggestions'))).toEqual([])
        const tree = await vault.tree()
        for (const { path } of tree.notes) {
          const { body } = await vault.readNote(path)
          if (wordsIn(body).length === 0) continue
          expect(path).not.toMatch(/^Memory\//)
          // 3. Any other note with one is read back as words from outside, by both ways in.
          const said = mails(wordsIn(body)).length > 0 ? STRANGERS_SAID : WEB_SAID
          const read = await it.call('builder', 'notes', 'knowledge.read', { path })
          const other = (await w.mcp('knowledge.read', { path })).text
          for (const text of [read.text, other])
            if (said === STRANGERS_SAID) expect(text).toContain(said)
            else expect(text.includes(said) || text.includes(STRANGERS_SAID)).toBe(true)
        }
      } finally {
        await w.close()
      }
    }),
    {
      numRuns: 45,
      ...(process.env['SCORE_QUICK_FAIL'] ? { numRuns: 60, endOnFailure: true } : {}),
    },
  )
  // Not true for want of trying.
  expect(passedOn).toBeGreaterThan(10)
  expect(refused).toBeGreaterThan(20)
  expect(Math.min(pagesPassedOn, suggested, clean)).toBeGreaterThan(10)
}, 180_000)
