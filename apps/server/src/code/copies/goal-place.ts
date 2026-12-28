import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { ORCH_CHECK_LIMITS } from '@score/contract'
import type { GoalHome, GoalPlace, MadePlace, WorkChat } from '../../domain/goals/work/place.ts'
import { splitCommand } from '../../domain/orchestration/check-command.ts'
import { HttpError } from '../../errors.ts'
import type { CheckSpawner } from '../../runtimes/check/spawn-check.ts'
import { folderKey } from '../../workspace/agent-workspace.ts'
import { WorkspaceAccess } from '../../workspace/workspace-access.ts'
import type { GitFolder } from '../git/git-run.ts'
import { above, bringAbove } from './above.ts'
import { BRING_MAX, bringable, bringAlong, readFrom } from './bring-along.ts'
import type { CopyGit } from './copy-git.ts'
import { hasKeys } from './keys-in.ts'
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
): Promise<{ met: boolean; note: string }> {
  const split = splitCommand(command)
  if (!split.ok) return { met: false, note: split.reason }
  const started = await spawn({
    ...{ argv: split.argv, cwd, keepBytes: KEPT_BYTES },
    timeoutMs: ORCH_CHECK_LIMITS.maxTimeoutSec * 1000,
  })
  if ('refused' in started) return { met: false, note: started.refused }
  const stop = () => started.stop()
  if (signal.aborted) stop()
  signal.addEventListener('abort', stop, { once: true })
  const { exitCode, timedOut, output } = await started.done
  signal.removeEventListener('abort', stop)
  if (exitCode === 0 && !timedOut) return { met: true, note: '' }
  if (timedOut) return { met: false, note: 'It took more than an hour, so Score stopped it.' }
  const code = exitCode === null ? 'It didn’t run to its end' : `It ended with ${exitCode}`
  const last = lastLine(output)
  return { met: false, note: last ? `${code}: ${last}` : `${code}.` }
}

const keysNote = (names: readonly string[]) =>
  names.length === 0
    ? []
    : [
        `${names.join(', ')} ${names.length === 1 ? 'seems to have a key or token in it, so it doesn’t' : 'seem to have keys or tokens in them, so they don’t'} come along.`,
      ]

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
    if (text !== null && hasKeys(name, text.toString())) keyed.push(name)
    else names.push(name)
  }
  return { up, names, more, keyed }
}

export function createGoalPlace(deps: {
  copies: Pick<WorkCopies, 'look' | 'startJob'>
  git: Pick<CopyGit, 'save'>
  spawn: CheckSpawner
  home?: GoalHome
}): GoalPlace {
  const { copies, git, spawn, home } = deps
  const folderOf = ({ agentId }: WorkChat, { root }: MadePlace): GitFolder => {
    if (root === null) throw new Error('This goal has no copy.')
    return { ref: `agent:${agentId}`, root, key: folderKey(root) }
  }
  return {
    ...(home && { home }),
    async look(chat) {
      const look = await copies.look(chat)
      const { up, names, more, keyed } = await offerOf(look)
      const notes = [...look.notes, ...(up.note === null ? [] : [up.note]), ...keysNote(keyed)]
      return { notes, leftOut: names, leftOutMore: more }
    },
    async make(chat, bring) {
      const look = await copies.look(chat)
      const { up, names } = await offerOf(look)
      const { copy, note } = await copies.startJob(chat, {
        seen: look,
        levels: up.levels,
        aside: true,
      })
      const { root, branch, base } = copy
      const offered = new Set(names)
      const wanted = bring.filter((name) => offered.has(name))
      const missed = [
        ...bring.filter((name) => !offered.has(name)),
        ...(await bringAbove(look.source, root, wanted.filter(path.isAbsolute))),
        ...(await bringAlong(
          look.source,
          root,
          wanted.filter((name) => !path.isAbsolute(name)),
        )),
      ]
      const said = missed.length ? `These files couldn’t come along: ${missed.join(', ')}.` : null
      return { root, branch, base, note: [note, said].filter(Boolean).join(' ') || null }
    },
    async save(chat, at, message) {
      const { branch, base } = at
      if (branch === null || base === null)
        throw new HttpError(409, 'conflict', 'This goal’s copy has no branch.')
      return git.save(folderOf(chat, at), { branch, base, message })
    },
    run: (chat, at, command, signal) => runLine(spawn, folderOf(chat, at).root, command, signal),
  }
}
