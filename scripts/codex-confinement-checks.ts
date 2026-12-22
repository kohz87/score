// The owner's three checks before Codex may run in Score's sandbox (RT.R2-11 part B, RT-runtime 5.3).
//   pnpm codex:confinement sandbox | session | git [--free]
// Made-up folders only. The login folder is shown to Codex and never opened here. --free leaves out what starts Codex.
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from '../apps/server/src/config.ts'
import { locatorForMode } from '../apps/server/src/runtimes/coding/cli.ts'
import { codexDriver } from '../apps/server/src/runtimes/coding/codex-driver.ts'
import { findBwrap } from '../apps/server/src/runtimes/confine/find-bwrap.ts'
import { forbiddenForms } from '../apps/server/src/workspace/policy.ts'
import { rootPolicyFor } from '../apps/server/src/workspace/root-policy.ts'
import { git, sandbox, session } from './codex-confinement/checks.ts'

const CHECKS = { sandbox, session, git }
const [name = '', ...options] = process.argv.slice(2)
const say = (line: string) => console.log(line)

if (!Object.hasOwn(CHECKS, name) || options.some((option) => option !== '--free')) {
  say(`Which check? One of:
  sandbox  Codex's own sandbox starts inside Score's. One short Codex turn.
  session  Sign-in, resume, Stop and a tool server. Five short Codex turns.
  git      Git in a linked worktree. Starts no Codex.
Add --free to leave out every step that starts Codex.`)
  process.exit(2)
}

try {
  const bwrap = findBwrap()
  if (!bwrap.ok) throw new Error(bwrap.reason)
  const named = process.env.CODEX_HOME || join(homedir(), '.codex')
  const login = existsSync(named) ? realpathSync(named) : named
  const forbidden = await forbiddenForms(rootPolicyFor(loadConfig(process.env)))
  const locator = locatorForMode('live', process.env)
  const { passed, why } = await CHECKS[name as keyof typeof CHECKS]({
    bwrap: bwrap.path,
    codex: () => {
      const command = locator.nativeCommand(codexDriver)
      if (!command.ok) throw new Error(command.message)
      return command
    },
    login,
    home: homedir(),
    env: locator.childEnv(),
    forbidden: forbidden.filter((path) => path !== login && path !== named),
    say,
    free: options.includes('--free'),
  })
  say(`\n${passed === null ? 'NOT DECIDED' : passed ? 'PASSED' : 'FAILED'}: ${why}`)
  process.exitCode = passed ? 0 : passed === null ? 3 : 1
} catch (error) {
  say(`\nFAILED: the check couldn’t run. ${error instanceof Error ? error.message : ''}`)
  process.exitCode = 1
}
