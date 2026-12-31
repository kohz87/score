import { createHash, randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isInside } from '../../../workspace/policy.ts'
import type { FoundBwrap } from '../../confine/find-bwrap.ts'
import { DEFAULT_PATH } from '../../confine/args.ts'
import { noKeysFilter } from '../../confine/no-keys.ts'
import type { RunTool } from '../unit-systemd-types.ts'
import { boxNote } from './note.ts'
import { toolchains, type BoxPlan } from './plan.ts'
import type { PackageDoor } from './package-door.ts'
import { questionBox, type QuestionBox } from './turn-box.ts'

// The closed boxes in which commands of Claude Code run without asking (decision 266): what a turn needs for one, and what is cleared
// away after it. Each command starts its box itself (`box-run.ts`), so nothing here stands between a command and its walls.

const RUN = fileURLToPath(new URL('./box-run.ts', import.meta.url))
const HOOK = fileURLToPath(new URL('./box-hook.mjs', import.meta.url))
/** The kernel takes 107 bytes and a NUL. */
const SOCKET_PATH_MAX = 107
/** Of all agents together: with an agent's long name in it the path of a socket would be longer than that. No agent can be called so. */
const WAYS = '.way'
const TIDY_MS = 60_000
const MARK = 'box-'

export interface TurnBox {
  /** Score's own folder for it, which goes with it. */
  dir: string
  env: Readonly<Record<string, string>>
  /** For the program's settings. */
  hooks: readonly object[]
  note: string
  questions: QuestionBox
  /** Once the program has ended. Any number of times. */
  end(): Promise<void>
}
export interface AgentBoxes {
  /** Why no box can start for this folder, as the end of a sentence; null: one can. */
  unready(folder: string): string | null
  begin(turn: { agentId: string; runId: string; folder: string }): Promise<TurnBox>
  /** What turns left that ended with Score. Before the first turn. */
  cleanUp(): Promise<void>
  /** The agent is gone. */
  forget(agentId: string): Promise<void>
}

export interface AgentBoxDeps {
  /** Score's home. */
  home: string
  /** The folder of the desks, where no agent may work: read for each turn. */
  desks(this: void): string
  /** In all forms. */
  forbidden(this: void): readonly string[]
  /** What else keeps a box from starting here, as the end of a sentence. */
  problem(this: void): string | null
  bwrap(this: void): FoundBwrap
  python(this: void): string | null
  node: string
  /** Null: this computer has no units with limits. */
  unit(this: void): BoxPlan['unit']
  author(this: void): { name: string; email: string } | null
  run: RunTool
  door: PackageDoor
  personHome?: string
  /** Where the person's own settings of Claude Code are, if not in their home. */
  configDir?: string | undefined
}

const quoted = (word: string) => `'${word.replaceAll("'", "'\\''")}'`
const short = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 8)

/** A folder of Score's own that nobody else may open. Never through a link. */
function ours(path: string): string {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const found = lstatSync(path)
  if (!found.isDirectory() || found.uid !== process.getuid?.() || realpathSync(path) !== path)
    throw new Error(`${path} isn’t a folder of Score’s own`)
  if ((found.mode & 0o077) !== 0) chmodSync(path, 0o700)
  return path
}
/** A program in the box can take its own rights away from a folder, and then nothing could be deleted in it. */
async function forget(path: string): Promise<void> {
  try {
    await rm(path, { recursive: true, force: true })
  } catch {
    const open = (at: string) => {
      chmodSync(at, 0o700)
      for (const entry of readdirSync(at, { withFileTypes: true }))
        if (entry.isDirectory()) open(join(at, entry.name))
    }
    open(path)
    await rm(path, { recursive: true, force: true })
  }
}

/** Where Claude Code keeps what belongs to its work in this folder: long outputs, those of the background, its own notes. */
export function ownPlaces(folder: string, configDir: string): string[] {
  const name = folder.replace(/[^A-Za-z0-9]/g, '-')
  return [
    join(configDir, 'projects', name),
    ...[join(configDir, 'skills'), join(configDir, 'plugins')],
    join('/tmp', `claude-${process.getuid?.() ?? 0}`, name),
  ]
}

export function createAgentBoxes(deps: AgentBoxDeps): AgentBoxes {
  const { home, node, run, door, personHome = homedir() } = deps
  const configDir = deps.configDir ?? join(personHome, '.claude')
  const top = (agentId: string) => join(deps.desks(), '.boxes', agentId)

  const tidy = async (dir: string) => {
    const plan = join(dir, 'plan.json')
    if (existsSync(plan)) await run(node, [RUN, '--tidy', plan], { timeoutMs: TIDY_MS })
    rmSync(dir, { recursive: true, force: true })
  }

  return {
    unready(folder) {
      // The box would then be made by a program that a command in it can change.
      if (isInside(folder, RUN)) return 'this Score itself runs from that folder'
      const bwrap = deps.bwrap()
      if (!bwrap.ok)
        return /installed/.test(bwrap.reason)
          ? 'the program bubblewrap is missing on this computer'
          : 'the program bubblewrap on this computer isn’t safe to use'
      if (noKeysFilter() === null) return 'Score can’t close it on this kind of processor'
      if (deps.python() === null) return 'Python 3 is missing on this computer'
      return deps.problem()
    },
    async begin({ agentId, runId, folder }) {
      const bwrap = deps.bwrap()
      const python = deps.python()
      if (!bwrap.ok || python === null) throw new Error('No box can start')
      const dir = ours(join(home, 'coding', agentId, `${MARK}${runId}`))
      ours(deps.desks())
      ours(join(deps.desks(), '.boxes'))
      ours(top(agentId))
      const cache = ours(join(top(agentId), short(folder)))
      const tmp = ours(join(cache, `tmp-${short(runId)}`))
      const way = ours(join(ours(join(deps.desks(), '.boxes', WAYS)), short(runId)))
      const tools = toolchains(personHome, node, folder)
      const author = deps.author() ?? { name: 'Score', email: 'score@localhost' }
      const corepack = tools.programs.find((path) => path.endsWith('/node/corepack'))
      const rustup = tools.programs.find((path) => path.endsWith('/.rustup'))
      const socket = join(way, 's')
      const canOpen = Buffer.byteLength(socket) <= SOCKET_PATH_MAX
      const plan: BoxPlan = {
        ...{ folder, home: ours(join(cache, 'home')), tmp, way, passes: join(dir, 'passes') },
        ...{ holds: ours(join(home, 'coding', '.box-holds')), bwrap: bwrap.path, python, node },
        mark: randomBytes(16).toString('hex'),
        ...{ programs: tools.programs, path: [...tools.path, DEFAULT_PATH].join(':') },
        env: {
          ...{ LANG: 'C.UTF-8', TERM: 'dumb', NO_UPDATE_NOTIFIER: '1' },
          ...(process.env['TZ'] ? { TZ: process.env['TZ'] } : {}),
          ...{ GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email },
          ...{ GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email },
          // Git would tidy up in the background, and the box ends before that is done.
          ...{ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'gc.auto', GIT_CONFIG_VALUE_0: '0' },
          ...{
            npm_config_audit: 'false',
            npm_config_fund: 'false',
            COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
          },
          ...(corepack ? { COREPACK_HOME: corepack } : {}),
          ...(rustup ? { RUSTUP_HOME: rustup } : {}),
          // HOME is another one in the box, so Playwright wouldn't find them.
          ...(tools.browsers.downloaded
            ? { PLAYWRIGHT_BROWSERS_PATH: tools.browsers.downloaded }
            : {}),
        },
        forbidden: [...deps.forbidden()],
        unit: deps.unit(),
      }
      const planFile = join(dir, 'plan.json')
      writeFileSync(planFile, JSON.stringify(plan), { mode: 0o600 })
      // Claude Code takes only a program with this name for its shell.
      const shell = join(dir, 'bash')
      writeFileSync(
        shell,
        `#!/bin/sh\nexec ${[node, RUN, planFile].map(quoted).join(' ')} "$@"\n`,
        { mode: 0o700 },
      )
      const token = `score-${randomBytes(16).toString('hex')}`
      const own = ownPlaces(folder, configDir)
      const hook = [node, HOOK, token, folder, ...own].map(quoted).join(' ')
      let opened = false
      let over = false
      return {
        dir,
        env: { CLAUDE_CODE_SHELL: shell },
        // Without `onFailure`: a command then stays in the box, and a file is asked about by the program itself.
        hooks: ['Bash', 'Read|NotebookRead|LS|Glob|Grep|LSP'].map((matcher) => ({
          matcher,
          hooks: [{ type: 'command', command: hook, timeout: 20 }],
        })),
        note: boxNote(canOpen, [
          ...(tools.browsers.chrome ? [join(tools.browsers.chrome, 'google-chrome')] : []),
          ...(tools.browsers.downloaded ? [`Playwright's in ${tools.browsers.downloaded}`] : []),
        ]),
        questions: questionBox({
          ...{ folder, own, token, passes: plan.passes, mark: plan.mark, configDir },
          door: {
            canOpen,
            isOpen: () => opened,
            async open() {
              if (opened || over) return
              await door.open(runId, socket)
              opened = true
            },
          },
        }),
        async end() {
          if (over) return
          over = true
          await door.close(runId)
          await tidy(dir)
          await forget(tmp)
          await forget(way)
        },
      }
    },
    async cleanUp() {
      const all = join(home, 'coding')
      if (!existsSync(all)) return
      for (const agent of readdirSync(all, { withFileTypes: true }).filter((one) =>
        one.isDirectory(),
      ))
        for (const name of readdirSync(join(all, agent.name)))
          if (name.startsWith(MARK)) await tidy(join(all, agent.name, name))
      const boxes = join(deps.desks(), '.boxes')
      if (!existsSync(boxes)) return
      await forget(join(boxes, WAYS))
      for (const agent of readdirSync(boxes))
        for (const cache of readdirSync(join(boxes, agent)))
          for (const name of readdirSync(join(boxes, agent, cache)))
            if (name.startsWith('tmp-')) await forget(join(boxes, agent, cache, name))
    },
    async forget(agentId) {
      if (existsSync(top(agentId))) await forget(top(agentId))
    },
  }
}
