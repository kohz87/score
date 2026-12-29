import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { ORCH_CHECK_LIMITS, type GoalGit } from '@score/contract'
import type {
  Brought,
  GoalGitPlace,
  GoalHome,
  GoalPlace,
  MadePlace,
  SavedPlace,
  WorkChat,
} from '../../domain/goals/work/place.ts'
import { splitCommand } from '../../domain/orchestration/check-command.ts'
import { HttpError } from '../../errors.ts'
import type { CheckSpawner } from '../../runtimes/check/spawn-check.ts'
import { folderKey } from '../../workspace/agent-workspace.ts'
import { diskShortOf } from '../../work-apps/disk-watch.ts'
import { WorkspaceAccess } from '../../workspace/workspace-access.ts'
import type { GitFolder } from '../git/git-run.ts'
import { above, bringAbove } from './above.ts'
import { BRING_MAX, bringable, bringAlong, readFrom, takeAway } from './bring-along.ts'
import { folded, nameInCopy } from './brought.ts'
import type { CopyGit, Named } from './copy-git.ts'
import type { CopyStore } from './copy-store.ts'
import { gitWords, NO_MAIN } from './copy-words.ts'
import { mayHoldKeys } from './keys-in.ts'
import { lockState, packagesBefore, sizeWords } from './packages.ts'
import type { ProjectLook, WorkCopies } from './work-copies.ts'

// The place of a goal is the copy of its chat (decisions 239 and 241): one job of it, on a branch of its own.

const KEPT_BYTES = 20_000

/** The last line with words in it says most of what went wrong. */
const lastLine = (output: string): string =>
  stripVTControlCharacters(output)
    .split('\n')
    .map((line) => line.trim())
    .findLast(Boolean) ?? ''

async function runLine(
  spawn: CheckSpawner,
  cwd: string,
  command: string,
  signal: AbortSignal,
  minutes = ORCH_CHECK_LIMITS.maxTimeoutSec / 60,
): Promise<{ met: boolean; note: string; late?: boolean }> {
  const split = splitCommand(command)
  if (!split.ok) return { met: false, note: split.reason }
  const started = await spawn({
    ...{ argv: split.argv, cwd, keepBytes: KEPT_BYTES },
    timeoutMs: minutes * 60_000,
  })
  if ('refused' in started) return { met: false, note: started.refused }
  const stop = () => started.stop()
  if (signal.aborted) stop()
  signal.addEventListener('abort', stop, { once: true })
  const { exitCode, timedOut, output } = await started.done
  signal.removeEventListener('abort', stop)
  if (exitCode === 0 && !timedOut) return { met: true, note: '' }
  if (timedOut) {
    const time = minutes === 60 ? 'an hour' : `${minutes} minutes`
    return { met: false, note: `It took more than ${time}, so Score stopped it.`, late: true }
  }
  const code = exitCode === null ? 'It didn’t run to its end' : `It ended with ${exitCode}`
  const last = lastLine(output)
  return { met: false, note: last ? `${code}: ${last}` : `${code}.` }
}

/** What the person can tick: whole paths above the project, and names in it. */
async function offerOf(look: ProjectLook) {
  const up = await above(look.source, look.leftOut)
  const all = [...up.files, ...bringable(look)]
  const more = look.leftOutMore || up.more || all.length > BRING_MAX
  const names: string[] = []
  const keyed: string[] = []
  for (const name of all.slice(0, BRING_MAX)) {
    const [folder, inIt] = path.isAbsolute(name)
      ? [path.dirname(name), path.basename(name)]
      : [look.source, name]
    // One that can't be read is told of when it is wanted.
    const text = await readFrom(new WorkspaceAccess(folder, []), inIt).catch(() => null)
    if (text !== null && mayHoldKeys(name, text.toString())) keyed.push(name)
    else names.push(name)
  }
  return { up, names, more, keyed }
}

const NOT_LISTED = 'Score couldn’t look which other files of the project the copy won’t have.'
const conflict = (message: string) => new HttpError(409, 'conflict', message)

export function createGoalPlace(deps: {
  copies: Pick<
    WorkCopies,
    'look' | 'startJob' | 'keepChanged' | 'bringPackages' | 'setAside' | 'lost' | 'remove'
  >
  store: Pick<CopyStore, 'at' | 'remember' | 'neverIn' | 'free'>
  git: Pick<CopyGit, 'save' | 'stays'>
  spawn: CheckSpawner
  /** Why a command that the person allowed can't run in this folder as it is now; null: it can. */
  refused(command: string, folder: string): string | null
  home?: GoalHome
  /** Free bytes where this copy is, or without one where copies are made. */
  free?: (copy: string | null) => Promise<number>
  /** Whether the folder has Git, and how it gets it (decision 258). */
  setup?: GoalGitPlace
}): GoalPlace {
  const { copies, store, git, spawn, home, setup, free } = deps
  const folderOf = ({ agentId }: WorkChat, { root }: MadePlace): GitFolder => {
    if (root === null) throw new Error('This goal has no copy.')
    return { ref: `agent:${agentId}`, root, key: folderKey(root) }
  }
  const sourceOf = ({ root }: MadePlace): string => {
    const source = root === null ? undefined : store.at(root)?.source
    if (source === undefined) throw conflict('This goal’s copy is gone.')
    return source
  }
  const save = async (
    chat: WorkChat,
    at: MadePlace,
    message: string | null,
  ): Promise<SavedPlace> => {
    const { branch, base } = at
    if (branch === null || base === null) throw conflict('This goal’s copy has no branch.')
    const never = store.neverIn(sourceOf(at))
    const saved = await git.save(folderOf(chat, at), { branch, base, message, never })
    // Those that this goal brought are no other files, whatever is in them now, and the person knows that they stay out.
    const own = (at.brought ?? []).map(({ place }) => folded(place))
    const isOwn = ({ path: name }: Named) =>
      own.some((one) => folded(name) === one || folded(name).startsWith(`${one}/`))
    const told = (one: Named) => ({ path: one.path, canSave: one.isFree && !isOwn(one) })
    return {
      ...saved,
      notSaved: saved.notSaved.filter((one) => !isOwn(one)).map(told),
      held: saved.held.map(told),
    }
  }
  const idAt = (root: string): string => {
    const row = store.at(root)
    // The one that the chat works in now goes nowhere from here.
    if (row?.set_aside_at == null) throw conflict('This copy isn’t kept as an old one.')
    return row.id
  }
  return {
    ...(home && { home }),
    ...(setup && { git: setup }),
    async look(chat) {
      const state = (await setup?.stateOf(chat)) ?? { state: 'ready' }
      const cant = (git: GoalGit) => ({ notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [], git }) // prettier-ignore
      if (gitWords(state) !== null) return cant(state)
      const look = await copies.look(chat).catch((error: unknown) => {
        // Only Git knows its branches, and Start would pause over it.
        if (error instanceof HttpError && error.message === NO_MAIN) return null
        throw error
      })
      if (look === null) return cant({ state: 'cant', why: NO_MAIN })
      const { up, names, more, keyed } = await offerOf(look)
      const root = look.copy?.root ?? null
      const packages = await packagesBefore(look.source, root)
      // By name only, so that nobody wonders where the uploads are.
      const project = {
        ref: `agent:${chat.agentId}`,
        root: look.source,
        key: folderKey(look.source),
      } as const
      const others = await git.stays(project, [...names, ...keyed].filter((name) => !path.isAbsolute(name))).catch(() => null) // prettier-ignore
      // Without an answer nothing is said of it.
      const lowDisk = diskShortOf((await free?.(root).catch(() => null)) ?? Infinity)
      const notes = [...look.notes, up.note, packages, others ? null : NOT_LISTED].filter((note) => note !== null) // prettier-ignore
      return {
        ...{ notes, leftOut: names, leftOutMore: more || others?.more === true },
        ...{ mayHoldKeys: keyed, git: state, lowDisk, ...(others && { stays: others.places }) },
      }
    },
    async make(chat, bring, { withKeys = [], before = [] } = {}) {
      const missing = setup ? gitWords(await setup.stateOf(chat)) : null
      if (missing !== null) throw conflict(missing)
      const look = await copies.look(chat)
      // Before the new branch, which may have a file of the same name.
      const old = before.find(({ root }) => root === look.copy?.root)
      const theirs = (old?.brought ?? []).flatMap(({ place }) => nameInCopy(place) ?? [])
      const wantedIn = [...bring, ...withKeys].filter((name) => !path.isAbsolute(name))
      // Nothing that is taken away or put in place anew is lost (decision 259).
      const aside =
        look.copy && (await copies.keepChanged(look.copy.id, { theirs, wanted: wantedIn }))
      const stayed = old ? await takeAway(old.root, theirs) : []
      const { up, names, keyed } = await offerOf(look)
      const { copy, note } = await copies.startJob(chat, {
        seen: look,
        levels: up.levels,
        aside: true,
      })
      const { root, branch, base } = copy
      const evenKeys = new Set(withKeys)
      const all = [...new Set([...bring, ...withKeys])]
      const wanted = all.filter((name) => names.includes(name) || (evenKeys.has(name) && keyed.includes(name))) // prettier-ignore
      const isIn = (name: string) => !path.isAbsolute(name)
      const remember = (one: Brought) => store.remember(look.source, one)
      const beside = await bringAbove(look.source, root, wanted.filter(path.isAbsolute), remember, evenKeys) // prettier-ignore
      const inside = await bringAlong(look.source, root, wanted.filter(isIn), remember, evenKeys) // prettier-ignore
      const missed = [
        ...all.filter((name) => !wanted.includes(name)),
        ...beside.missed,
        ...inside.missed,
      ]
      const said = missed.length ? `These files couldn’t come along: ${missed.join(', ')}.` : null
      const still = stayed.length ? `These files are still there from an earlier goal: ${stayed.join(', ')}.` : null // prettier-ignore
      return {
        ...{
          root,
          branch,
          base,
          note: [note, aside, said, still].filter(Boolean).join(' ') || null,
        },
        // One that couldn't go is tried again before the next goal.
        brought: [
          ...beside.brought,
          ...inside.brought,
          ...(old?.brought ?? []).filter(({ place }) => stayed.includes(place)),
        ],
      }
    },
    save,
    async saveName(chat, at, name, message) {
      const source = sourceOf(at)
      const look = await save(chat, at, null)
      if (!store.neverIn(source).freed.includes(folded(name))) {
        const found = [...(look.notSaved ?? []), ...(look.held ?? [])].find(
          (one) => one.path === name,
        )
        if (!found)
          throw conflict('That file has changed or is gone, so nothing was done. Look again.')
        if (!found.canSave) throw conflict('This is the file that was brought along, or has its text. It is never saved.') // prettier-ignore
        if (message !== null && look.commit === null) throw conflict(look.trouble ?? 'Nothing can be saved in this copy now.') // prettier-ignore
        store.free(source, name)
      }
      return { saved: await save(chat, at, message), before: look.commit }
    },
    async packages(at, way) {
      if (at.root === null) return null
      const end = await copies.bringPackages(at.root, way)
      if ('why' in end) return end.why && `No installed packages: ${end.why}`
      const without = end.links === 0 ? '' : ` Without ${end.links} ${end.links === 1 ? 'link' : 'links'} to other folders of yours.` // prettier-ignore
      return `Installed packages: ${sizeWords(end.copied)}, copied once.${without}`
    },
    locks: async ({ root }) => (root === null ? '' : lockState(root)),
    startClean: (root) => copies.setAside(root),
    oldCopy: {
      lost: async (root) => copies.lost(idAt(root)),
      remove: async (root, seen) => copies.remove(idAt(root), { evenWork: seen }),
    },
    run(chat, at, command, signal, minutes) {
      const { root } = folderOf(chat, at)
      // As the copy's own package.json is now: an agent may have changed the script since the person allowed the command.
      const refused = deps.refused(command, root)
      if (refused !== null) return Promise.resolve({ met: false, note: `Not run. ${refused}` })
      return runLine(spawn, root, command, signal, minutes)
    },
  }
}
