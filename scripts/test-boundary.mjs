// The server's tests need no Hermes (RT.R7-9): whatever is outside `test/hermes/` refers to nothing in `src/hermes/` or
// `test/hermes/`, so the day that Hermes goes, only that folder goes with it. The files below look at both engines side by
// side, or compare Score's own rule with Hermes'.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { sources } from './engine-boundary.mjs'

/** Only shrinks: `{ file (relative to `apps/server/test/`), reason }`. */
export const BOTH_ENGINES = [
  // A server with both engines in it.
  { file: 'db-startup-helpers.ts', reason: 'the order of a start and a stop with Hermes beside' },
  {
    file: 'engines/direct-only-dispatch.property.test.ts',
    reason: 'agents of every engine take turns',
  },
  {
    file: 'engines/hermes-beside.ts',
    reason: 'agents of other engines beside one of Hermes, for the tests of who may do what',
  },
  {
    file: 'engines/hermes-guard.property.test.ts',
    reason: 'no call about a Score agent reaches Hermes',
  },
  { file: 'engines/own-work-helpers.ts', reason: 'one list of the tasks and jobs of both' },
  { file: 'http/own-work-helpers.ts', reason: 'one list of the tasks and jobs of both' },
  { file: 'http/own-work-lists.test.ts', reason: 'one list of the tasks and jobs of both' },
  { file: 'http/shared-browser.test.ts', reason: 'the shared browser of a Hermes agent stays' },
  { file: 'score-agents/score-agents-helpers.ts', reason: 'an agent moves from one to the other' },
  {
    file: 'score-agents/one-owner.property.test.ts',
    reason: 'an id has one owner, whichever engine makes it',
  },
  { file: 'desks/made-up-screen.ts', reason: 'the lease of a Hermes screen and of Score’s own' },
  // Hermes is stood in for, to prove that it isn't asked.
  { file: 'fake/hermes-records.property.test.ts', reason: 'fake mode makes no Hermes' },
  { file: 'score/join-processes.test.ts', reason: 'no `hermes` program is started' },
  // Score's own rule against the one of Hermes that it must agree with, or differ from.
  {
    file: 'domain/score-tasks/poller.property.test.ts',
    reason: 'Hermes’ poller leaves Score’s tasks alone',
  },
  { file: 'hub/lifecycles.invariants.test.ts', reason: 'the states of a tool call' },
  { file: 'score/gate-rules.test.ts', reason: 'the commands that always ask' },
]
export const MAX_BOTH = 16

/** Any quoted relative path: an import, `import()`, `vi.mock`, `vi.importActual` or `new URL`. */
const RELATIVE = /['"`](\.\.?\/[^'"`\n]*)['"`]/g

const posix = (path) => path.split(sep).join('/')
const within = (path, dir) => path === dir || path.startsWith(dir + sep)

export function checkTestBoundary(root = process.cwd(), allowed = BOTH_ENGINES, max = MAX_BOTH) {
  const tests = join(root, 'apps/server/test')
  if (!existsSync(tests)) return []
  const own = join(tests, 'hermes')
  const hermes = [join(root, 'apps/server/src/hermes'), own]
  const errors = []
  const used = new Set()
  for (const path of sources(tests)) {
    if (within(path, own)) continue
    const rel = posix(relative(tests, path))
    for (const [, spec] of readFileSync(path, 'utf8').matchAll(RELATIVE)) {
      const target = resolve(dirname(path), spec)
      if (!hermes.some((folder) => within(target, folder))) continue
      const entry = allowed.find(({ file }) => file === rel)
      if (entry) used.add(entry)
      else
        errors.push(
          `apps/server/test/${rel} refers to ${spec}: a test that needs Hermes belongs in apps/server/test/hermes/.`,
        )
    }
  }
  for (const entry of allowed) {
    if (!used.has(entry))
      errors.push(`${entry.file} needs no Hermes any more: remove it from BOTH_ENGINES.`)
    if (!entry.reason) errors.push(`${entry.file} needs a reason in BOTH_ENGINES.`)
  }
  if (allowed.length > max) errors.push(`BOTH_ENGINES grew past ${max}: it only shrinks.`)
  return [...new Set(errors)]
}
