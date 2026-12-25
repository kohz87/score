import fc from 'fast-check'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  markCall,
  meetRules,
  programWorksIn,
} from '../../src/domain/connector-sign-in/outside-files.ts'
import { noteStrangers, outsideReached } from '../../src/domain/connector-sign-in/strangers.ts'
import { newMainChat } from '../../src/domain/main-agent/main.ts'
import { patchTask } from '../../src/domain/score-tasks/store.ts'
import { HttpError } from '../../src/errors.ts'
import { TASK_TOOLS } from '../../src/mcp/handlers/tasks.ts'
import type { Caller, HandlerDeps } from '../../src/mcp/handlers/types.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { TEAM } from '../score/tasks-at-work-helpers.ts'
import { homeWorld } from './helpers.ts'

// RT.U5-6 (6a): no text of a marked source is in the context of work that counts as clean. Every word from outside is a token of its
// own here (`OUT-7`). The test follows the tokens by itself through all that an agent reads and writes: the messages of its turns,
// what it is told, files, the rules of a folder, what it writes on a task, gives out, and says at the end. Notes and memory have
// tests of their own (`test/score/r3-10-*`, `memory-*`), as they go by the same marks.

const nth = fc.nat({ max: 5 })
const of = <T extends string>(name: T) => fc.constant(name)
const path = fc.constantFrom('a.md', 'b/c.md', 'AGENTS.md')
const op = fc.oneof(
  { weight: 4, arbitrary: fc.record({ do: of('ask') }) },
  { weight: 5, arbitrary: fc.record({ do: of('task'), to: fc.constantFrom('lead', ...TEAM), room: fc.boolean(), after: fc.boolean(), i: nth }) }, // prettier-ignore
  { weight: 3, arbitrary: fc.record({ do: of('outside'), i: nth, how: fc.constantFrom('mail', 'web') }) }, // prettier-ignore
  { weight: 9, arbitrary: fc.record({ do: of('give'), i: nth, to: fc.constantFrom(...TEAM), how: fc.constantFrom('give', 'make') }) }, // prettier-ignore
  { weight: 12, arbitrary: fc.record({ do: of('end'), i: nth, how: fc.constantFrom('done', 'done', 'partly', 'question', 'reply', 'failed') }) }, // prettier-ignore
  { weight: 5, arbitrary: fc.record({ do: of('comment'), i: nth, j: nth }) },
  { weight: 6, arbitrary: fc.record({ do: of('write'), i: nth, path }) },
  { weight: 10, arbitrary: fc.record({ do: of('read'), i: nth, path }) },
  { weight: 3, arbitrary: fc.record({ do: of('shell'), i: nth, path }) },
  { weight: 2, arbitrary: fc.record({ do: of('program'), i: nth, path }) },
  { weight: 5, arbitrary: fc.record({ do: of('act'), i: nth, action: fc.constantFrom('start', 'answer', 'request_changes', 'unblock', 'restart') }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.record({ do: of('move'), i: nth, to: fc.constantFrom(...TEAM) }) },
  { weight: 1, arbitrary: fc.record({ do: of('fresh') }) },
  { weight: 1, arbitrary: fc.record({ do: of('crash') }) },
)
const met = { clean: 0, marked: 0, cleanBeside: 0, byFile: 0, byComment: 0, byParent: 0, started: 0, waited: 0 } // prettier-ignore
const tokens = (text: string) => text.match(/OUT-\d+-/g) ?? []

test('U5-6d: no text from outside is in the context of work that counts as clean, and clean work starts what it gives out', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 20, maxLength: 70, size: 'max' }), async (ops) => {
      const w = homeWorld()
      w.engine('score')
      const { sqlite } = w.db
      const folder = mkdtempSync(join(tmpdir(), 'score-clean-'))
      mkdirSync(join(folder, 'b'))
      const place = { folder } as Place
      const at = <T>(list: T[], i: number): T | undefined => list[i % Math.max(1, list.length)]
      /** By job: the words from outside in its context. */
      const knows = new Map<string, Set<string>>()
      const of = (job: string) => knows.get(job) ?? knows.set(job, new Set()).get(job)!
      const jobOf = (turn: Running) =>
        String(sqlite.prepare('SELECT job_id FROM message_runs WHERE turn_id = ?').get(turn.turnId)!['job_id']) // prettier-ignore
      const words = (turn: Running) => `Words ${[...of(jobOf(turn))].join(' ')}`
      const file = (name: string) => {
        try {
          return readFileSync(join(folder, name), 'utf8')
        } catch {
          return ''
        }
      }
      const learn = (job: string, text: string) => tokens(text).forEach((one) => of(job).add(one))
      const begun = new Set<string>()
      const hear = () => {
        for (const row of sqlite
          .prepare(
            'SELECT turn_id, job_id, agent_id, input FROM message_runs WHERE job_id IS NOT NULL',
          )
          .all()) {
          // prettier-ignore
          const job = String(row['job_id'])
          if (!begun.has(String(row['turn_id']))) {
            begun.add(String(row['turn_id']))
            // The rules of the folder are in every prompt.
            w.db.tx((tx) => meetRules(tx, job, folder))
            learn(job, file('AGENTS.md'))
          }
          learn(job, String(row['input']))
        }
      }
      const check = () => {
        for (const [job, known] of knows) {
          const marked = outsideReached(sqlite, { jobId: job })
          if (known.size)
            expect(marked, `${[...known].join(' ')} is in ${job}, which counts as clean`).toBe(true)
        }
      }
      let n = 0
      const mcp = TASK_TOOLS.find(({ name }) => name === 'tasks.comment')!
      try {
        for (const one of ops) {
          w.dispatch()
          hear()
          const turn = 'i' in one ? at(w.active(), one.i) : undefined
          if (one.do === 'ask') w.talk('lead', 'Do it')
          else if (one.do === 'fresh') {
            if (!w.leads()) w.db.tx((tx) => newMainChat(tx, w.tick()))
          } else if (one.do === 'task') {
            const parent = one.after ? at(w.tasks(), one.i) : undefined
            const { id } = w.create({ title: 'Mine', assignee: one.to, ...(one.room ? { roomId: 'team' } : {}), ...(parent ? { dependsOn: [parent.id] } : {}) }) // prettier-ignore
            if (parent && outsideReached(sqlite, { jobId: parent.job_id ?? '' })) met.byParent += Number(id !== '') // prettier-ignore
          } else if (one.do === 'crash') await w.restart()
          else if (one.do === 'act' || one.do === 'move') {
            const task = at(w.tasks(), one.i)
            if (!task) continue
            try {
              if (one.do === 'act') w.act(task.id, one.action, 'Mine')
              else w.db.tx((tx) => patchTask(tx, task.id, { assignee: one.to }, w.tick()))
            } catch (error) {
              if (!(error instanceof HttpError)) throw error
            }
          } else if (turn) {
            const job = jobOf(turn)
            const caller = { agentId: turn.agentId, via: 'engine', runId: turn.runId, reply: 'r', assertOpen: () => undefined } as Caller // prettier-ignore
            const use = (tool: CheckedCall['tool'], name: string, changes: boolean) =>
              w.db.tx((tx) => markCall(tx, job, { tool, path: name } as CheckedCall, place, changes)) // prettier-ignore
            const all = () =>
              ['a.md', 'b/c.md', 'AGENTS.md'].forEach((name) => learn(job, file(name)))
            if (one.do === 'outside') {
              w.db.tx((tx) => noteStrangers(tx, { jobId: job }))
              of(job).add(`OUT-${(n += 1)}-`)
            } else if (one.do === 'give') {
              const args = one.how === 'give' ? { agentId: one.to } : { assignee: one.to }
              const clean = !outsideReached(sqlite, { jobId: job })
              const made = await w[one.how as 'give'](turn, {
                title: 'Look',
                body: words(turn),
                ...args,
              })
              if (typeof made !== 'string' && turn.agentId === 'lead') {
                if (!clean) expect(made.startsByItself).toBe(false)
                else if (w.task(made.id).depth <= 5) expect(made.startsByItself, 'clean work starts what it gives out').toBe(true) // prettier-ignore
                met[clean ? 'started' : 'waited'] += 1
              }
            } else if (one.do === 'comment') {
              const task = at(
                w.tasks().filter(({ assignee }) => assignee === turn.agentId),
                one.j,
              )
              if (!task) continue
              const deps = {
                db: w.db,
                access: { reservePost: () => () => undefined },
                port: { taskAction: ({ text }: { text: string }) => Promise.resolve(w.act(task.id, 'comment', text)) }, // prettier-ignore
              } as unknown as HandlerDeps
              await mcp.run(caller, { taskId: task.id, text: words(turn) }, deps)
              if (of(job).size) met.byComment += 1
            } else if (one.do === 'write') {
              use('write_file', join(folder, one.path), true)
              writeFileSync(join(folder, one.path), words(turn))
            } else if (one.do === 'read') {
              const before = of(job).size
              use('read_file', join(folder, one.path), false)
              learn(job, file(one.path))
              if (of(job).size > before) met.byFile += 1
            } else if (one.do === 'shell') {
              use('shell', '', true)
              all()
              writeFileSync(join(folder, one.path), words(turn))
            } else if (one.do === 'program') {
              w.db.tx((tx) => programWorksIn(tx, { jobId: job, folder, agentId: turn.agentId }))
              all()
              writeFileSync(join(folder, one.path), words(turn))
            } else if (one.do === 'end') {
              const text = words(turn)
              try {
                if (one.how === 'done' || one.how === 'partly') w.say(turn, 'finish', text, { outcome: one.how }) // prettier-ignore
                if (one.how === 'question') w.say(turn, 'block', text, { question: true, choices: [] }) // prettier-ignore
              } catch (error) {
                if (!(error instanceof HttpError)) throw error
              }
              w.end(turn, one.how === 'failed' ? 'failed' : 'completed', text)
            }
          }
          check()
          await w.wake()
          hear()
          check()
        }
        expect(w.errors).toEqual([])
        const jobs = [...new Set(w.tasks().flatMap(({ job_id: id }) => id ?? []))]
        const reached = jobs.filter((id) => outsideReached(sqlite, { jobId: id })).length
        met.marked += reached
        met.clean += jobs.length - reached
        if (reached < jobs.length && outsideReached(sqlite, { jobId: w.home.jobId })) met.cleanBeside += 1 // prettier-ignore
      } finally {
        await w.close()
        rmSync(folder, { recursive: true, force: true })
      }
    }),
    { numRuns: 120, endOnFailure: true },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 180_000)
