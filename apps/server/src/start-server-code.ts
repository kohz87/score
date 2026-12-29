import { homedir } from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { createAsks, type CodeAsks } from './code/asks.ts'
import { createCodeChanged, type CodeChanged } from './code/changed.ts'
import { createCodeCommands } from './code/command.ts'
import { createCodeComments } from './code/comments.ts'
import { createCopyGit } from './code/copies/copy-git.ts'
import { createGoalHome } from './code/copies/bring-home.ts'
import { FIRST, ownPlace } from './code/copies/copy-place.ts'
import { createCopyStore } from './code/copies/copy-store.ts'
import { createGoalPlace } from './code/copies/goal-place.ts'
import { createWorkCopies, type WorkCopies } from './code/copies/work-copies.ts'
import { createCodeFolders, gitOf } from './code/folders.ts'
import { createCodeGit, type CodeGit } from './code/git/code-git.ts'
import { createGitRun } from './code/git/git-run.ts'
import { createGitRows, stoppableRows } from './code/git/git-rows.ts'
import { createReviewGit } from './code/git/review-git.ts'
import { createGitTransfer } from './code/git/transfer.ts'
import { createUndoStore } from './code/git/undo-store.ts'
import { createGoalGit } from './code/git-setup/goal-git.ts'
import { createGitSetup, type GitSetup } from './code/git-setup/git-setup.ts'
import { createCodePresence } from './code/presence.ts'
import { tidyCopies } from './code/remote/old-copies.ts'
import { createCodeRemote, type CodeRemote } from './code/remote/push-pull.ts'
import { createRemoteGit } from './code/remote/remote-git.ts'
import { createCodeReviews, type ReviewGit } from './code/reviews.ts'
import { createCodeScreen, type CodeScreen } from './code/screen.ts'
import { createRunChanges } from './code/run-changes.ts'
import { tidyRunTexts } from './code/run-texts-tidy.ts'
import { createRunTexts } from './code/run-texts.ts'
import { tidyCode } from './code/tidy.ts'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import type { GoalPlace } from './domain/goals/work/place.ts'
import type { EnginePort } from './engines/registry.ts'
import { fakeCode } from './fake/samples/code/seed.ts'
import { registerCodeChangesRoutes } from './http/code-changes.ts'
import { registerCodeCommandRoutes } from './http/code-commands.ts'
import { registerCodeCommentRoutes } from './http/code-comments.ts'
import { registerCodeFileRoutes } from './http/code-files.ts'
import { codeAuthor, registerCodeGitRoutes } from './http/code-git.ts'
import { registerCodeRemoteRoutes } from './http/code-remote.ts'
import type { Ingest } from './hub/ingest.ts'
import type { MediaStore } from './media/store.ts'
import { makeCheckSpawner } from './runtimes/check/spawn-check.ts'
import { realDisk } from './runtimes/score/sandbox/disk-guard.ts'
import type { Clock } from './runtimes/score/types.ts'
import { scriptRefusal } from './runtimes/coding/long-work/list-scripts.ts'
import type { ScoreParts } from './start-server-score.ts'
import type { PersonBox } from './start-server-score-tools.ts'
import type { AgentWorkspaces } from './workspace/agent-workspace.ts'
import { workspaceBase } from './workspace/base.ts'
import { isMadeByScore } from './workspace/made-folders.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'

// Code in the running server (RT.U4-9): its parts are made once, with the routes, and end in one place. Folders, comments and
// reviews are there without a box too; what needs one says so.

/** What the parts of fake mode's sample get, and what they stand in for: nothing there starts Git. */
export interface SampleParts {
  asks: CodeAsks
  changed: Pick<CodeChanged, 'tell'>
  clock: Clock
  onError(this: void, error: unknown): void
}
export type CodeSample = (parts: SampleParts) => {
  git: CodeGit
  review: ReviewGit
  remote: CodeRemote
}

export interface CodeOptions {
  box: PersonBox
  clock: Clock
  sample?: CodeSample | undefined
}

/** Where Code runs commands and Git: in the agents' Docker sandbox, or, in fake mode, nowhere. */
export const codeOf = (
  { mode }: Pick<Config, 'mode'>,
  { asks, tools }: Pick<ScoreParts, 'asks' | 'tools'>,
): CodeOptions =>
  mode === 'fake' ? fakeCode(asks.clock) : { clock: asks.clock, box: tools.person }

export interface ServerCode {
  /** What goes along with a message that was written in Code. */
  screen: CodeScreen
  /** A full copy of a project for the long work of a chat (decision 239). No route leads to it yet. */
  copies: WorkCopies
  /** What an earlier server left is closed. A part where that fails says so in the log and starts nothing. */
  ready: Promise<void>
  /** Where goals are worked on (decision 241). */
  goals: GoalPlace
  /** Told after Score made a folder (decision 258). */
  git: Pick<GitSetup, 'begin'>
  /** At the start and every hour. */
  tidy(): Promise<void>
  /** While the sandboxes and the ingest are still open. Afterwards Code stores nothing. */
  close(): Promise<void>
}

export interface ServerCodeDeps {
  app: FastifyInstance
  config: Config
  db: ScoreDb
  ingest: Ingest
  port: EnginePort
  /** The app's own: only this one hears of what is written through the other pages. */
  workspaces: AgentWorkspaces
  media: MediaStore
  /** Starts the turns that wait. */
  kick(this: void): void
  code: CodeOptions
}

/** Git on this computer signs in as the person does in a terminal, and is told nothing else of it. */
function personOf(env: NodeJS.ProcessEnv) {
  const { PATH, SSH_AUTH_SOCK } = env
  return {
    HOME: homedir(),
    PATH: PATH ?? '/usr/local/bin:/usr/bin:/bin',
    ...(SSH_AUTH_SOCK ? { SSH_AUTH_SOCK } : {}),
  }
}

export function buildServerCode(deps: ServerCodeDeps): ServerCode {
  const { app, config, db, ingest, port, workspaces: agents, media, kick } = deps
  const { box, clock, sample } = deps.code
  const { home } = config
  const now = () => clock.now()
  const onError = (error: unknown) => app.log.error({ err: error }, 'Code failed')
  const sleep = (ms: number) => clock.sleep(ms, new AbortController().signal)

  const policy = rootPolicyFor(config, db)
  const folders = createCodeFolders({ db, port, agents, policy, docker: () => box.docker() })
  const changed = createCodeChanged({ db, ingest, folders, agents, onError, clock: now })
  const common = { db, ingest, folders, clock, onError }
  const asks = createAsks(common)
  const commands = createCodeCommands({ ...common, asks, box, changed })
  const undo = createUndoStore(home, now)
  const rows = stoppableRows(createGitRows(db, now), {
    ...{ stopCommand: (id) => box.stopCommand(id), clock, onError },
  })
  const inBox = { sandbox: box.sandbox, rows, sleep }
  const { git, review, remote } = sample?.({ asks, changed, clock, onError }) ?? {
    git: createCodeGit({ ...inBox, undo, changed }),
    review: createReviewGit(inBox),
    remote: createCodeRemote({
      ...{ db, home, folders, clock, onError, asks, changed },
      transfer: createGitTransfer(inBox),
      git: createRemoteGit({ home, clock, person: personOf(process.env) }),
    }),
  }
  const { engines } = port
  const comments = createCodeComments({ db, ingest, folders, engines, kick, onError })
  const reviews = createCodeReviews({
    ...{ db, ingest, folders, engines, agents, media, git: review, kick, onError },
  })
  const presence = createCodePresence({ db, folders, agents })
  const screen = createCodeScreen({ db, folders, engines })
  const texts = createRunTexts({ db, home, clock: now, onError })
  const changes = createRunChanges({
    ...{ db, ingest, folders, agents, changed, texts, clock: now, onError },
    executable: async (folder, paths) =>
      (await gitOf(folder.root)).state === 'ok' ? git.executable(folder, paths) : new Set(),
  })

  const copyGit = createCopyGit({ ...inBox, home })
  const spawn =
    config.mode === 'fake'
      ? () => Promise.resolve({ refused: 'Nothing is installed in fake mode.' })
      : makeCheckSpawner(policy)
  const workCopies = createWorkCopies({
    ...{ db, home, policy, folders, clock: now, onError, kick, disk: realDisk },
    base: () => workspaceBase(config, db).base,
    claude: process.env['CLAUDE_CONFIG_DIR'] ?? path.join(homedir(), '.claude'),
    ...{ git: copyGit, spawn },
  })

  const author = () => codeAuthor(db)
  const goalHome = createGoalHome({ db, folders, git: copyGit, remote, author, clock: now })

  const setup = createGitSetup({
    ...{ folders, author, onError, home, run: createGitRun(inBox) },
    isMade: (root) => isMadeByScore(db, root),
    workPlace: () => ownPlace(workspaceBase(config, db).base, FIRST, policy),
    places: {
      ...{ home: homedir(), system: '/etc/gitconfig' },
      configHome: process.env['XDG_CONFIG_HOME'],
    },
  })

  registerCodeFileRoutes(app, { db, folders, changed, clock: now })
  registerCodeCommandRoutes(app, { db, commands, asks, clock: now })
  registerCodeGitRoutes(app, { db, folders, git, clock: now })
  registerCodeRemoteRoutes(app, { db, folders, remote, clock: now })
  registerCodeCommentRoutes(app, {
    ...{ db, folders, comments, presence, reviews, screen },
    clock: now,
  })

  registerCodeChangesRoutes(app, { db, changes, clock: now })

  // An agent's or a chat's removal is told by its event, a project's by its route (`tidy`).
  let copies: Promise<unknown> = Promise.resolve()
  const tidyThem = () =>
    (copies = copies
      .then(() => tidyCopies({ db, home, folders }))
      .catch(onError)
      .then(() => tidyRunTexts({ db, texts, folders, clock: now }))
      .catch(onError))
  const quiet = ingest.onCommitted((events) => {
    const isGone = (e: (typeof events)[number]) =>
      e.type === 'room.deleted' ||
      (e.type === 'agent.updated' && e.data.lifecycle?.state === 'removed')
    if (events.some(isGone)) void tidyThem()
  })

  let closing: Promise<void> | undefined
  const end = async () => {
    // All of them say no from here on. One that fails keeps none of the others from ending.
    const parts = [commands, remote, rows, workCopies, setup, comments, reviews].map((part) =>
      part.close(),
    )
    for (const one of await Promise.allSettled(parts))
      if (one.status === 'rejected') onError(one.reason)
    quiet()
    await Promise.all([changes.close(), copies])
    asks.close()
    await changed.close()
  }
  return {
    screen,
    copies: workCopies,
    goals: createGoalPlace({
      ...{ copies: workCopies, store: createCopyStore(db, now), git: copyGit, spawn },
      refused: scriptRefusal,
      home: goalHome,
      free: (copy) => realDisk.free(copy ?? workspaceBase(config, db).base),
      // In fake mode nothing starts Git.
      ...(config.mode !== 'fake' && { setup: createGoalGit(db, setup) }),
    }),
    git: setup,
    ready: Promise.allSettled([asks.ready, commands.ready, remote.ready, workCopies.ready]).then(
      () => undefined,
    ),
    async tidy() {
      if (closing) return
      tidyCode(db, { now: now() })
      await undo.tidy()
      await tidyThem()
    },
    close: () => (closing ??= end()),
  }
}
