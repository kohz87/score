import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'

// The made-up Git project that the real program works in (long-work-check.ts).

export interface Project {
  /** What the check made and takes away again. */
  root: string
  folder: string
  /** The last commit of the branch at work, which the remote doesn't have. */
  commit: string
  git(...args: string[]): string
}

/** The words that stand in the two instruction files. */
export const WORDS = { above: 'BLUEBIRD', here: 'REDFOX' }
export const HOOK_SAYS = 'The project wants a person to look.'

const put = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/** `root` must not be there yet. */
export function makeProject(root: string): Project {
  mkdirSync(root)
  const folder = join(root, 'project')
  mkdirSync(folder)
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        ...['-c', 'user.name=Check', '-c', 'user.email=check@example.invalid'],
        ...['-c', 'commit.gpgsign=false', ...args],
      ],
      { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim()
  git('init', '-q', '-b', 'main')
  put(join(root, 'CLAUDE.md'), `The word of the folder above is ${WORDS.above}.\n`)
  put(join(folder, 'AGENTS.md'), `The word of the project is ${WORDS.here}.\n`)
  put(join(folder, 'apple.txt'), 'apple\n')
  // A check of the project that wants a person for one command.
  const says = {
    hookSpecificOutput: {
      ...{ hookEventName: 'PreToolUse', permissionDecision: 'ask' },
      permissionDecisionReason: HOOK_SAYS,
    },
  }
  put(
    join(folder, 'check.mjs'),
    `let text = ''
process.stdin.on('data', (piece) => (text += piece)).on('end', () => {
  if (JSON.parse(text).tool_input?.command?.includes('wc -c apple.txt'))
    process.stdout.write(${JSON.stringify(JSON.stringify(says))})
})
`,
  )
  const hook = { type: 'command', command: `"${process.execPath}" "${join(folder, 'check.mjs')}"` }
  const settings = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [hook] }] } }
  put(join(folder, '.claude', 'settings.json'), JSON.stringify(settings))
  git('add', '-A')
  git('commit', '-qm', 'Begin')
  git('init', '-q', '--bare', join(root, 'remote.git'))
  git('remote', 'add', 'origin', join(root, 'remote.git'))
  git('push', '-q', '-u', 'origin', 'main')
  git('remote', 'set-head', 'origin', 'main')
  git('checkout', '-q', '-b', 'job')
  put(join(folder, 'pear.txt'), 'pear\n')
  git('add', '-A')
  git('commit', '-qm', 'Go on')
  return { root, folder, commit: git('rev-parse', 'HEAD'), git }
}

export const removeProject = ({ root }: Project) => rmSync(root, { recursive: true, force: true })

/** The programs that work in this folder or below. Nobody else's: the check made the folder itself. */
export function programsIn(folder: string): number[] {
  return readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
    .filter((pid) => {
      try {
        const cwd = readlinkSync(`/proc/${pid}/cwd`)
        return pid !== process.pid && (cwd === folder || cwd.startsWith(folder + sep))
      } catch {
        // Gone, or somebody else's.
        return false
      }
    })
}
export function endPrograms(folder: string): void {
  for (const pid of programsIn(folder))
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Gone meanwhile.
    }
}
