import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { sealer } from '../../src/auth/sealing.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate } from '../../src/db/index.ts'
import type { RunTool } from '../../src/runtimes/coding/unit-systemd-types.ts'
import { buildConnectorPrograms } from '../../src/start-server-connector-programs.ts'
import { dir, migrationDir, open } from '../db-helpers.ts'
import { realClock } from '../score/engine-helpers.ts'

// At its start Score ends what an earlier one left, and looks whether this computer can limit a program. The look has a unit
// of its own with such a name: ended by the clean-up, every program was refused for half a minute (RT.R3-11).

afterEach(() => vi.unstubAllEnvs())

test('the clean-up at the start doesn’t end the look at what this computer can limit', async () => {
  const units = new Set<string>()
  const ended: string[] = []
  const id = randomBytes(8).toString('hex')
  const never = new AbortController().signal
  const answer = (stdout: string, code = 0) => ({ code, stdout, stderr: '' })
  const runTool: RunTool = async (_file, args) => {
    const unit = args.find((arg) => arg.startsWith('--unit='))?.slice('--unit='.length)
    if (unit) {
      units.add(unit)
      await realClock.sleep(20, never)
      return units.delete(unit) ? answer(`${1024 ** 3}\n0\n256\n200000 100000\n`) : answer('', 137)
    }
    if (args.includes('list-units')) {
      return answer([...units].map((name) => `${name} loaded active running\n`).join(''))
    }
    ended.push(args.at(-1)!)
    units.delete(args.at(-1)!)
    return answer('')
  }
  vi.stubEnv('XDG_RUNTIME_DIR', dir)
  const db = open()
  migrate(db, migrationDir)
  const programs = buildConnectorPrograms({
    config: loadConfig({
      ...{ SCORE_MODE: 'live', SCORE_HOME: dir, SCORE_WORKSPACES: join(dir, 'work') },
      HERMES_HOME: join(dir, 'hermes'),
    }),
    ...{ db, clock: realClock, sealer: () => sealer(randomBytes(32)), madeUp: false, runTool },
    ...{ installationId: id, onChange: () => undefined },
    onError: (error) => {
      throw error
    },
  })
  await programs.cleanUp()
  await realClock.sleep(100, never)
  expect(ended).toEqual([])
  // A connector that isn't there: the look comes first, so its words would be here.
  await expect(programs.list('none')).rejects.toThrow('This connector is gone')
  await programs.close()
})
