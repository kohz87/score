import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import type { ScoreDb } from '../../../../db/index.ts'
import { recordFrame } from '../../../../domain/watch-frames.ts'
import type { Ingest } from '../../../../hub/ingest.ts'
import type { Clock } from '../../../../runtimes/score/types.ts'
import type { CodeOptions } from '../../../../start-server-code.ts'
import type { FakePort } from '../../fake-port.ts'
import { createMadeBox } from './box.ts'
import { FEED, FEED_AFTER_COMMENT, FEED_TEST, UNCOMMITTED } from './files.ts'
import { madeUpGit } from './git.ts'
import { storeSteps } from '../sample-steps.ts'
import { diffOf, MadeRepo, readTree, writeFile } from './repo.ts'

// RT.U4-9: Code to look at in fake mode, with SCORE_DEMO_SAMPLES=1 as the other samples. The project of the prototype lies in
// builder's folder, and is a project of the team too. Terminal, Git and the remote are made up; files, comments, asks and
// reviews are the real ones, with agents that say what is written here.

const OWNER = 'builder'
const REVIEWER = 'reviewer'
const MARK = 'demo_samples_code'
const PROJECT = 'sample-score'

/** Without the samples: files, editor and comments work, and the rest says this. */
const NO_BOX = 'Score has no sandbox in its fake mode.'
export const fakeCode = (clock: Clock): CodeOptions => ({
  clock,
  box: {
    docker: () => Promise.resolve({ ready: false, reason: NO_BOX }),
    sandbox: { run: () => Promise.resolve({ kind: 'unavailable' }) },
    stopCommand: () => Promise.resolve('stopped'),
  },
})

export interface CodeSampleParts {
  options: CodeOptions
  /** At every start, after the other samples: the made-up folders last as long as the server. */
  seed(deps: { db: ScoreDb; ingest: Pick<Ingest, 'submit'>; port: FakePort }): Promise<void>
}

export function createCodeSample(clock: Clock): CodeSampleParts {
  let repo: MadeRepo | null = null
  const repoAt = (root: string) => (repo?.root === root ? repo : null)
  return {
    options: { clock, box: createMadeBox(clock, repoAt), sample: madeUpGit(repoAt) },
    async seed({ db, ingest, port }) {
      const { cwd } = await port.readWorkspaceConfig(OWNER)
      if (cwd === null) return
      const root = fs.realpathSync(cwd)
      // What lies there already is in every commit, so only the sample's own change shows.
      const made = new MadeRepo(root, readTree(root), clock.now())
      for (const [name, text] of [...made.head.tree, ...Object.entries(UNCOMMITTED)])
        writeFile(root, name, text)
      repo = made
      storeProject(db, root, new Date(clock.now()).toISOString())
      answerAbout(port, made, ingest)
    },
  }
}

/** Once in a data folder; where it lies changes with every start. */
function storeProject(db: ScoreDb, root: string, at: string): void {
  db.tx((sqlite) => {
    const seeded = sqlite.prepare('SELECT 1 FROM meta WHERE key = ?').get(MARK) !== undefined
    if (seeded) {
      sqlite.prepare('UPDATE workspaces SET path = ? WHERE id = ?').run(root, PROJECT)
      return
    }
    sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(MARK, at)
    if (sqlite.prepare('SELECT 1 FROM workspaces WHERE name = ?').get('score')) return
    sqlite
      .prepare('INSERT INTO workspaces (id, name, path, created_at) VALUES (?, ?, ?, ?)')
      .run(PROJECT, 'score', root, at)
    const join = sqlite.prepare(
      'INSERT INTO workspace_agents (workspace_id, agent_id) VALUES (?, ?)',
    )
    for (const agent of [OWNER, REVIEWER]) join.run(PROJECT, agent)
  })
}

const REVIEW = `The order is right now. Two things about the lines:

- ${FEED}:6: Good: two events of one time are told apart by their number.
- ${FEED_TEST}:12: Add one event of another time in between, so that a sort by number alone fails here.

The rest is fine.`
// Long enough to see who is in the file: an agent is shown only while its run goes on.
const CHANGED = `I moved the order into a function of its own, so the reason for it stands beside it. Two events can have one and the same time when they are written in one go, and then only their number says which came first. Nothing else in the file is different, and whoever calls loadFeed gets the same rows as before. The test for two events of one millisecond is on the branch fix/feed-order; tell me when it should come over here, and I run all of the tests again.`

/** The answers to a comment and to a review. Everything else goes on to the script that was there. */
function answerAbout(port: FakePort, repo: MadeRepo, ingest: Pick<Ingest, 'submit'>): void {
  const before = port.runHook
  port.runHook = async (run) => {
    if (run.agentId === REVIEWER && run.input.includes('Please review the branch '))
      return { text: REVIEW, ownSteps: true }
    const path = /Comment on `([^`]+)`, line \d+/.exec(run.input)?.[1]
    if (path === undefined) return before?.(run)
    if (run.agentId !== OWNER || path !== FEED)
      return {
        text: 'You’re right about this line. It is safe as it is, and a test would show it.',
      }
    const old = readTree(repo.root).get(FEED)
    const text = old === FEED_AFTER_COMMENT ? UNCOMMITTED[FEED]! : FEED_AFTER_COMMENT
    writeFile(repo.root, FEED, text)
    await ingest.submit({
      ...{ source: 'fake', identity: randomUUID() },
      apply: ({ sqlite, now }) => {
        storeSteps(sqlite, run.runId, [{ tool: 'patch', args: FEED, result: 'Done' }], now)
        return [
          {
            type: 'watch.frame',
            data: recordFrame(sqlite, {
              ...{ agentId: OWNER, runId: run.runId, at: now, callKey: null, surface: 'editor' },
              payload: { path: FEED, diff: diffOf(FEED, old, text), language: 'typescript' },
              caption: `Edited ${FEED}`,
            }),
          },
        ]
      },
    })
    return { text: CHANGED, ownSteps: true }
  }
}
