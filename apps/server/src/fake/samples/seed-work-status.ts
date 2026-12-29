import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import { requestRunQuestion } from '../../domain/questions.ts'
import { insertRoom } from '../../domain/rooms.ts'
import { saveList } from '../../domain/work-status/lists.ts'
import { StepList, type Said } from '../../domain/work-status/step-list.ts'
import { iso } from '../team-seed-helpers.ts'
import { ask, finish, openTopic, type Topic } from './sample-turns.ts'

// Decision 260: chats whose agents keep a list, for looking at the card and at Home: one at work, one that waits for the person and
// one that failed. As the other samples only with SCORE_DEMO_SAMPLES=1 in fake mode, and once in a data folder.

const MARK = 'demo_samples_steps'
const MINUTE = 60_000
/** The names of a list with how far it is: so many done, and the next one begun. */
const upTo = (done: number, ...texts: string[]): Said[] =>
  texts.map((text, n) => ({ text, state: n < done ? 'done' : n === done ? 'doing' : 'to_do' }))

function chat(sqlite: DatabaseSync, name: string, members: string[], title: string, at: number) {
  const id = randomUUID()
  const room = { id, name, kind: 'room' as const, leadAgentId: members[0]!, members }
  insertRoom(sqlite, { ...room, role: 'team' }, iso(at - MINUTE))
  return openTopic(sqlite, id, `steps_${name.toLowerCase().replaceAll(' ', '_')}`, title, at)
}

/** The list as the agent wrote it, again and again, a while apart. */
function keep(sqlite: DatabaseSync, topic: Topic, runId: string, texts: string[], done: number) {
  const list = new StepList()
  for (let n = 0; n <= done; n++) {
    const at = iso((topic.clock += 2 * MINUTE))
    list.whole(upTo(n, ...texts), true, at)
    saveList(sqlite, runId, list.value(), at)
  }
}

/** Answers whether they were stored now (false: this data folder has or had them). */
export function seedWorkStatus(db: ScoreDb, nowMs = Date.now()): boolean {
  if (db.sqlite.prepare('SELECT 1 FROM meta WHERE key = ?').get(MARK)) return false
  db.tx((sqlite) => {
    sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(MARK, iso(nowMs))
    const start = (ago: number) => nowMs - ago * MINUTE

    const failed = chat(sqlite, 'Weekly report', ['reviewer'], 'The report of last week', start(90))
    const report = ask(sqlite, failed, 'reviewer', 'Write the report of last week.').runId
    keep(sqlite, failed, report, ['Collect the numbers', 'Compare with the week before', 'Write the summary'], 1) // prettier-ignore
    const error = 'The model did not answer in time.'
    finish(sqlite, failed, report, '', { status: 'failed', error })

    const waits = chat(sqlite, 'Old events', ['designer'], 'Tidy up the old events', start(40))
    const tidy = ask(sqlite, waits, 'designer', 'Tidy up the old events.', { status: 'waiting_for_approval' }).runId // prettier-ignore
    keep(sqlite, waits, tidy, ['Count what is there', 'Delete what is too old', 'Check the feed afterwards'], 1) // prettier-ignore
    const options = ['30 days', '90 days', 'Leave them all']
    requestRunQuestion(
      sqlite,
      {
        ...{ profile: 'designer', runId: tidy, promptId: 'sample-steps', generation: null },
        ...{ question: 'From how many days on is an event too old?', options },
        ...{ multiSelect: false, expiresAt: null },
      },
      iso((waits.clock += MINUTE)),
    )

    const works = chat(sqlite, 'Prices page', ['lead', 'builder'], 'A page with the prices', start(25)) // prettier-ignore
    const plan = ask(sqlite, works, 'lead', 'Make a page with our prices.').runId
    keep(sqlite, works, plan, ['Read the price list', 'Write down what the page needs'], 2)
    finish(sqlite, works, plan, 'The page needs three plans and a short list of questions.')
    const build = ask(sqlite, works, 'builder', 'Good, build it.').runId
    keep(sqlite, works, build, ['Read the plan', 'Build the three plans', 'Add the questions', 'Try it on a phone', 'Run the tests'], 2) // prettier-ignore
  })
  return true
}
