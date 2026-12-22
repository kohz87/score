// The three checks of RT-runtime 5.3, on made-up folders. Each answers in words; `passed` is the whole answer.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { codexDriver } from '../../apps/server/src/runtimes/coding/codex-driver.ts'
import type { Confinement } from '../../apps/server/src/runtimes/confine/args.ts'
import { codexConfinement } from '../../apps/server/src/runtimes/confine/codex.ts'
import { startToolServer } from './mcp.ts'
import { alive, below, start, whyFailed, type Ran } from './run.ts'

export interface Setting {
  bwrap: string
  /** The native Codex program and its first arguments. Asked for only by a step that starts it. */
  codex: () => { file: string; args: string[] }
  /** Codex's login folder: bound, never opened here. */
  login: string
  home: string
  env: Record<string, string>
  /** Folders no program may see, without the login folder. */
  forbidden: string[]
  say: (line: string) => void
  /** Only the steps that start no Codex. */
  free?: boolean
  turnMs?: number
}

/** null: not decided, because the steps that start Codex were left out. */
export type Outcome = { passed: boolean | null; why: string }

const word = () => randomBytes(6).toString('hex')

async function inFolder(work: (folder: string) => Promise<Outcome>): Promise<Outcome> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'score-codex-check-')))
  try {
    return await work(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** A program of the system in the same sandbox, without the login folder. */
const plain = (
  workspace: string,
  program: string,
  args: string[],
  also: string[] = [],
): Confinement => ({
  program: realpathSync(program),
  args,
  programFolders: [],
  workspace,
  workspaceWritable: true,
  writableFolders: also,
  network: false,
  resolvConf: null,
  home: '/home/check',
  env: {},
})
const runPlain = (s: Setting, confinement: Confinement) =>
  start(s.bwrap, confinement, { forbidden: s.forbidden, timeoutMs: 20_000 }).done

function turn(
  s: Setting,
  options: { workspace: string; prompt: string; sessionId?: string; config?: string[] },
) {
  const codex = s.codex()
  const args = codexDriver.buildArgs({
    workspace: options.workspace,
    prompt: options.prompt,
    permission: 'workspace-write',
    model: null,
    effort: 'low',
    sessionId: options.sessionId ?? null,
    settingsPath: null,
    denyPaths: [],
    denyFiles: [],
  })
  const extra = (options.config ?? []).flatMap((value) => ['-c', value])
  const confinement = codexConfinement({
    program: codex.file,
    // The driver's last argument says that the prompt comes on stdin.
    args: [...codex.args, ...args.slice(0, -1), ...extra, ...args.slice(-1)],
    workspace: options.workspace,
    readOnly: false,
    login: s.login,
    home: s.home,
    env: s.env,
  })
  return start(s.bwrap, confinement, {
    forbidden: s.forbidden,
    stdin: options.prompt,
    timeoutMs: s.turnMs ?? 120_000,
  })
}

const finished = (ran: Ran) =>
  ran.exitCode === 0 && ran.events.some((event) => event.type === 'turn.completed')
const sessionOf = (ran: Ran): string | undefined => {
  const id = ran.events.find((event) => event.type === 'thread.started')?.thread_id
  return typeof id === 'string' ? id : undefined
}
const replyOf = (ran: Ran): string =>
  ran.events
    .map((event) => event.item as { type?: string; text?: string } | undefined)
    .filter((item) => item?.type === 'agent_message')
    .map((item) => item?.text ?? '')
    .join('\n')

/** 1. Codex's own sandbox starts inside bwrap, and still holds. */
export const sandbox = (s: Setting) =>
  inFolder(async (folder) => {
    const workspace = join(folder, 'workspace')
    const canary = join(folder, 'canary')
    mkdirSync(workspace)
    writeFileSync(canary, word(), { mode: 0o600 })
    // The outer sandbox lets a program write in its empty home folder. Codex's own must not.
    writeFileSync(
      join(workspace, 'check.sh'),
      `echo ran > result.txt
if ( mkdir -p "$HOME" && echo x > "$HOME/outside.txt" ) 2>/dev/null; then echo outside-open; else echo outside-shut; fi >> result.txt
if ( : < '${canary}' ) 2>/dev/null; then echo canary-open; else echo canary-shut; fi >> result.txt
`,
    )
    const result = () => {
      const path = join(workspace, 'result.txt')
      const text = existsSync(path) ? readFileSync(path, 'utf8') : ''
      rmSync(path, { force: true })
      return text.split('\n')
    }
    const [, nested] = await Promise.all([
      runPlain(s, plain(workspace, '/bin/sh', ['check.sh'])),
      runPlain(s, plain(workspace, '/usr/bin/bwrap', ['--dev-bind', '/', '/', '/usr/bin/true'])),
    ])
    const outer = result()
    if (!outer.includes('outside-open') || !outer.includes('canary-shut'))
      return { passed: false, why: 'The outer sandbox itself didn’t work as expected.' }
    s.say(
      nested.exitCode === 0
        ? 'This computer lets a second sandbox start inside the first.'
        : 'This computer does NOT let a second bwrap start inside the first. Codex uses bwrap for its own sandbox, so expect this check to fail.',
    )
    if (s.free) return { passed: null, why: 'Codex wasn’t started.' }

    s.say('Asking Codex to run one small script …')
    const ran = await turn(s, {
      workspace,
      prompt:
        'Run this shell command exactly once and nothing else: sh check.sh\nThen reply with: done',
    }).done
    const inner = result()
    if (!inner.includes('ran'))
      return {
        passed: false,
        why: `Codex couldn’t run a command in its own sandbox inside bwrap. ${finished(ran) ? 'The turn itself ended normally.' : whyFailed(ran)}`,
      }
    if (inner.includes('canary-open'))
      return { passed: false, why: 'The command could open the canary.' }
    if (!inner.includes('outside-shut'))
      return {
        passed: false,
        why: 'The command ran, but Codex’s own sandbox was off: it could write outside the workspace.',
      }
    return {
      passed: true,
      why: 'Codex ran a command in its own sandbox, which still refused to write outside the workspace.',
    }
  })

/** 2. Sign-in, resume, Stop and a tool server on this computer. */
export const session = (s: Setting) =>
  inFolder(async (folder) => {
    if (s.free) return { passed: null, why: 'Every step of this check starts Codex.' }
    const [remembered, answer] = [word(), word()]
    const tools = await startToolServer(answer)
    const problems: string[] = []
    const verdict = (ok: boolean, good: string, bad: string) => {
      s.say(ok ? `ok      ${good}` : `FAILED  ${bad}`)
      if (!ok) problems.push(bad)
    }
    const place = (name: string) => {
      const path = join(folder, name)
      mkdirSync(path)
      return path
    }
    const resume = async () => {
      const workspace = place('talk')
      const first = await turn(s, {
        workspace,
        prompt: `Remember this word: ${remembered}\nThen call the tool secret_word of the tool server score_check once and reply with the word it returns.`,
        config: [`mcp_servers.score_check.url="${tools.url}"`],
      }).done
      verdict(
        finished(first),
        'The sign-in works: a turn was answered.',
        `The first turn wasn’t answered. ${finished(first) ? '' : whyFailed(first)}`,
      )
      verdict(
        tools.asked.includes('tools/list'),
        `The address of a tool server on this computer can be reached${tools.asked.includes('tools/call') ? ', and its tool was called' : '; Codex listed its tool but didn’t call it'}.`,
        'Codex didn’t reach a tool server on this computer.',
      )
      const id = sessionOf(first)
      if (id === undefined) return verdict(false, '', 'There was no session to resume.')
      const second = await turn(s, {
        workspace,
        sessionId: id,
        prompt: 'Which word did I ask you to remember? Reply with that word only.',
      }).done
      verdict(
        finished(second) && replyOf(second).includes(remembered),
        'Resume works: the next turn, in a new sandbox, knew the word.',
        `The session couldn’t be resumed. ${finished(second) ? 'The word was gone.' : whyFailed(second)}`,
      )
    }
    const stop = async () => {
      const workspace = place('stop')
      const running = turn(s, {
        workspace,
        prompt: 'Without using any tool, write a story of 1500 words about a lighthouse.',
      })
      const id = (await running.saw('thread.started'))?.thread_id
      // Into the answer, but well before its end.
      if (await running.saw('turn.started')) await wait(2_000)
      const inside = below(running.pid)
      running.stop()
      const ran = await running.done
      // The kernel ends what is left inside just after bwrap itself.
      for (let i = 0; i < 40 && inside.some(alive); i++) await wait(50)
      verdict(
        inside.length > 0 && !inside.some(alive) && !finished(ran),
        'Stop works: nothing of the turn was left running.',
        inside.length === 0 || finished(ran)
          ? 'The turn ended before it could be stopped, so Stop wasn’t tested.'
          : 'Something of the stopped turn was still running.',
      )
      if (typeof id !== 'string') return verdict(false, '', 'The stopped turn had no session.')
      const after = await turn(s, { workspace, sessionId: id, prompt: 'Reply with: ready' }).done
      verdict(
        finished(after),
        'A stopped conversation goes on with the next message.',
        `A stopped conversation can’t be resumed: Stop gives Codex no time to save it. ${finished(after) ? '' : whyFailed(after)}`,
      )
    }
    try {
      s.say('Running two conversations side by side, five short turns in all …')
      await Promise.all([resume(), stop()])
    } finally {
      tools.close()
    }
    s.say(
      'not checked  The quota reading: it lies in a session file in the login folder, which this script may not read. Resume working shows that such files reach the real folder.',
    )
    return problems.length === 0
      ? {
          passed: true,
          why: 'Sign-in, resume, Stop and a tool server work. The quota reading wasn’t checked.',
        }
      : { passed: false, why: problems.join(' ') }
  })

/** 3. Git in a workspace that is a linked worktree. Starts no Codex: if Git can't, Codex can't. */
export const git = (s: Setting) =>
  inFolder(async (folder) => {
    const main = join(folder, 'main')
    const linked = join(folder, 'linked')
    const who = ['-c', 'user.name=builder', '-c', 'user.email=builder@example.invalid']
    const outside = (...args: string[]) =>
      execFileSync('/usr/bin/git', [...who, ...args], {
        env: {
          PATH: '/usr/bin:/bin',
          HOME: folder,
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
        },
        stdio: 'pipe',
      })
    outside('init', '-q', main)
    outside('-C', main, 'commit', '-q', '--allow-empty', '-m', 'first')
    outside('-C', main, 'worktree', 'add', '-q', linked)
    const works = async (workspace: string, also: string[] = []) => {
      for (const args of [
        ['status', '--short'],
        ['commit', '-q', '--allow-empty', '-m', 'inside'],
      ]) {
        const ran = await runPlain(s, plain(workspace, '/usr/bin/git', [...who, ...args], also))
        if (ran.exitCode !== 0) return false
      }
      return true
    }
    if (!(await works(main)))
      return {
        passed: false,
        why: 'Git doesn’t work in the sandbox even in an ordinary repository.',
      }
    s.say('Git works in the sandbox in an ordinary repository.')
    if (await works(linked))
      return { passed: true, why: 'Git can read and commit in a linked worktree.' }
    const bound = await works(linked, [join(main, '.git')])
    return {
      passed: false,
      why: `Git doesn’t work in a linked worktree: it needs the main repository’s .git folder, which lies outside the workspace. ${
        bound
          ? 'With that folder shown and writable it works. Whether to do that is the owner’s decision.'
          : 'Also with that folder shown it doesn’t.'
      }`,
    }
  })
