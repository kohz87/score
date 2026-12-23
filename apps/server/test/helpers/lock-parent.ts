// A harmless stand-in for Score for runtimes/turn-lock-turns.test.ts: starts one made-up program inside the real lock
// through spawnCli, then waits to be killed. Run with Node's type stripping.
import { lockTurn } from '../../src/runtimes/coding/turn-lock.ts'
import { spawnCli } from '../../src/runtimes/coding/process.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'

const [scoreHome, person, workspace, script] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
]
const locked = await lockTurn({
  ...{ agentId: 'agy1', permission: 'read-only', workspace, scoreHome, person },
  program: { file: process.execPath, args: [script, 'antigravity'] },
  policy: defaultRootPolicy([scoreHome]),
})
const wrapped = locked.ok ? locked.wrap(['-p', 'x']) : locked
if (!wrapped.ok) throw new Error(wrapped.message)
spawnCli({
  ...wrapped.command,
  stdin: '',
  parser: { parse: () => [], stats: { unknown: 0, malformed: 0 } },
  onEvent: async () => undefined,
})
setInterval(() => {}, 1000)
