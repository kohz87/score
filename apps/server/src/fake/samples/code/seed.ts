import fs from 'node:fs'
import type { ScoreDb } from '../../../db/index.ts'
import { callTools } from '../../../runtimes/score/fake-provider.ts'
import { resultsOf } from '../../../runtimes/score/fake-tools.ts'
import { modelName } from '../../../runtimes/score/tools/names.ts'
import type { Clock } from '../../../runtimes/score/types.ts'
import type { CodeOptions } from '../../../start-server-code.ts'
import { write, type Rule } from '../../replies.ts'
import { createMadeBox } from './box.ts'
import { FEED, FEED_AFTER_COMMENT, FEED_TEST, UNCOMMITTED } from './files.ts'
import { madeUpGit } from './git.ts'
import { MadeRepo, readTree, writeFile } from './repo.ts'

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
  /**
   * At every start, after the other samples: the made-up folders last as long as the server. `folder` is builder's. Answers what
   * the team says to a comment, to a review and to what is written in Code.
   */
  seed(deps: { db: ScoreDb; folder: string | null }): Rule | null
}

export function createCodeSample(clock: Clock): CodeSampleParts {
  let repo: MadeRepo | null = null
  const repoAt = (root: string) => (repo?.root === root ? repo : null)
  return {
    options: { clock, box: createMadeBox(clock, repoAt), sample: madeUpGit(repoAt) },
    seed({ db, folder }) {
      if (folder === null) return null
      const root = fs.realpathSync(folder)
      // What lies there already is in every commit, so only the sample's own change shows.
      const made = new MadeRepo(root, readTree(root), clock.now())
      for (const [name, text] of [...made.head.tree, ...Object.entries(UNCOMMITTED)])
        writeFile(root, name, text)
      repo = made
      storeProject(db, root, new Date(clock.now()).toISOString())
      return answerAbout(root)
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

const EXPLAINED = `loadFeed gives the last events of a room. It reads them from the database, puts them in order by their time, and for two of one time by their number, and hands back as many as were asked for. Whoever draws the feed only calls this one function.`
const SAID = 'I looked at it in the folder. Say what it should do instead, and I change it.'

/** The answers to a comment, to a review and to a message from Code. Null: something else was asked. */
function answerAbout(root: string): Rule {
  return (input, request) => {
    if (input.includes('Please review the branch ')) return write(REVIEW)
    const screen = /this was written in Code,.* The file on their screen is `([^`]+)`/.exec(
      input,
    )?.[1]
    const file = /Comment on `([^`]+)`, line \d+/.exec(input)?.[1] ?? screen
    if (file === undefined) return null
    if (
      screen !== undefined &&
      /(?:^|\n)[^\n]*\bexplain [^\n]*\n+\(Added by Score: this was written in Code/i.test(input)
    )
      return write(EXPLAINED)
    const name = modelName('write_file')
    if (file !== FEED || !request.tools.some((tool) => tool.name === name))
      return write(
        screen === undefined
          ? 'You’re right about this line. It is safe as it is, and a test would show it.'
          : SAID,
      )
    const done = resultsOf(request).length
    // A file is read before it is written over: the tool asks for that.
    if (done === 0)
      return [callTools(request, [{ name: modelName('read_file'), args: { path: FEED } }])]
    if (done > 1) return write(CHANGED)
    const old = readTree(root).get(FEED)
    const text = old === FEED_AFTER_COMMENT ? UNCOMMITTED[FEED]! : FEED_AFTER_COMMENT
    // A moment in which the person can write in the file too.
    return [{ wait: 1500 }, callTools(request, [{ name, args: { path: FEED, text } }])]
  }
}
