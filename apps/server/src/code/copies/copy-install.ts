import { ORCH_CHECK_LIMITS } from '@score/contract'
import { splitCommand } from '../../domain/orchestration/check-command.ts'
import {
  CHECK_OUTPUT_BYTES,
  CHECK_STORED_BYTES,
  tailBytes,
} from '../../domain/orchestration/checks.ts'
import { HttpError } from '../../errors.ts'
import { redact } from '../../redact.ts'
import type { CheckProcess, CheckSpawner } from '../../runtimes/check/spawn-check.ts'
import type { CopyRow, CopyStore, InstallEnd } from './copy-store.ts'

// Installing a project's packages in its copy (decision 239): with the command that the person wrote, by the program that also
// runs a job's checks. It has all the person's rights, as a check has.

export interface CopyInstall {
  /** To its stored end. */
  run(copy: CopyRow): Promise<InstallEnd>
  runs(id: string): boolean
  close(): void
}

export const NO_INSTALL =
  'Nobody has said how this project’s packages are installed, and Score doesn’t guess it. Set the command first.'

/** As it is stored; refuses what only a shell would understand. */
export function checkedCommand(line: string): string {
  const split = splitCommand(line)
  if (!split.ok) throw new HttpError(400, 'bad_request', split.reason)
  return line.trim()
}

export function createCopyInstall(deps: { store: CopyStore; spawn: CheckSpawner }): CopyInstall {
  const { store, spawn } = deps
  /** Null: it is just being started. */
  const running = new Map<string, CheckProcess | null>()
  let closing = false

  async function end(copy: CopyRow, line: string): Promise<InstallEnd> {
    const refused = (output: string): InstallEnd => ({ state: 'refused', code: null, output })
    const split = splitCommand(line)
    if (!split.ok) return refused(split.reason)
    const started = await spawn({
      ...{ argv: split.argv, cwd: copy.root, keepBytes: CHECK_OUTPUT_BYTES },
      timeoutMs: ORCH_CHECK_LIMITS.maxTimeoutSec * 1000,
    })
    if ('refused' in started) return refused(started.refused)
    running.set(copy.id, started)
    if (closing) started.stop(true)
    const { timedOut, stopped, exitCode, output } = await started.done
    return {
      state: timedOut ? 'timed_out' : stopped ? 'stopped' : exitCode === 0 ? 'passed' : 'failed',
      code: exitCode,
      // Without keys before it is cut: half a key is not known as one.
      output: tailBytes(redact(output), CHECK_STORED_BYTES),
    }
  }
  return {
    runs: (id) => running.has(id),
    async run(copy) {
      const line = store.installOf(copy.source)
      if (line === null) throw new HttpError(409, 'conflict', NO_INSTALL)
      running.set(copy.id, null)
      try {
        store.installing(copy.id)
        const ended = await end(copy, line).catch((error: unknown): InstallEnd => {
          store.installed(copy.id, { state: 'stopped', code: null, output: '' })
          throw error
        })
        store.installed(copy.id, ended)
        return ended
      } finally {
        running.delete(copy.id)
      }
    },
    close() {
      closing = true
      for (const one of running.values()) one?.stop(true)
    },
  }
}
