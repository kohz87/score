import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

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

/** `path` must not be there yet. */
export function makeProject(path: string): Project {
  mkdirSync(path)
  const root = realpathSync(path)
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

/** Claude Code keeps the chats of a folder under this name. */
const recordName = (folder: string) => folder.replace(/[^A-Za-z0-9]/g, '-')

/** What Claude Code itself keeps of the chats in the made-up project. Taken away by its exact names and no other. */
export class SessionRecords {
  private readonly names = new Set<string>()
  /** It was there before, so it may be the person's. */
  readonly foreign: boolean

  constructor(
    /** `projects` in the folder of Claude Code. */
    private readonly projects: string,
    private readonly folder: string,
  ) {
    const name = recordName(folder)
    this.foreign = existsSync(join(projects, name))
    if (!this.foreign) this.names.add(name)
  }

  /** An agent of its own had a copy of the project. */
  copy(id: string): void {
    if (/^[\w-]+$/.test(id))
      this.names.add(recordName(join(this.folder, '.claude', 'worktrees', `agent-${id}`)))
  }

  remove(): void {
    for (const name of this.names)
      rmSync(join(this.projects, name), { recursive: true, force: true })
  }
}
