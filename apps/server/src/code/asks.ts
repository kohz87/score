import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  CODE_ASK_OPEN_MS,
  CodeAskSchema,
  CommandCardSchema,
  PullCardSchema,
  PushCardSchema,
  type CodeAsk,
  type CodeAskAnswer,
} from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import { canonicalJson, sha256 } from '../runtimes/score/tools/digest.ts'
import type { Clock } from '../runtimes/score/types.ts'
import { refuseAsked } from './command-store.ts'
import { codeEvents, refsOf, storeCode, tellOtherRefs, type CodeFolderId } from './events.ts'
import type { CodeFolders } from './folders.ts'

// What a person is asked before a push, a pull or a risky command (RT.U4-3). Only a person answers, once, and only for the
// card that was on the screen. No setting and no rule of an agent plays a part, and nothing that agents reach imports this
// file (U4-3c).

const CARDS = { push: PushCardSchema, pull: PullCardSchema, command: CommandCardSchema }
export type AskKind = CodeAsk['kind']
export type CardOf<K extends AskKind> = z.infer<(typeof CARDS)[K]>
/** An ask with the folder it is about. `CodeAsk.folder` is only how the person reached it. */
export type StoredAsk = CodeAsk & { key: string }

/** What an allowed ask starts. */
export interface AskStart {
  /** In the transaction that stores the answer: it calls `take`. When it throws, the ask stays open. */
  store(sqlite: DatabaseSync, at: string): DomainEventDraft[]
  /** Once that is stored. */
  run(): void
}

export interface CodeAsks {
  /** `also`: what is stored together with it. */
  openAsk<K extends AskKind>(
    kind: K,
    folder: CodeFolderId,
    card: CardOf<K>,
    also?: (sqlite: DatabaseSync, askId: string, at: string) => DomainEventDraft[],
  ): Promise<CodeAsk>
  answer(id: string, choice: CodeAskAnswer['choice'], digest: string): Promise<CodeAsk>
  /** Uses an allowed ask up, in the transaction that stores what it starts. Throws when it isn't there to be used. */
  take(sqlite: DatabaseSync, id: string, digest: string): void
  /** How the push or pull that used this ask ended. Said once: a second time changes nothing. */
  finish(id: string, result: NonNullable<CodeAsk['result']>): Promise<void>
  /** Gets every ask of this kind before "Allow" is stored. What it throws goes to the person, and the ask stays open. */
  onAllow(kind: AskKind, prepare: (ask: StoredAsk) => Promise<AskStart>): void
  /** The open ones, and those closed in the last hour. The oldest first. */
  list(): CodeAsk[]
  /** Those of an earlier server are closed, and what it was pushing or pulling has an unknown end. When it fails, no ask is opened or answered. */
  ready: Promise<void>
  /** From here on none is opened, and none runs out: the next start closes the open ones. */
  close(): void
}

const HOUR_MS = 60 * 60_000
const SAID_NO = 'You said no, so it didn’t run.'
const TOO_LATE = 'Nobody answered within 10 minutes, so it didn’t run.'
const RESTARTED = 'Score was restarted before you answered, so it didn’t run.'
const CUT_OFF = {
  push: 'Score was restarted while it pushed. Look at the remote before you push again.',
  pull: 'Score was restarted while it pulled. Look at the folder; pulling again does no harm.',
}
const conflict = (message: string) => new HttpError(409, 'conflict', message)

/** Over all that the person decides on. */
export const askDigest = (kind: AskKind, key: string, card: unknown): string =>
  sha256(`score-code-ask:v1\n${canonicalJson({ kind, folder: key, card })}`)

const Row = z.object({
  ...{ id: z.string(), folder: z.string(), ref: z.string(), kind: z.string(), card: z.string() },
  ...{ digest: z.string(), state: z.string(), created_at: z.string(), expires_at: z.string() },
  result: z.string().nullable(),
})
function stored(found: unknown): StoredAsk {
  const row = Row.parse(found)
  const ask = CodeAskSchema.parse({
    ...{ id: row.id, kind: row.kind, folder: row.ref, digest: row.digest, state: row.state },
    ...{ card: JSON.parse(row.card) as unknown, at: row.created_at, expiresAt: row.expires_at },
    result: row.result === null ? null : (JSON.parse(row.result) as unknown),
  })
  return { ...ask, key: row.folder }
}
const read = (sqlite: DatabaseSync, id: string): StoredAsk | null => {
  const row = sqlite.prepare('SELECT * FROM code_asks WHERE id = ?').get(id)
  return row ? stored(row) : null
}
/** Without the key: the schema knows no such field. */
const shown = (ask: StoredAsk): CodeAsk => CodeAskSchema.parse(ask)

export function createAsks(deps: {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  folders: Pick<CodeFolders, 'sameFolder'>
  clock: Clock
  onError(this: void, error: unknown): void
}): CodeAsks {
  const { db, ingest, folders, clock, onError } = deps
  const starts = new Map<AskKind, (ask: StoredAsk) => Promise<AskStart>>()
  const waiting = new Map<string, AbortController>()
  let closed = false
  const iso = (ms = clock.now()) => new Date(ms).toISOString()

  /** Closes what nobody answered, and what waited for it. */
  function expire(sqlite: DatabaseSync, ask: StoredAsk, note: string, refs = [ask.folder]) {
    sqlite.prepare("UPDATE code_asks SET state = 'expired' WHERE id = ?").run(ask.id)
    const command = refuseAsked(sqlite, ask.id, note, iso())
    return [
      ...codeEvents('code.ask.updated', ask.id, refs),
      ...(command === null ? [] : codeEvents('code.command.updated', command, refs)),
    ]
  }

  /** False: it has a result, or was never used. */
  const setResult = (sqlite: DatabaseSync, id: string, result: StoredAsk['result']): boolean =>
    sqlite
      .prepare("UPDATE code_asks SET result = ? WHERE id = ? AND state = 'used' AND result IS NULL")
      .run(JSON.stringify(result), id).changes === 1

  const closedAtStart: Parameters<typeof tellOtherRefs>[2] = []
  const ready = storeCode(ingest, (sqlite) =>
    sqlite
      .prepare(
        `SELECT * FROM code_asks WHERE state IN ('open', 'allowed')
           OR (state = 'used' AND kind IN ('push', 'pull') AND result IS NULL)`,
      )
      .all()
      .flatMap((row) => {
        const ask = stored(row)
        let events: ReturnType<typeof codeEvents>
        if (ask.state === 'used' && ask.kind !== 'command') {
          setResult(sqlite, ask.id, { state: 'unknown', text: CUT_OFF[ask.kind] })
          events = codeEvents('code.ask.updated', ask.id, [ask.folder])
        } else events = expire(sqlite, ask, RESTARTED)
        closedAtStart.push(...events.map((event) => ({ event, key: ask.key })))
        return events
      }),
  )
  ready.then(() => tellOtherRefs(ingest, folders, closedAtStart)).catch(onError)

  function noTimer(id: string): void {
    waiting.get(id)?.abort()
    waiting.delete(id)
  }
  async function tooLate(ask: StoredAsk): Promise<void> {
    const refs = await refsOf(folders, { ref: ask.folder, key: ask.key })
    await storeCode(ingest, (sqlite) =>
      read(sqlite, ask.id)?.state === 'open' ? expire(sqlite, ask, TOO_LATE, refs) : [],
    )
    noTimer(ask.id)
  }
  function closeInTime(ask: StoredAsk): void {
    const timer = new AbortController()
    waiting.set(ask.id, timer)
    clock.sleep(CODE_ASK_OPEN_MS, timer.signal).then(
      () => tooLate(ask).catch(onError),
      () => undefined,
    )
  }

  const isLate = (ask: StoredAsk) => clock.now() >= Date.parse(ask.expiresAt)
  function assertAnswerable(ask: StoredAsk | null, digest: string): asserts ask is StoredAsk {
    if (!ask) throw new HttpError(404, 'not_found', 'Couldn’t find that question.')
    if (ask.state === 'open' && isLate(ask))
      throw conflict('Nobody answered this within 10 minutes. Start it again.')
    if (ask.state !== 'open') throw conflict('This was answered or closed already.')
    // The stored digest is worked out anew: what is allowed is the card, not a word beside it.
    if (digest !== ask.digest || digest !== askDigest(ask.kind, ask.key, ask.card))
      throw conflict('This isn’t what you were shown. Look at it again, then answer.')
  }

  const take: CodeAsks['take'] = (sqlite, id, digest) => {
    const ask = read(sqlite, id)
    if (ask?.state !== 'allowed' || digest !== askDigest(ask.kind, ask.key, ask.card))
      throw conflict('This needs a new answer of yours.')
    sqlite.prepare("UPDATE code_asks SET state = 'used' WHERE id = ?").run(id)
  }

  return {
    ready,
    take,
    async finish(id, result) {
      const ask = db.read((sqlite) => read(sqlite, id))
      if (!ask) return
      const refs = await refsOf(folders, { ref: ask.folder, key: ask.key })
      await storeCode(ingest, (sqlite) =>
        setResult(sqlite, id, result) ? codeEvents('code.ask.updated', id, refs) : [],
      )
    },
    onAllow: (kind, prepare) => void starts.set(kind, prepare),
    async openAsk(kind, folder, given, also) {
      await ready
      const card = CARDS[kind].parse(given)
      const id = randomUUID()
      const refs = await refsOf(folders, folder)
      let ask: StoredAsk | null = null
      await storeCode(ingest, (sqlite) => {
        if (closed) throw conflict('Score is being stopped, so nothing new starts.')
        const now = clock.now()
        sqlite
          .prepare(
            `INSERT INTO code_asks (id, folder, ref, kind, card, digest, state, created_at, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
          )
          .run(
            ...[id, folder.key, folder.ref, kind, JSON.stringify(card)],
            ...[askDigest(kind, folder.key, card), iso(now), iso(now + CODE_ASK_OPEN_MS)],
          )
        ask = read(sqlite, id)
        const others = also?.(sqlite, id, iso(now)) ?? []
        return [...codeEvents('code.ask.updated', id, refs), ...others]
      })
      closeInTime(ask!)
      return shown(ask!)
    },

    async answer(id, choice, digest) {
      await ready
      const seen = db.read((sqlite) => read(sqlite, id))
      // The computer may have slept, and the timer with it.
      if (seen?.state === 'open' && isLate(seen)) await tooLate(seen)
      assertAnswerable(seen, digest)
      const start = choice === 'allow' ? await starts.get(seen.kind)?.(seen) : undefined
      const refs = await refsOf(folders, { ref: seen.folder, key: seen.key })
      await storeCode(ingest, (sqlite) => {
        assertAnswerable(read(sqlite, id), digest)
        const at = iso()
        sqlite
          .prepare(
            "UPDATE code_asks SET state = ?, decided_at = ?, decided_by = 'person' WHERE id = ?",
          )
          .run(choice === 'allow' ? 'allowed' : 'refused', at, id)
        const command = choice === 'refuse' ? refuseAsked(sqlite, id, SAID_NO, at) : null
        return [
          ...codeEvents('code.ask.updated', id, refs),
          ...(command === null ? [] : codeEvents('code.command.updated', command, refs)),
          ...(start?.store(sqlite, at) ?? []),
        ]
      })
      noTimer(id)
      start?.run()
      return shown(db.read((sqlite) => read(sqlite, id))!)
    },

    list: () =>
      db.read((sqlite) =>
        sqlite
          .prepare(
            `SELECT * FROM code_asks WHERE state = 'open' OR COALESCE(decided_at, expires_at) >= ?
             ORDER BY created_at, id`,
          )
          .all(iso(clock.now() - HOUR_MS))
          .map((row) => shown(stored(row))),
      ),
    close() {
      closed = true
      for (const timer of waiting.values()) timer.abort()
      waiting.clear()
    },
  }
}
