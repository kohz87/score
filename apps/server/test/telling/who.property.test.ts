import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { endLook } from '../../src/domain/looking/looks.ts'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { mayTell, tellingTurn } from '../../src/domain/telling/turn.ts'
import { asOne, noteTyped, type TypedKind } from '../../src/domain/telling/typed.ts'
import { TELL } from '../../src/mcp/handlers/tell.ts'
import { ownToolSpecs } from '../../src/runtimes/score/tools/own-tools.ts'
import { tellWorld, type TellWorld } from './helpers.ts'

// Decision 231: which turn may write to the person's Telegram. Only stored words of the person count, never the agent's.

let w: TellWorld
beforeEach(() => void (w = tellWorld()))
afterEach(() => w.close())
const offered = (agentId: string) =>
  ownToolSpecs(w.db.sqlite, w.turnOf(agentId)).some(({ name }) => name === TELL)

test('the main agent may; another one only when it is on the list and the person asked', async () => {
  w.type('lead', 'Hello')
  w.type('builder', 'Tell me on Telegram when it is done')
  w.type('reviewer', 'Hello')
  w.dispatch()
  expect(['lead', 'builder', 'reviewer'].map(offered)).toEqual([true, true, false])
  expect(await w.tell(w.turnOf('lead'))).toBe('waits')
  // Asked, but the person's list is the main agent alone.
  expect(await w.tell(w.turnOf('builder'))).toBe('switched_off')
  w.list('builder')
  w.list('reviewer')
  expect(await w.tell(w.turnOf('builder'))).toBe('waits')
  expect(await w.tell(w.turnOf('reviewer'))).toBe('not_asked')
  w.list('lead', false)
  expect(await w.tell(w.turnOf('lead'), { text: 'More' })).toBe('switched_off')
  // Whoever is the main agent next begins with the right; the one before has none left.
  w.db.tx((tx) => chooseMain(tx, 'reviewer', w.tick()))
  w.db.sqlite.prepare('DELETE FROM telegram_writers').run()
  expect(await w.tell(w.turnOf('reviewer'))).toBe('waits')
  expect(await w.tell(w.turnOf('lead'), { text: 'More' })).toBe('switched_off')
})

const PRESSED = 'a pressed suggestion' as const
test('whatever stands under the person’s name, only what they typed or changed asks for it', async () => {
  // How Score wrote it down, and whether the person wrote it.
  const kinds = {
    typed: true,
    opening: false,
    [PRESSED]: false,
    strangers: false,
    agentTask: false,
    planTask: false,
    pressedTask: false,
    copiedTask: false,
    ownTask: true,
    editedTask: true,
    touchedTask: false,
    changedSince: false,
    changes: true,
    changesOfAgent: false,
    job: true,
    appJob: false,
    touchedJob: false,
    passed: true,
    passedUnasked: false,
  } as const
  const note = (kind: TypedKind, id: string, text: string, given?: string) =>
    noteTyped(w.db.sqlite, { kind, id }, text, { given }, w.tick())
  const task = (messageId: string, origin: string, by: string, title: string) => {
    const id = `st_${crypto.randomUUID()}`
    w.db.sqlite
      .prepare(
        `INSERT INTO score_tasks (id, n, title, status, created_by, origin, message_id, created_at, updated_at)
         VALUES (?, (SELECT count(*) + 1 FROM score_tasks), ?, 'todo', ?, ?, ?, ?, ?)`,
      )
      .run(id, title, by, origin, messageId, w.tick(), w.tick())
    return id
  }
  const pass = (taskId: string, chainId: string) =>
    w.db.sqlite
      .prepare(
        "INSERT INTO passed_tasks (task_id, agent_id, room_id, job_id, chain_id, message_id) VALUES (?, 'lead', 'r', 'j', ?, 'm')",
      )
      .run(taskId, chainId)
  const word = fc.constantFrom('on telegram', 'on Telegram', 'on TELEGRAM, please')
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...(Object.keys(kinds) as (keyof typeof kinds)[])),
      word,
      fc.boolean(),
      async (kind, asks, says) => {
        await w.close()
        w = tellWorld()
        w.list('builder')
        const { sqlite } = w.db
        const text = says ? `Tell me ${asks}` : 'Tell me here'
        switch (kind) {
          case 'typed':
            w.type('builder', text)
            break
          case PRESSED:
            w.own(w.talk('builder', text))
            break
          case 'strangers': {
            const chain = w.type('builder', 'x')
            sqlite
              .prepare('UPDATE messages SET parts = ? WHERE id = ?')
              .run(JSON.stringify([{ kind: 'text', text: 'x' }, { kind: 'text', text, strangers: true }]), chain) // prettier-ignore
            break
          }
          case 'opening':
            w.talk('builder', text)
            break
          case 'agentTask':
          case 'planTask':
          case 'pressedTask':
          case 'copiedTask':
          case 'ownTask': {
            const [origin, by] = { agentTask: ['agent', 'lead'], planTask: ['plan', 'you'], pressedTask: ['person', 'you'], copiedTask: ['hermes', 'score'], ownTask: ['person', 'you'] }[kind] // prettier-ignore
            const id = task(w.talk('builder', text), origin!, by!, text)
            if (kind === 'ownTask') note('task', id, asOne(text, ''))
            break
          }
          case 'editedTask':
            note('task', task(w.talk('builder', 'x'), 'agent', 'lead', `Notes. ${text}`), `Notes. ${text}`, 'Notes.') // prettier-ignore
            break
          case 'touchedTask':
            note('task', task(w.talk('builder', 'x'), 'agent', 'lead', `${text}. Blue`), `${text}. Blue`, text) // prettier-ignore
            break
          case 'changedSince': {
            // They asked for it, and somebody took that out of the task.
            const id = task(w.talk('builder', 'x'), 'person', 'you', text)
            note('task', id, text)
            sqlite.prepare("UPDATE score_tasks SET title = 'Something else' WHERE id = ?").run(id)
            break
          }
          case 'changes':
          case 'changesOfAgent': {
            const id = task(w.talk('builder', 'x'), 'agent', 'lead', 'x')
            sqlite
              .prepare(
                "INSERT INTO score_task_activity (task_id, n, at, author, kind, text) VALUES (?, 1, ?, 'you', 'request_changes', ?)",
              )
              .run(id, w.tick(), text)
            if (kind === 'changes') note('change', id, text)
            break
          }
          case 'job':
          case 'appJob':
          case 'touchedJob': {
            const chain = w.talk('builder', 'x')
            const id = `rj_${crypto.randomUUID()}`
            sqlite
              .prepare(
                `INSERT INTO score_repeating (id, agent_id, title, prompt, schedule, timezone, enabled, anchor_at, created_at, updated_at)
                 VALUES (?1, 'builder', 'x', ?2, '0 9 * * *', 'UTC', 0, ?3, ?3, ?3)`,
              )
              .run(id, text, w.tick())
            if (kind === 'job') note('job', id, asOne('x', text))
            if (kind === 'touchedJob') note('job', id, asOne('x', text), asOne('Another', text))
            sqlite
              .prepare(
                "INSERT INTO score_fires (repeating_id, due_at, outcome, message_id, noted_at) VALUES (?, ?, 'started', ?, ?)",
              )
              .run(id, w.tick(), chain, w.tick())
            break
          }
          case 'passed':
          case 'passedUnasked': {
            const from = kind === 'passed' ? w.type('reviewer', text) : w.talk('reviewer', text)
            const chain = w.talk('builder', 'x')
            // What the giving agent wrote into it counts for nothing.
            pass(task(chain, 'agent', 'lead', kind === 'passed' ? 'x' : text), from)
          }
        }
        w.dispatch()
        const turn = w.turnOf('builder')
        const may = kinds[kind] && says
        expect(mayTell(sqlite, turn), kind).toBe(may)
        expect(await w.tell(turn), kind).toBe(may ? 'waits' : 'not_asked')
      },
    ),
    { numRuns: 160 },
  )
})

test('a no binds everybody in that work, the main agent too, until the newest word is another one', async () => {
  const [WANT, NOT, OTHER] = ['Tell me on Telegram', 'Don’t use Telegram', 'And make it blue']
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('lead', 'builder'),
      fc.array(fc.constantFrom(WANT, NOT, OTHER), { minLength: 1, maxLength: 7 }),
      async (agentId, texts) => {
        await w.close()
        w = tellWorld()
        w.list('builder')
        for (const text of texts) w.type(agentId, text)
        w.dispatch()
        const word = texts.findLast((text) => text !== OTHER)
        // All of them wait for one turn, so a yes counts from any of them.
        const want =
          word === NOT ? 'said_no' : word === WANT || agentId === 'lead' ? 'waits' : 'not_asked'
        expect(await w.tell(w.turnOf(agentId))).toBe(want)
        if (agentId === 'lead') expect(offered('lead')).toBe(true)
      },
    ),
    { numRuns: 60 },
  )
})

test('a no from long ago in the same chat still counts, and a deleted one doesn’t; the agent is told in plain words', async () => {
  const no = w.type('lead', 'Never message me on Telegram')
  for (let n = 0; n < 6; n += 1) {
    w.dispatch()
    w.end(w.turnOf('lead'))
    w.type('lead', `Something else ${n}`)
  }
  w.dispatch()
  const turn = w.turnOf('lead')
  expect(() => tellingTurn(w.db.sqlite, turn)).toThrow(
    /The person said not to use Telegram for this\. Nothing was sent/,
  )
  w.db.sqlite.prepare('UPDATE messages SET deleted_at = ? WHERE id = ?').run(w.tick(), no)
  expect(await w.tell(turn)).toBe('waits')
})

test('a task given out for a wish takes a later no from that chat along', async () => {
  w.list('builder')
  const from = w.type('reviewer', 'Tell me on Telegram')
  const chain = w.talk('builder', 'x')
  const { sqlite } = w.db
  sqlite.prepare("INSERT INTO score_tasks (id, n, title, status, created_by, origin, message_id, created_at, updated_at) VALUES ('st_1', 1, 'x', 'todo', 'lead', 'agent', ?1, ?2, ?2)").run(chain, w.tick()) // prettier-ignore
  sqlite.prepare("INSERT INTO passed_tasks (task_id, agent_id, room_id, job_id, chain_id, message_id) VALUES ('st_1', 'lead', 'r', 'j', ?, 'm')").run(from) // prettier-ignore
  w.dispatch()
  expect(mayTell(sqlite, w.turnOf('builder'))).toBe(true)
  w.type('reviewer', 'No Telegram after all')
  expect(await w.tell(w.turnOf('builder'))).toBe('said_no')
})

test('“yes, that one” goes on with what they asked for just before, and later words end that', async () => {
  w.list('builder')
  for (const text of ['Tell me on Telegram when it is done', 'Yes', 'And blue']) {
    w.type('builder', text)
    w.dispatch()
    expect(mayTell(w.db.sqlite, w.turnOf('builder')), text).toBe(true)
    w.end(w.turnOf('builder'))
  }
  w.type('builder', 'Something else')
  w.dispatch()
  expect(mayTell(w.db.sqlite, w.turnOf('builder'))).toBe(false)
})

test('a look around, a turn that ended or was stopped, and no turn at all: nothing', async () => {
  const { sqlite } = w.db
  w.type('lead', 'Tell me on Telegram')
  w.dispatch()
  const turn = w.turnOf('lead')
  sqlite
    .prepare(
      "INSERT INTO home_looks (run_id, agent_id, kind, sources, day, usd_per_day, started_at) VALUES (?, 'lead', 'look', '[]', '2026-12-25', 1, ?)",
    )
    .run(turn.runId, w.tick())
  expect(offered('lead')).toBe(false)
  expect(await w.tell(turn)).toBe('no_turn')
  // Also once it is over: the run stays a look.
  endLook(sqlite, turn.runId, 'done', w.tick())
  expect(await w.tell(turn)).toBe('no_turn')
  sqlite.prepare('DELETE FROM home_looks').run()
  sqlite.prepare('UPDATE message_runs SET stop_requested_at = ?').run(w.tick())
  expect(await w.tell(turn)).toBe('no_turn')
  sqlite.prepare('UPDATE message_runs SET stop_requested_at = NULL').run()
  w.end(turn)
  expect(await w.tell(turn)).toBe('no_turn')
  expect(w.out()).toEqual([])
})

test('from another program: by its open turns, only where they were asked, and not when it could be two chats', async () => {
  w.list('builder')
  expect(await w.mcp('builder')).toBe('no_turn')
  w.type('builder', 'Hello')
  w.dispatch()
  expect(await w.mcp('builder')).toBe('not_asked')
  w.h.ask('builder', 'Tell me on Telegram')
  const team = String(w.db.sqlite.prepare("SELECT id FROM messages WHERE room_id = 'team'").get()!['id']) // prettier-ignore
  w.own(team)
  w.typed(team, 'Tell me on Telegram')
  w.db.sqlite.prepare("UPDATE message_runs SET state = 'active' WHERE room_id = 'team'").run()
  expect(await w.mcp('builder')).toBe('waits')
  expect(w.messages().map((message) => message['room_id'])).toEqual(['team'])
  const direct = String(w.db.sqlite.prepare("SELECT id FROM messages WHERE room_id != 'team' AND author_kind = 'you'").get()!['id']) // prettier-ignore
  w.typed(direct, 'Telegram')
  expect(await w.mcp('builder', { text: 'Which?' })).toBe('conflict')
  expect(w.tells()).toHaveLength(1)
})
