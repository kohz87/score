import type { GoalOrders } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../src/db/index.ts'
import { settleExchangeTurn } from '../../src/domain/exchanges/settle-turn.ts'
import { roomMembers } from '../../src/domain/exchanges/actions.ts'
import { goOn, endGoal, startGoal, stopGoal, takeOver } from '../../src/domain/goals/acts.ts'
import { leaveGoals } from '../../src/domain/goals/in-room.ts'
import type { GoalServices } from '../../src/domain/goals/seam.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { goalRefusal } from '../../src/domain/goals/work/gate.ts'
import type { GoalPlace, SavedPlace } from '../../src/domain/goals/work/place.ts'
import { createGoalRunner, type RunningGoals } from '../../src/domain/goals/work/runner.ts'
import { keepWords } from '../../src/domain/goals/work/store.ts'
import { goalWork } from '../../src/domain/goals/work/work-view.ts'
import { MessageRunSchema } from '../../src/domain/message-runs.ts'
import { HttpError } from '../../src/errors.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { removeCodingAgent } from '../../src/runtimes/coding/store.ts'
import { connections, insertRow } from '../db-helpers.ts'
import { AT, change, newGoal, newRoom, ROOM, team, view } from './helpers.ts'

// The runner of goals with made-up programs: a turn is a row, and the test says how it ends. The files are one number.

export const STOPPING = 'Score is being stopped, so nothing new starts.'
export interface Turn {
  turnId: string
  agent: string
  input: string
  state: string
}
export interface End {
  status?: string
  reply?: string
  error?: string
  /** It changed files. */
  changes?: boolean
  /** As it is, without the word of the round. */
  raw?: boolean
  /** Something of it may still run. */
  unproven?: boolean
}
const withWord = (sqlite: DatabaseSync, id: string, reply: string): string =>
  reply.replaceAll('```score-goal\n{', () => `\`\`\`score-goal\n{"word":"${wordOf(sqlite, id)}",`)
export const wordOf = (sqlite: DatabaseSync, id: string): string =>
  String(sqlite.prepare('SELECT word FROM goal_work WHERE goal_id = ?').get(id)?.['word'])

/** How the copy gets ready (decision 253). */
export interface Ready {
  /** What prepares it. */
  prepare: string[]
  locks: string
  said: string
  /** Commands that take too long. */
  late: string[]
  /** The time that each run of a command was given. */
  minutes: (number | undefined)[]
  /** Also on the project's list. */
  listed?: string[]
  /** The goal stands in a room with these members (decision 257). */
  members?: string[]
  /** What really runs a command. */
  run?: GoalPlace['run']
  /** The copy of the next goals. */
  root?: string
  /** The person presses Stop while the packages are copied, once. */
  stops: boolean
  /** What the strip showed meanwhile; one for each try. */
  shown: unknown[]
  /** Git refuses, as it does while Score is being stopped. */
  refuses: boolean
}
export interface World {
  /** Whether enough memory is free for an app. */
  room: { free: boolean }
  sqlite: DatabaseSync
  ingest: Ingest
  readonly id: string
  /** Another goal in the same chat; from then on everything here is of it. */
  another(orders: Partial<GoalOrders>): Promise<void>
  /** Who works, newest last; each at the moment its program started. */
  begun: { agent: string; goal: string; input: string }[]
  /** What Score ran, with the files it ran on. */
  commands: { command: string; tree: string }[]
  commits: string[]
  errors: unknown[]
  clock: { at: number }
  /** How the next runs of a command end; empty: well. */
  fails: Set<string>
  /** Commands that change files. */
  writes: Set<string>
  /** What isn't as it should be in the copy; null: nothing. */
  copy: Pick<Required<SavedPlace>, 'trouble' | 'isGrave' | 'leftBehind' | 'notSaved' | 'held'>
  /** For each copy made: what each of the chat's earlier goals brought. */
  earlier: string[][][]
  /** The project's list of commands that Score may run. */
  listed: Set<string>
  ready: Ready
  now(): Turn | null
  end(end?: End): Promise<void>
  stop(): Promise<void>
  goOn(): Promise<void>
  endGoal(): Promise<void>
  say(text: string): Promise<void>
  change(orders: Partial<GoalOrders>): void
  restart(): Promise<void>
  /** Score begins to stop: the runner first, and only then the programs and Git. */
  shutDown(end?: End): Promise<void>
  settle(): Promise<void>
  /** What the runner's own timer does. */
  look(): Promise<void>
  notes(): (number | null)[]
  /** "Try again" of an old reply: a turn of the chat itself. Comes back with what the one door says. */
  retry(agent?: string): string | null
  /** From the team. */
  remove(agent: string): void
  /** From the room. */
  leave(agent: string): Promise<void>
  takeOver(agent: string): Promise<void>
  close(): Promise<void>
}

export const block = (kind: 'action' | 'goal', value: unknown) =>
  `\n\n\`\`\`score-${kind}\n${JSON.stringify(value)}\n\`\`\``
export const said = (words: string, more: object = {}) =>
  `Done.${block('goal', { words, ...more })}`
export const ask = (to: string, question = 'Look at it.') =>
  `Here it is.${block('action', { action: 'ask', to, question })}`

export async function world(
  orders: Partial<GoalOrders> = {},
  start = true,
  above: string[] = [],
  given: Partial<Ready> = {},
): Promise<World> {
  const ready: Ready = {
    prepare: [],
    locks: 'one',
    said: '',
    late: [],
    minutes: [],
    stops: false,
    shown: [],
    refuses: false,
    ...given,
  }
  const sqlite = team()
  const db = connections.find((one): one is ScoreDb => 'sqlite' in one && one.sqlite === sqlite)!
  sqlite.exec('DELETE FROM goal_rooms')
  const at = given.members ? newRoom(sqlite, given.members) : ROOM
  let id = newGoal(sqlite, undefined, at)
  change(sqlite, id, { added: ['birch'], ...orders })
  const errors: unknown[] = []
  const room = { free: true }
  const clock = { at: Date.parse(AT) }
  const ingest: Ingest = createIngest(db, { clock: () => clock.at })
  const begun: World['begun'] = []
  const commands: World['commands'] = []
  const commits: string[] = []
  const fails = new Set<string>()
  const writes = new Set<string>()
  const earlier: string[][][] = []
  const copy: World['copy'] = {
    trouble: null,
    isGrave: false,
    leftBehind: [],
    notSaved: [],
    held: [],
  }
  let files = 0
  let dead = false
  const place: GoalPlace = {
    look: () => Promise.resolve({ notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [] }),
    make: (_chat, bring, { before = [] } = {}) => {
      earlier.push(before.map((one) => one.brought.map(({ name }) => name)))
      const brought = [...above, ...bring].map((name) => ({ name, place: name, ids: [] }))
      return Promise.resolve({
        root: ready.root ?? '/copy',
        branch: 'work-1',
        base: 'base',
        note: null,
        brought,
      })
    },
    packages(_at, { signal, progress }) {
      progress(1, 2)
      ready.shown.push(goalWork(sqlite, id).now)
      if (ready.stops) {
        ready.stops = false
        stopGoal(sqlite, id, now())
        running.halt(id)
      }
      return signal.aborted ? Promise.reject(new Error('Ended.')) : Promise.resolve(ready.said)
    },
    locks: () => Promise.resolve(ready.locks),
    save(_chat, _at, message) {
      if (ready.refuses) return Promise.reject(new HttpError(409, 'stopping', STOPPING))
      if (message && copy.trouble === null) commits.push(message)
      const commit = copy.trouble === null ? 'c' : null
      return Promise.resolve({ tree: `tree-${files}`, commit, files: [], filesLeft: 0, ...copy })
    },
    run(chat, at, command, signal, minutes) {
      if (ready.run) return ready.run(chat, at, command, signal, minutes)
      ready.minutes.push(minutes)
      commands.push({ command, tree: `tree-${files}` })
      if (writes.has(command)) files += 1
      if (ready.late.includes(command)) return Promise.resolve({ met: false, note: 'Too long.', late: true }) // prettier-ignore
      return Promise.resolve(fails.has(command) ? { met: false, note: 'No.' } : { met: true, note: '' }) // prettier-ignore
    },
  }
  const listed = new Set(['make test', 'make build', ...(ready.listed ?? [])])
  const services: GoalServices = {
    commands: () => [...listed],
    prepare: () => [...ready.prepare],
    screens: () => ['browser', 'desktop'],
  }

  /** What the dispatcher does: a turn starts only when nothing refuses it. */
  const kick = () => {
    if (dead) return
    const waiting = sqlite.prepare("SELECT turn_id, agent_id, input FROM message_runs WHERE state = 'pending'").all() // prettier-ignore
    for (const turn of waiting) {
      if (goalRefusal(sqlite, String(turn['turn_id'])) !== null) continue
      runs += 1
      sqlite
        .prepare(
          "INSERT INTO runs (id, profile, origin, score_turn_id, status, started_at, updated_at, runtime) VALUES (?, ?, 'score', ?, 'running', ?, ?, 'codex')",
        ) // prettier-ignore
        .run(`run-${id}-${runs}`, turn['agent_id']!, turn['turn_id']!, AT, AT)
      sqlite
        .prepare("UPDATE message_runs SET state = 'active', run_id = ? WHERE turn_id = ?")
        .run(`run-${id}-${runs}`, turn['turn_id']!)
      begun.push({ agent: String(turn['agent_id']), goal: goalRow(sqlite, id).state, input: String(turn['input']) }) // prettier-ignore
    }
  }
  let runs = 0
  const active = () => sqlite.prepare("SELECT * FROM message_runs WHERE state IN ('pending', 'active')").all() // prettier-ignore
  const finish = async ({
    status = 'completed',
    reply = said('It is done.'),
    error,
    changes,
    raw,
    unproven,
  }: End = {}) => {
    const row = active()[0]
    if (!row) return
    if (changes) files += 1
    const mapping = MessageRunSchema.parse(row)
    await ingest.submit({
      ...{ source: 'test', identity: `end:${mapping.turn_id}` },
      apply({ sqlite, now }) {
        sqlite.prepare("UPDATE message_runs SET state = ? WHERE turn_id = ?").run(status === 'completed' ? 'completed' : 'failed', mapping.turn_id) // prettier-ignore
        sqlite.prepare('UPDATE runs SET status = ?, error = ?, ended_at = ?, terminal_source = ? WHERE id = ?').run(status === 'timeout' ? 'failed' : status, error ?? null, now, unproven ? 'unconfirmed' : null, mapping.run_id ?? '') // prettier-ignore
        return settleExchangeTurn(sqlite, mapping, mapping.message_id, { status, reply: raw ? reply : withWord(sqlite, id, reply), coding: true }, now).drafts // prettier-ignore
      },
    })
  }
  const runner = (): RunningGoals =>
    createGoalRunner({
      ...{
        db,
        ingest,
        place,
        kick,
        workOf: () => null,
        clock: () => clock.at,
        hasRoom: () => Promise.resolve(room.free),
      },
      services: () => services,
      stop: () => finish({ status: 'cancelled', reply: 'Half a' }),
      onError: (error) => void errors.push(error),
    })
  let running = runner()
  services.runner = { wake: () => undefined, halt: () => undefined }
  const settle = async () => {
    // Its events are told after the write; twice, as each may cause another.
    for (let n = 0; n < 3; n += 1) {
      await ingest.drain()
      await ingest.flushListeners()
      await running.idle()
    }
  }
  const act = async (apply: () => unknown, then: 'wake' | 'halt') => {
    apply()
    running[then](id)
    await settle()
  }
  const now = () => new Date(clock.at).toISOString()
  let count = 0
  await settle()
  if (start) await act(() => startGoal(sqlite, id, goalRow(sqlite, id).version, { services, now: now() }), 'wake') // prettier-ignore
  return {
    get id() {
      return id
    },
    async another(orders) {
      id = newGoal(sqlite, undefined, at)
      change(sqlite, id, orders)
      await act(() => startGoal(sqlite, id, goalRow(sqlite, id).version, { services, now: now() }), 'wake') // prettier-ignore
    },
    ...{
      sqlite,
      ingest,
      begun,
      commands,
      commits,
      errors,
      clock,
      room,
      fails,
      writes,
      copy,
      earlier,
      listed,
      ready,
      settle,
    },
    now() {
      const row = active()[0]
      return row === undefined
        ? null
        : { turnId: String(row['turn_id']), agent: String(row['agent_id']), input: String(row['input']), state: String(row['state']) } // prettier-ignore
    },
    async end(end) {
      await finish(end)
      await settle()
    },
    stop: () => act(() => stopGoal(sqlite, id, now()), 'halt'),
    goOn: () => act(() => goOn(sqlite, id, { services, now: now() }), 'wake'),
    look: () => act(() => undefined, 'wake'),
    endGoal: () => act(() => endGoal(sqlite, id, now()), 'halt'),
    async say(text) {
      const messageId = `words-${id}-${++count}`
      sqlite
        .prepare(
          "INSERT INTO messages (id, room_id, author_kind, \"to\", parts, refs, streaming, created_at, updated_at) VALUES (?, ?, 'you', '[]', '[]', '[]', 0, ?, ?)",
        ) // prettier-ignore
        .run(messageId, at, AT, AT)
      keepWords(sqlite, { goalId: id, messageId, text })
      await settle()
    },
    retry(agent = 'atlas') {
      const turnId = `again-${id}-${++count}`
      const goal = goalRow(sqlite, id)
      insertRow(sqlite, 'message_runs', {
        ...{ turn_id: turnId, room_id: at, message_id: `reply-${turnId}`, job_id: goal.job_id },
        ...{
          agent_id: agent,
          input: 'Again',
          state: 'pending',
          hop: 0,
          agents: '[]',
          created_at: AT,
          chain_id: String(
            sqlite.prepare('SELECT message_id FROM goals WHERE id = ?').get(id)!['message_id'],
          ),
          parent_message_id: String(
            sqlite.prepare('SELECT message_id FROM goals WHERE id = ?').get(id)!['message_id'],
          ),
        },
      })
      const refusal = goalRefusal(sqlite, turnId)
      sqlite.prepare('DELETE FROM message_runs WHERE turn_id = ?').run(turnId)
      return refusal
    },
    remove: (agent) => void removeCodingAgent(sqlite, agent, AT),
    async leave(agent) {
      await ingest.submit({
        ...{ source: 'test', identity: `leave:${id}:${agent}:${++count}` },
        apply({ sqlite, now }) {
          const stay = roomMembers(sqlite, at).filter((one) => one !== agent)
          sqlite.prepare('UPDATE rooms SET members = ? WHERE id = ?').run(JSON.stringify(stay), at)
          return leaveGoals(sqlite, { agentId: agent, roomId: at }, now)
        },
      })
      await settle()
    },
    takeOver: (agent) => act(() => takeOver(sqlite, id, agent, { services, now: now() }), 'wake'),
    change: (next) => void change(sqlite, id, next, now()),
    async restart() {
      dead = true
      await running.close()
      dead = false
      running = runner()
      await settle()
      // The programs were cut off with the server, and that is found out after its start.
      await finish({ status: 'interrupted', reply: '' })
      await settle()
    },
    async shutDown(end = { status: 'interrupted', reply: '' }) {
      dead = true
      await running.close()
      ready.refuses = true
      await finish(end)
      await settle()
      ready.refuses = false
      dead = false
      running = runner()
      await settle()
    },
    notes: () =>
      sqlite
        .prepare(
          "SELECT json_extract(p.value, '$.round') AS round FROM messages m, json_each(m.parts) p WHERE m.room_id = ? AND json_extract(p.value, '$.kind') = 'goal_note' AND json_extract(p.value, '$.goalId') = ? ORDER BY m.rowid",
        ) // prettier-ignore
        .all(at, id)
        .map(({ round }) => round as number | null),
    async close() {
      await running.close()
      await ingest.close()
      sqlite.exec("UPDATE coding_agents SET removed_at = NULL WHERE id IN ('atlas', 'birch')")
      sqlite.exec(
        'DELETE FROM goals; DELETE FROM exchange_actions; DELETE FROM message_runs; DELETE FROM messages',
      )
      sqlite.exec("DELETE FROM jobs WHERE room_id LIKE 'room-%'; DELETE FROM rooms WHERE id LIKE 'room-%'") // prettier-ignore
    },
  }
}
export const seen = (w: World) => ({ view: view(w.sqlite, w.id), work: goalWork(w.sqlite, w.id) })
