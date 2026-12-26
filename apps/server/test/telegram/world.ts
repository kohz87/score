import { randomUUID } from 'node:crypto'
import { HttpError } from '../../src/errors.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { approvalView, readApprovalRow } from '../../src/domain/approval-store.ts'
import { MADE_UP_BOT, MADE_UP_TOKEN, MadeUpTelegram } from '../../src/fake/telegram.ts'
import type { ReadFile } from '../../src/telegram/files.ts'
import { confirmLink, newCode, unlink } from '../../src/telegram/link.ts'
import { createTelegramService, type TelegramService } from '../../src/telegram/service.ts'
import { botOf, forgetBot, saveBot, setRoom, setTrouble } from '../../src/telegram/store.ts'
import { switchApprovals } from '../../src/telegram/waiting.ts'

// The bot's service over a real database and a made-up Telegram, with a clock that the test moves (RT.U5-2). What the chat
// does with a message is made up too: every one is answered at once with "Answer to <text>".

export const ROOM = 'room-1'
const JOB = 'job-1'
const AGENT = 'helper'
const T0 = Date.UTC(2026, 11, 25, 8)

class Killed extends Error {}

export class World {
  now = T0
  readonly telegram = new MadeUpTelegram({ clock: () => this.now })
  service: TelegramService
  readonly posted: { text: string; strangers: string; roomId: string; files: number }[] = []
  /** Whom each of those names. */
  readonly postedTo: string[][] = []
  readonly stopped: string[] = []
  readonly decisions = new Map<string, string[]>()
  /** Decisions that came from Telegram. */
  pressed = 0
  readonly errors: unknown[] = []
  /** How a file of an answer is read. */
  slowFile: ReadFile = async ({ name }) => `The file “${name}” is in Score.`
  readonly db: ScoreDb
  /** So many transactions of the service go through, and then the process is dead. */
  #left = Infinity
  constructor(db: ScoreDb) {
    this.db = db
    db.tx((sqlite) => {
      forgetBot(sqlite)
      for (const table of ['approvals', 'message_runs', 'runs', 'messages', 'outside_words'])
        sqlite.prepare(`DELETE FROM ${table}`).run()
      const at = this.iso()
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at) VALUES (?, '#one', 'room', ?, '[]', ?, ?)`,
        )
        .run(ROOM, AGENT, at, at)
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO jobs (id, room_id, title, session_scheme, created_at, updated_at) VALUES (?, ?, 'One', 'job', ?, ?)`,
        )
        .run(JOB, ROOM, at, at)
      const bot = { id: MADE_UP_BOT.id, username: MADE_UP_BOT.username, name: 'My Score' }
      saveBot(sqlite, bot, { sealed: 'sealed', webhook: false, now: at })
      setRoom(sqlite, ROOM)
    })
    this.service = this.#start()
  }
  iso = () => new Date(this.now).toISOString()
  get bot() {
    return this.db.read(botOf)
  }

  #start(): TelegramService {
    const db: ScoreDb = {
      ...{ sqlite: this.db.sqlite, read: (work) => this.db.read(work) },
      tx: (work) => {
        if ((this.#left -= 1) < 0) throw new Killed('The process ended')
        return this.db.tx(work)
      },
    } as ScoreDb
    return createTelegramService({
      ...{ db, clock: () => this.now, net: this.telegram.net },
      keys: { keyFor: () => MADE_UP_TOKEN },
      settleMs: 0,
      ingest: {
        onCommitted: () => () => undefined,
        submit: async ({ apply }) => {
          db.tx((sqlite) => void apply({ sqlite, now: this.iso() } as Parameters<typeof apply>[0]))
          return { status: 'applied', seqs: [] }
        },
      },
      media: { store: () => ({ mediaId: randomUUID(), contentType: 'text/plain', size: 1 }) },
      approvals: () => ({}),
      readFile: (file) => this.slowFile(file),
      stop: async (_, id) => void this.stopped.push(id),
      onError: (error) => void this.errors.push(error),
      post: async (roomId, body, from) => {
        const message = db.tx((sqlite) => {
          const id = randomUUID()
          const at = this.iso()
          this.#message(id, 'you', body.text)
          this.#message(`reply-${id}`, 'agent', `Answer to ${body.text}`)
          const message = { id, roomId, jobId: JOB, author: { kind: 'you' as const }, to: [], parts: [], createdAt: at, streaming: false, refs: [] } // prettier-ignore
          from.also(sqlite, message, at)
          sqlite
            .prepare(
              `INSERT INTO message_runs (message_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents, state, created_at, job_id)
               VALUES (?, ?, ?, ?, 0, ?, ?, '', '[]', 'completed', ?, ?)`,
            )
            .run(`reply-${id}`, ROOM, AGENT, id, `turn-${id}`, id, at, JOB)
          return message
        })
        // Only what was kept counts.
        this.postedTo.push(body.to ?? [])
        this.posted.push({
          ...{ text: body.text, strangers: from.strangers ?? '', roomId },
          files: body.attachments?.length ?? 0,
        })
        return { message, routedTo: [AGENT], command: null }
      },
      decide: async ({ approvalId, choice }, also) => {
        const view = this.decide(approvalId, choice, also)
        this.pressed += 1
        if (!this.bot?.approvals) this.errors.push('An answer counted with the switch off')
        return view
      },
    })
  }
  /** Whatever this does, the process ends in the middle of it, after some transactions. */
  async killedIn(after: number, work: () => Promise<unknown>): Promise<void> {
    this.#left = after
    try {
      await work()
    } catch (error) {
      if (!(error instanceof Killed)) throw error
    }
    this.#left = Infinity
    await this.crash()
  }
  /** The process ends between two steps, and a new one starts. */
  async crash(): Promise<void> {
    await this.service.stop()
    this.service = this.#start()
  }

  #message(id: string, author: 'you' | 'agent', text: string): void {
    const at = this.iso()
    this.db.sqlite
      .prepare(
        `INSERT INTO messages (id, room_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at, job_id)
         VALUES (?, ?, ?, ?, '[]', ?, '[]', 0, ?, ?, ?)`,
      )
      .run(
        ...[id, ROOM, author, author === 'agent' ? AGENT : null],
        ...[JSON.stringify([{ kind: 'text', text }]), at, at, JOB],
      )
  }

  code(): string | null {
    try {
      return this.db.tx((sqlite) => newCode(sqlite, this.now)).code
    } catch {
      return null
    }
  }
  /** As the route does it. False: refused. */
  async confirm(userId: number): Promise<boolean> {
    try {
      await this.service.drain()
      this.db.tx((sqlite) => confirmLink(sqlite, userId, this.now))
      return true
    } catch {
      return false
    }
  }
  unlink(): void {
    this.db.tx(unlink)
  }
  again(): void {
    this.db.tx((sqlite) => setTrouble(sqlite, null))
  }
  approvalsOn(on: boolean): void {
    this.db.tx((sqlite) => switchApprovals(sqlite, on, this.iso()))
  }

  /** An agent asks whether it may run something. */
  ask(asked?: string): string {
    const id = randomUUID()
    const command = asked ?? `rm -rf ${id}`
    const at = this.iso()
    const ends = new Date(this.now + 60 * 60_000).toISOString()
    this.db.tx((sqlite) => {
      sqlite
        .prepare(
          `INSERT INTO runs (id, profile, origin, status, started_at, updated_at, runtime) VALUES (?, ?, 'score', 'waiting_for_approval', ?, ?, 'score')`,
        )
        .run(id, AGENT, at, at)
      sqlite
        .prepare(
          `INSERT INTO approvals (id, origin, stage, target_kind, profile, session_key, run_id, request_id, surface, command, command_digest,
             description, pattern_keys, choices, phase, status, created_at, expires_at, updated_at, place, grant_text)
           VALUES (?1, 'score-agent', 'human', 'score_tool', ?2, 's', ?1, ?1, 'score', ?3, 'digest', 'Run a command in the sandbox',
             '[]', '["once","deny"]', 'human_pending', 'pending', ?4, ?5, ?4, '{"kind":"docker","network":false,"folder":"/work"}', '')`,
        )
        .run(id, AGENT, command, at, ends)
    })
    return id
  }
  /** One answer to it, by the rule of the real one: the first counts, any other is refused. */
  decide(
    id: string,
    choice: string,
    also?: Parameters<Parameters<typeof createTelegramService>[0]['decide']>[1],
  ) {
    const view = this.db.tx((sqlite) => {
      const read = () => approvalView(sqlite, readApprovalRow(sqlite, id)!, { now: this.now })
      const before = read()
      also?.(sqlite, before, this.iso())
      if (!before.actionable) throw new HttpError(409, 'conflict', 'Decided')
      sqlite
        .prepare(
          `UPDATE approvals SET phase = 'decided', status = ?, decision_choice = ?, decision_by = 'you', decided_at = ? WHERE id = ?`,
        )
        .run(choice === 'deny' ? 'denied' : 'approved', choice, this.iso(), id)
      return read()
    })
    this.decisions.set(id, [...(this.decisions.get(id) ?? []), choice])
    return view
  }

  /** Another chat; answers with its id. */
  room(id: string, name: string): string {
    this.db.sqlite
      .prepare(
        `INSERT OR IGNORE INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at) VALUES (?, ?, 'room', ?, '[]', ?, ?)`,
      )
      .run(id, name, AGENT, this.iso(), this.iso())
    return id
  }
  /** A linked person, and the first words of the bot are there. */
  async link(who: { id: number; name: string }): Promise<void> {
    this.telegram.write(who, `/start ${this.code()}`)
    await this.service.poll(0)
    await this.confirm(who.id)
    await this.settle()
  }
  /** `times` turns of the loop, a second each. What is fetched beside it goes on meanwhile. */
  async go(times: number, ms = 1000): Promise<void> {
    for (let i = 0; i < times; i += 1) {
      await this.service.poll(0)
      await this.service.tend()
      await new Promise((resolve) => setImmediate(resolve))
      this.now += ms
    }
  }

  /** Everything that can happen without anybody doing something more. */
  async settle(): Promise<void> {
    for (let round = 0; round < 400; round += 1) {
      this.again()
      const polled = await this.service.poll(0)
      const wait = await this.service.tend()
      const busy =
        // Nobody is listened to: it stays with Telegram.
        (polled !== null && this.telegram.kept > 0) ||
        this.db.read(
          (sqlite) =>
            sqlite
              .prepare(
                `SELECT 1 FROM telegram_outbox WHERE state = 'waiting' UNION ALL SELECT 1 FROM telegram_inbox WHERE state != 'asks' LIMIT 1`,
              )
              .get() !== undefined,
        )
      if (!busy) return
      await new Promise((resolve) => setImmediate(resolve))
      this.now += Math.min(Math.max(wait ?? 0, 100), 5000)
    }
    throw new Error('It never comes to rest')
  }
}
