import { randomUUID } from 'node:crypto'
import {
  CODE_OUTPUT_MAX_BYTES,
  CodeCommandRestSchema,
  type CodeCommand,
  type CodeCommandRest,
  type FolderRef,
} from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { escapeUnseen } from '../runtimes/score/tools/card.ts'
import { SHELL_TIMEOUT_MS } from '../runtimes/score/tools/limits.ts'
import type { Sandbox, SandboxEnd } from '../runtimes/score/tools/sandbox.ts'
import type { Clock } from '../runtimes/score/types.ts'
import type { AskStart, CodeAsks, StoredAsk } from './asks.ts'
import type { CodeChanged } from './changed.ts'
import {
  addOutput,
  assertNoneRuns,
  commandOfAsk,
  endCommand,
  insertCommand,
  lastCommands,
  loseRunning,
  noteRunning,
  readCommand,
  shownCommand,
  startAsked,
  type CommandEnd,
  type CommandRow,
} from './command-store.ts'
import { codeEvents, refsOf, storeCode, tellOtherRefs, type CodeFolderId } from './events.ts'
import { isClosed, type ClosedFolder, type CodeFolders, type OpenFolder } from './folders.ts'
import { checkLine } from './line-check.ts'

// The terminal of Code (RT.U4-3): a line of a person runs in the Docker sandbox of the agents, without network, or not at
// all. The row is stored first, then the box starts.

export interface CodeCommandsDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  folders: Pick<CodeFolders, 'openFiles' | 'openFolder' | 'sameFolder'>
  asks: Pick<CodeAsks, 'openAsk' | 'take' | 'onAllow'>
  /** `ScoreSandboxes` */
  box: { sandbox: Sandbox; stopCommand(id: string): Promise<'stopped' | 'unconfirmed'> }
  changed: Pick<CodeChanged, 'tell'>
  clock: Clock
  onError(this: void, error: unknown): void
}

export interface CodeCommands {
  runLine(ref: FolderRef, line: string): Promise<CodeCommand>
  list(ref: FolderRef): Promise<CodeCommand[]>
  /** The command, and its output from there on. */
  rest(ref: FolderRef, id: string, after: number): Promise<CodeCommandRest>
  stop(ref: FolderRef, id: string): Promise<CodeCommand>
  /** Those of an earlier server are `lost`. When it fails, nothing starts. */
  ready: Promise<void>
  /** Ends what runs. Before the ingest closes. */
  close(): Promise<void>
}

/** Between two events of one command: with its start and its end never more than four in a second. */
export const SAY_EVERY_MS = 340
const TRY_AGAIN_MS = 1000

export const LOST = 'Score stopped while this ran. It may have done part of its work.'
const NOTHING_RAN = 'The sandbox isn’t available, so nothing ran.'
const TIME_IS_UP = `Stopped after ${SHELL_TIMEOUT_MS / 60_000} minutes.`
const STOPPED = 'You stopped it.'
const BROKE_OFF = 'The sandbox ended early. It may have done part of its work.'
const STILL_THERE = 'Score can’t tell yet whether this has stopped. It goes on trying.'

const conflict = (message: string) => new HttpError(409, 'conflict', message)
function opened<T extends object>(folder: T | ClosedFolder): T {
  if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
  return folder
}

interface Live {
  id: string
  key: string
  refs: Set<FolderRef>
  /** Printed and not stored yet. */
  text: string
  /** Of all that was printed, as far as it is kept. */
  bytes: number
  cut: boolean
  end: SandboxEnd | null
  /** Something was printed, or it ended. */
  news: PromiseWithResolvers<void>
  ended: AbortController
  stop: AbortController
  stopped: boolean
  over: Promise<void>
}

/** Keeps what there is room for, never half a character. */
function keep(live: Live, text: string): void {
  if (live.cut || text === '') return
  const bytes = Buffer.from(text)
  const room = CODE_OUTPUT_MAX_BYTES - live.bytes
  live.cut = bytes.length > room
  let end = Math.min(bytes.length, room)
  while (live.cut && end > 0 && (bytes[end]! & 0xc0) === 0x80) end -= 1
  live.text += live.cut ? bytes.toString('utf8', 0, end) : text
  live.bytes += end
  live.news.resolve()
}

export function createCodeCommands(deps: CodeCommandsDeps): CodeCommands {
  const { db, ingest, folders, asks, box, changed, clock, onError } = deps
  const running = new Map<string, Live>()
  let closing = false
  const iso = () => new Date(clock.now()).toISOString()
  const told = (id: string, refs: Iterable<FolderRef>) =>
    codeEvents('code.command.updated', id, refs)

  const lost: Parameters<typeof tellOtherRefs>[2] = []
  const ready = storeCode(ingest, (sqlite) => {
    for (const { id, ref, key } of loseRunning(sqlite, LOST, iso()))
      lost.push(...told(id, [ref]).map((event) => ({ event, key })))
    return lost.map(({ event }) => event)
  })
  ready.then(() => tellOtherRefs(ingest, folders, lost)).catch(onError)

  /** The folder, when a command can run in it now. */
  async function openToRun(ref: FolderRef): Promise<OpenFolder> {
    await ready
    const folder = opened(await folders.openFolder(ref))
    if (folder.box.state !== 'ready') throw conflict(folder.box.reason)
    return folder
  }
  function assertCanStart(): void {
    if (closing) throw conflict('Score is being stopped, so nothing new starts.')
  }

  function endOf({ end, cut, text, stopped }: Live): CommandEnd {
    const how = { state: 'ended', code: null, cut, output: text, at: iso() } as const
    switch (end!.kind) {
      case 'unavailable':
        // What was printed was Docker's.
        return { ...how, output: null, cut: false, note: NOTHING_RAN }
      case 'exited':
        return { ...how, code: end!.code, cut: cut || end!.cut, note: null }
      case 'timeout':
        return { ...how, cut: true, note: TIME_IS_UP }
      case 'stopped':
        if (closing && !stopped) return { ...how, state: 'lost', cut: true, note: LOST }
        return { ...how, cut: true, note: stopped ? STOPPED : (end!.why ?? BROKE_OFF) }
    }
  }

  const slept = (ms: number, signal: AbortSignal) => clock.sleep(ms, signal).catch(() => undefined)

  /** Stores what it prints, piece by piece, and then its end. */
  async function follow(live: Live): Promise<void> {
    for (;;) {
      await slept(SAY_EVERY_MS, live.ended.signal)
      await live.news.promise
      if (live.end) break
      const { text, cut } = live
      live.text = ''
      live.news = Promise.withResolvers()
      try {
        await storeCode(ingest, (sqlite) => {
          addOutput(sqlite, live.id, text, cut)
          return told(live.id, live.refs)
        })
      } catch (error) {
        onError(error)
        live.text = text + live.text
        live.news.resolve()
      }
      if (live.end) break
    }
    // Until its end is stored nothing else runs in this folder, so one failure isn't the last word.
    for (;;) {
      try {
        return await storeCode(ingest, (sqlite) =>
          endCommand(sqlite, live.id, endOf(live)) ? told(live.id, live.refs) : [],
        )
      } catch (error) {
        onError(error)
        if (closing) return
        await slept(TRY_AGAIN_MS, new AbortController().signal)
      }
    }
  }

  /** Right after its row was stored as `running`. */
  function launch(id: string, folder: OpenFolder, line: string, refs: FolderRef[]): void {
    const live: Live = {
      ...{ id, key: folder.key, refs: new Set(refs), text: '', bytes: 0, cut: false, end: null },
      ...{ news: Promise.withResolvers(), ended: new AbortController() },
      ...{ stop: new AbortController(), stopped: false, over: Promise.resolve() },
    }
    running.set(id, live)
    const work = async () => {
      const following = follow(live)
      live.end = await box.sandbox
        .run({
          ...{ requestId: id, for: { codeCommandId: id }, timeoutMs: SHELL_TIMEOUT_MS },
          place: { sandbox: 'docker', network: false, folder: folder.root },
          program: { kind: 'shell', command: line },
          signal: live.stop.signal,
          onPiece: (text) => keep(live, text),
        })
        .catch((error: unknown): SandboxEnd => {
          onError(error)
          const nothing = Buffer.alloc(0)
          return { kind: 'stopped', out: nothing, err: nothing, cut: true }
        })
      live.ended.abort()
      live.news.resolve()
      await following
      if (live.end.kind !== 'unavailable') changed.tell(live.key)
    }
    live.over = work()
      .catch(onError)
      .finally(() => running.delete(id))
  }

  asks.onAllow('command', async (ask: StoredAsk): Promise<AskStart> => {
    const row = db.read((sqlite) => commandOfAsk(sqlite, ask.id))
    if (ask.kind !== 'command' || !row || escapeUnseen(row.command) !== ask.card.command)
      throw new Error('This ask has no command, or shows another one')
    const folder = await openToRun(ask.folder)
    if (folder.key !== ask.key)
      throw conflict('This is another folder now than the one you were asked about.')
    const refs = await refsOf(folders, { ref: ask.folder, key: ask.key })
    return {
      store(sqlite, at) {
        assertCanStart()
        assertNoneRuns(sqlite, ask.key)
        asks.take(sqlite, ask.id, ask.digest)
        startAsked(sqlite, row.id, at)
        return told(row.id, refs)
      },
      run: () => launch(row.id, folder, row.command, refs),
    }
  })

  const shownNow = (folder: CodeFolderId, id: string): CodeCommand => {
    const row = db.read((sqlite) => readCommand(sqlite, folder.key, id))
    return shownCommand(found(row), folder.ref)
  }
  function found(row: CommandRow | undefined): CommandRow {
    if (!row) throw new HttpError(404, 'not_found', 'Couldn’t find that command.')
    return row
  }

  return {
    ready,
    async runLine(ref, line) {
      const open = await openToRun(ref)
      const folder: CodeFolderId = { ref, key: open.key }
      const verdict = checkLine(line)
      const refs = await refsOf(folders, folder)
      const id = randomUUID()
      if (verdict.do === 'ask') {
        const card = { command: escapeUnseen(line), reasons: verdict.reasons }
        await asks.openAsk('command', folder, card, (sqlite, askId, at) => {
          insertCommand(sqlite, folder, { id, line, at, state: 'asking', askId })
          return told(id, refs)
        })
      } else {
        await storeCode(ingest, (sqlite) => {
          const row = { id, line, at: iso() }
          if (verdict.do === 'refuse')
            insertCommand(sqlite, folder, { ...row, state: 'refused', note: verdict.note })
          else {
            assertCanStart()
            assertNoneRuns(sqlite, folder.key)
            insertCommand(sqlite, folder, { ...row, state: 'running' })
          }
          return told(id, refs)
        })
        if (verdict.do === 'run') launch(id, open, line, refs)
      }
      return shownNow(folder, id)
    },

    async list(ref) {
      const { key } = opened(await folders.openFiles(ref))
      for (const live of running.values()) if (live.key === key) live.refs.add(ref)
      return db.read((sqlite) => lastCommands(sqlite, key)).map((row) => shownCommand(row, ref))
    },

    async rest(ref, id, after) {
      const { key } = opened(await folders.openFiles(ref))
      const { output, ...command } = shownNow({ ref, key }, id)
      // A page that opened this folder by another ref while it runs is told of the next piece too.
      running.get(id)?.refs.add(ref)
      const from = after <= output.length ? after : 0
      return CodeCommandRestSchema.parse({ ...command, from, piece: output.slice(from) })
    },

    async stop(ref, id) {
      const { key } = opened(await folders.openFiles(ref))
      const folder = { ref, key }
      const { state } = shownNow(folder, id)
      if (state === 'asking') throw conflict('This hasn’t started. Say no to it instead.')
      const live = running.get(id)
      if (!live) return shownNow(folder, id)
      live.stopped = true
      live.stop.abort()
      if ((await box.stopCommand(id)) === 'stopped') await live.over
      else
        await storeCode(ingest, (sqlite) =>
          noteRunning(sqlite, id, STILL_THERE) ? told(id, live.refs) : [],
        )
      return shownNow(folder, id)
    },

    async close() {
      closing = true
      await Promise.all(
        [...running.values()].map(async (live) => {
          live.stop.abort()
          // One that can't be ended stays `running`, and the next start calls it lost.
          if ((await box.stopCommand(live.id)) === 'stopped') await live.over
        }),
      )
    },
  }
}
