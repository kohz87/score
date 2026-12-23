import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  seenLine,
  type AppCheck,
  type AppCheckRequest,
  type AppCreateRequest,
  type AppData,
  type AppDetail,
  type AppJson,
  type AppPatch,
  type AppRefreshRequest,
  type AppRefreshResponse,
  type AppSummary,
  type AppVersionRequest,
} from '@score/contract'
import { PERSON } from '../domain/boards/apply.ts'
import { teamPausedAt } from '../domain/team-pause.ts'
import { todayKey } from '../domain/reports-time.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import { findProblems, problemsIn, type Found } from './problems.ts'
import type { Renewal } from './renewal.ts'
import { pageOf, readSource, type SourceDeps } from './source.ts'
import {
  addVersion,
  askingOf,
  createApp,
  decideVersion,
  deleteApp,
  freeAppName,
  isDeletedApp,
  listApps,
  makerOf,
  makersModel,
  movedTo,
  patchApp,
  readApp,
  readData,
  readPage,
  renewedApp,
  restoreVersion,
  saveState,
  setData,
  sha256Of,
  summaryOf,
  undeleteApp,
  worksAlone,
} from './store.ts'
import { lostSince } from './tidy.ts'
import { usedOn } from './today.ts'

/** Without what depends on the browser that asks. */
export type App = Omit<AppDetail, 'scripts'>

/** Looks once more, in the transaction of the write: throws when the agent may not. */
export type MayWrite = (sqlite: DatabaseSync) => void

/** The way in to apps. All of it is the person's, but for `propose` and `renew`. */
export interface Apps {
  list(): AppSummary[]
  read(id: string): App
  page(id: string, n: number): string
  data(id: string): AppData
  check(request: AppCheckRequest): Promise<AppCheck>
  create(request: AppCreateRequest): Promise<App>
  saveVersion(id: string, request: AppVersionRequest): Promise<{ app: App; changed: boolean }>
  /** A version of an agent's: it waits for a person. */
  propose(
    id: string,
    version: { html: string; agentId: string; runId: string | null; note: string },
    mayWrite?: MayWrite,
  ): Promise<{ changed: boolean }>
  /** New data of an agent's: it needs nobody's yes. `version` is the one that runs. */
  renew(
    id: string,
    news: { data: AppJson; agentId: string },
    mayWrite: MayWrite,
  ): Promise<{ at: string; version: number }>
  /** `restore` makes a new version with the text of an old one. */
  decide(id: string, n: number, what: 'accept' | 'decline' | 'restore' | 'forget'): Promise<App>
  change(id: string, patch: AppPatch): Promise<App>
  /** A person opened it, or pressed the button. */
  refresh(id: string, why: AppRefreshRequest['why']): Promise<AppRefreshResponse>
  /** Tells the open pages of each app whose refresh went wrong, or right again, since this was last asked. */
  tellRefreshes(): Promise<void>
  remove(id: string): Promise<void>
  undelete(id: string): Promise<App>
  saveState(id: string, state: AppJson): void
}

export interface AppsDeps extends SourceDeps {
  ingest: Ingest
  renewal?: Renewal
  clock?: () => number
}

/** Pages whose problems are remembered, by their text's hash. */
const REMEMBERED = 50
const NOTE_MAX = 500

/**
 * Turned on without a model, an app gets its maker's, and it is stored: the person says yes to one provider, so a change of
 * the maker later must not send the app's texts to another.
 */
function withModel<T extends Pick<AppPatch, 'asksModel' | 'model'>>(
  sqlite: DatabaseSync,
  id: string,
  patch: T,
): T {
  if (patch.asksModel !== true || patch.model !== undefined) return patch
  return { ...patch, model: askingOf(sqlite, id).model ?? makersModel(sqlite, id) }
}

export function createApps({ ingest, renewal, clock = Date.now, ...sources }: AppsDeps): Apps {
  const { db } = sources

  /** Through the one queue of writers: the events leave in the order of the changes. */
  async function write<T>(
    apply: (sqlite: DatabaseSync, now: string) => { value: T; drafts: DomainEventDraft[] },
  ): Promise<T> {
    const made: T[] = []
    await ingest.submit({
      source: 'apps',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        const { value, drafts } = apply(sqlite, now)
        made.push(value)
        return drafts
      },
    })
    return made[0]!
  }
  const upserted = (sqlite: DatabaseSync, id: string): DomainEventDraft => ({
    type: 'app.upserted',
    data: { ...summaryOf(sqlite, id), deleted: false },
  })
  /** Changes one app and tells everybody, unless nothing changed. */
  const changing = (id: string, act: (sqlite: DatabaseSync, now: string) => boolean) =>
    write((sqlite, now) => {
      const value = act(sqlite, now)
      return { value, drafts: value ? [upserted(sqlite, id)] : [] }
    })

  /** What was wrong with the refresh of each app when the open pages were last told. */
  let toldOf: ReadonlyMap<string, string | null> = new Map()

  // Reading a page of 2 MB takes a while, and its text never changes.
  const known = new Map<string, Found>()
  const problemsOf = (sha256: string, html: () => string): Found => {
    const found = known.get(sha256) ?? findProblems(html())
    known.delete(sha256)
    known.set(sha256, found)
    if (known.size > REMEMBERED) known.delete(known.keys().next().value!)
    return found
  }

  const read = (id: string): App =>
    db.read((sqlite) => {
      const { sha256, ...app } = readApp(sqlite, id)
      const found = problemsOf(sha256, () => readPage(sqlite, id, app.version))
      return {
        ...app,
        today: usedOn(sqlite, id, todayKey(clock())),
        problems: problemsIn(found, app.madeBy?.name ?? null),
        refreshProblem: renewal?.problem(sqlite, id) ?? null,
        paused: teamPausedAt(sqlite) !== null && worksAlone(app),
      }
    })

  return {
    read,
    list: () => db.read(listApps),
    page: (id, n) => db.read((sqlite) => readPage(sqlite, id, n)),
    data: (id) => db.read((sqlite) => readData(sqlite, id)),
    async check(request) {
      const { html, name, maker } = await readSource(sources, request)
      const found = problemsOf(sha256Of(html), () => html)
      return db.read((sqlite) => ({
        name: freeAppName(sqlite, name),
        problems: problemsIn(found, makerOf(sqlite, maker)?.name ?? null),
      }))
    },
    async create({ name, ...request }) {
      const source = await readSource(sources, request)
      const { roomId, file } = request
      const id = await write((sqlite, now) => {
        const { html, maker } = source
        const origin = { roomId, file, maker }
        const first = { html, by: PERSON, runId: null, note: '' }
        const value = createApp(sqlite, name ?? source.name, origin, first, now)
        return { value, drafts: [upserted(sqlite, value)] }
      })
      return read(id)
    },
    async saveVersion(id, request) {
      const { html, maker } = await readSource(sources, request)
      const { roomId, file } = request
      const changed = await changing(id, (sqlite, now) => {
        const added = addVersion(sqlite, id, { html, by: PERSON, runId: null, note: '' }, now)
        if (added) movedTo(sqlite, id, { roomId, file, maker })
        return added
      })
      return { app: read(id), changed }
    },
    async propose(id, { html, agentId, runId, note }, mayWrite) {
      const page = pageOf(Buffer.from(html))
      const by = { kind: 'agent', id: agentId } as const
      const line = seenLine(note.slice(0, NOTE_MAX))
      const changed = await changing(id, (sqlite, now) => {
        mayWrite?.(sqlite)
        return addVersion(sqlite, id, { html: page, by, runId, note: line }, now)
      })
      return { changed }
    },
    renew: (id, { data, agentId }, mayWrite) =>
      write((sqlite, now) => {
        mayWrite(sqlite)
        setData(sqlite, id, { data, by: agentId }, now)
        const value = { at: now, version: summaryOf(sqlite, id).version }
        return { value, drafts: [{ type: 'app.data.changed', data: { id, at: now } }] }
      }),
    async decide(id, n, what) {
      await changing(id, (sqlite, now) =>
        what === 'restore'
          ? restoreVersion(sqlite, id, n, PERSON, now)
          : decideVersion(sqlite, id, { do: what, n }, now),
      )
      return read(id)
    },
    async change(id, { refresh: wish, ...patch }) {
      await write((sqlite, now) => {
        const drafts: DomainEventDraft[] = []
        // A new name goes in first: a job's text names the app.
        const before = renewedApp(sqlite, id).name
        patchApp(sqlite, id, withModel(sqlite, id, patch), now)
        if (patch.name !== undefined && patch.name !== before && renewal)
          drafts.push(...renewal.renamed(sqlite, renewedApp(sqlite, id), before, now))
        if (wish !== undefined) {
          const chosen = renewal?.choose(sqlite, renewedApp(sqlite, id), wish, now)
          if (!chosen && typeof wish !== 'string')
            throw new HttpError(409, 'conflict', 'Score can’t renew an app on a schedule yet.')
          const refresh = chosen?.refresh ?? (wish as 'never' | 'on_open')
          patchApp(sqlite, id, { refresh }, now)
          drafts.push(...(chosen?.drafts ?? []))
        }
        return { value: undefined, drafts: [upserted(sqlite, id), ...drafts] }
      })
      return read(id)
    },
    async refresh(id, why) {
      const answer = await write<AppRefreshResponse>((sqlite, now) => {
        const app = renewedApp(sqlite, id)
        const started = renewal?.start(sqlite, app, why, now)
        if (!started)
          return { value: { started: false, reason: 'Score can’t renew apps yet.' }, drafts: [] }
        return { value: started.answer, drafts: started.drafts }
      })
      if (answer.started) renewal?.dispatch()
      return answer
    },
    async tellRefreshes() {
      const now = db.read((sqlite) =>
        listApps(sqlite).map(({ id }) => [id, renewal?.problem(sqlite, id) ?? null] as const),
      )
      // One that is new here is told of only when something is wrong.
      const changed = now.filter(([id, problem]) => problem !== (toldOf.get(id) ?? null))
      if (changed.length > 0)
        await write((sqlite) => ({
          value: undefined,
          drafts: changed
            .filter(([id]) => !isDeletedApp(sqlite, id))
            .map(([id]) => upserted(sqlite, id)),
        }))
      toldOf = new Map(now)
    },
    remove: (id) =>
      write((sqlite, now) => {
        const data = { ...summaryOf(sqlite, id), deleted: true, updatedAt: now }
        const drafts = renewal?.deleted(sqlite, renewedApp(sqlite, id), true, now) ?? []
        deleteApp(sqlite, id, now)
        return { value: undefined, drafts: [{ type: 'app.upserted', data }, ...drafts] }
      }),
    async undelete(id) {
      await write((sqlite, now) => {
        if (!undeleteApp(sqlite, id, lostSince(Date.parse(now)), now))
          return { value: undefined, drafts: [] }
        const drafts = renewal?.deleted(sqlite, renewedApp(sqlite, id), false, now) ?? []
        return { value: undefined, drafts: [upserted(sqlite, id), ...drafts] }
      })
      return read(id)
    },
    // Not through the queue: an app may save every two seconds, nobody is told, and each entry there leaves a row.
    saveState: (id, state) => db.tx((sqlite) => saveState(sqlite, id, state)),
  }
}
