import { stripVTControlCharacters } from 'node:util'
import { ORCH_CHECK_LIMITS } from '@score/contract'
import type { GoalPlace, MadePlace, WorkChat } from '../../domain/goals/work/place.ts'
import { splitCommand } from '../../domain/orchestration/check-command.ts'
import { HttpError } from '../../errors.ts'
import type { CheckSpawner } from '../../runtimes/check/spawn-check.ts'
import { folderKey } from '../../workspace/agent-workspace.ts'
import type { GitFolder } from '../git/git-run.ts'
import { bringable, bringAlong } from './bring-along.ts'
import type { CopyGit } from './copy-git.ts'
import type { WorkCopies } from './work-copies.ts'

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

export function createGoalPlace(deps: {
  copies: Pick<WorkCopies, 'look' | 'startJob'>
  git: Pick<CopyGit, 'save'>
  spawn: CheckSpawner
}): GoalPlace {
  const { copies, git, spawn } = deps
  const folderOf = ({ agentId }: WorkChat, { root }: MadePlace): GitFolder => {
    if (root === null) throw new Error('This goal has no copy.')
    return { ref: `agent:${agentId}`, root, key: folderKey(root) }
  }
  return {
    async look(chat) {
      const look = await copies.look(chat)
      return { notes: look.notes, leftOut: bringable(look), leftOutMore: look.leftOutMore }
    },
    async make(chat, bring) {
      const look = await copies.look(chat)
      const { copy, note } = await copies.startJob(chat, { seen: look })
      const { root, branch, base } = copy
      const offered = new Set(bringable(look))
      const wanted = bring.filter((name) => offered.has(name))
      const missed = [
        ...bring.filter((name) => !offered.has(name)),
        ...(await bringAlong(look.source, root, wanted)),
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
