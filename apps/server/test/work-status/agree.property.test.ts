import fc from 'fast-check'
import { expect, test } from 'vitest'
import { chatOpened } from '../../src/domain/work-status/lists.ts'
import { chat, goal, home, list, NOW, over, pause, put, read, s, seen, sqlite, tick, turn } from './world.ts' // prettier-ignore

// Invariant LW-u5: a chat and Home never contradict each other.

const agent = fc.constantFrom('a', 'b', 'c')
const stepArb = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('turn' as const), agent, of: fc.constantFrom('new', 'same', 'goal', 'e1'), hasList: fc.boolean() }) }, // prettier-ignore
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('end' as const), agent, as: fc.constantFrom('completed', 'failed', 'cancelled', 'interrupted') }) }, // prettier-ignore
  fc.record({ kind: fc.constant('wait' as const), agent }),
  fc.constant({ kind: 'restart' as const }),
  fc.constant({ kind: 'open' as const }),
  fc.record({ kind: fc.constant('pause' as const), canGoOn: fc.boolean() }),
  fc.constant({ kind: 'answer' as const }),
  fc.record({ kind: fc.constant('exchange' as const), as: fc.constantFrom('answered', 'no_decision') }), // prettier-ignore
  fc.record({ kind: fc.constant('delete' as const), agent }),
  fc.record({ kind: fc.constant('goal' as const), to: fc.constantFrom('round', 'met', 'not_met', 'you', 'step', 'on') }), // prettier-ignore
)
interface Turn {
  runId: string
  agent: string
  /** The request or the goal. */
  of: string
  end: string | null
  isNews: boolean
  isDeleted: boolean
}

test('for any history, a chat and Home never contradict each other', () => {
  let n = 0
  const told = { asks: 0, failed: 0, works: 0, rest: 0 }
  fc.assert(
    fc.property(fc.array(stepArb, { minLength: 1, maxLength: 14 }), (steps) => {
      const id = `agree${++n}`
      const jobId = chat(id)
      const turns: Turn[] = []
      let goalTurn: ReturnType<typeof goal> | null = null
      let [round, chain, goalState] = [1, 'first', 'none']
      const liveOf = (who?: string) => turns.filter((one) => one.end === null && (!who || one.agent === who)) // prettier-ignore
      const end = (one: Turn, as: string) => {
        over(one.runId, as)
        one.end = as
        one.isNews = as === 'failed' || as === 'interrupted'
      }
      const pauses = new Set<string>()
      steps.forEach((step, i) => {
        const runId = `${id}-${i}`
        if (step.kind === 'turn') {
          if (liveOf(step.agent).length > 0) return
          if (step.of === 'goal') {
            if (goalState === 'over') return
            goalTurn ??= goal(jobId, String(n))
            if (goalState === 'none') goalState = 'running'
            goalTurn(runId, round, step.agent)
          } else {
            if (step.of === 'new') chain = runId
            const exchange_id = step.of === 'e1' ? `x-${id}` : null
            if (exchange_id && !turns.some(({ of }) => of === 'e1'))
              put('exchanges', { id: exchange_id, job_id: jobId, kind: 'ask', from_agent_id: 'a', to_agent_id: 'b', state: 'live' }) // prettier-ignore
            turn(runId, jobId, { agent_id: step.agent, chain_id: exchange_id ? runId : chain, exchange_id }) // prettier-ignore
          }
          if (step.hasList) list(runId, s('Read', 'done'), s('Write', 'doing'))
          for (const one of turns) if (one.agent === step.agent) one.isNews = false
          const of = step.of === 'goal' || step.of === 'e1' ? step.of : chain
          turns.push({ runId, agent: step.agent, of, end: null, isNews: false, isDeleted: false })
        } else if (step.kind === 'end') liveOf(step.agent).forEach((one) => end(one, step.as))
        else if (step.kind === 'wait')
          for (const { runId } of liveOf(step.agent))
            sqlite.prepare("UPDATE runs SET status = 'waiting_for_approval' WHERE id = ?").run(runId) // prettier-ignore
        else if (step.kind === 'restart') liveOf().forEach((one) => end(one, 'interrupted'))
        else if (step.kind === 'open') {
          chatOpened(sqlite, jobId, NOW)
          for (const one of turns) one.isNews = false
        } else if (step.kind === 'pause') {
          pause(runId, jobId, step.canGoOn ? {} : { held: null })
          if (step.canGoOn) pauses.add(runId)
        } else if (step.kind === 'answer') {
          sqlite
            .prepare(
              "UPDATE exchanges SET state = 'done' WHERE job_id = ? AND state = 'waiting_on_you'",
            )
            .run(jobId)
          pauses.clear()
        } else if (step.kind === 'exchange') {
          sqlite.prepare("UPDATE exchanges SET state = 'done', outcome = ?, updated_at = ? WHERE id = ?").run(step.as, tick(), `x-${id}`) // prettier-ignore
          if (step.as === 'answered')
            for (const one of turns) if (one.of === 'e1' && one.end !== null) one.isNews = false
        } else if (step.kind === 'delete') {
          const last = turns.findLast((one) => one.agent === step.agent)
          if (!last?.end || last.isDeleted) return
          last.isDeleted = true
          last.isNews = false
          put('messages', { id: `m-${last.runId}`, job_id: jobId, room_id: id, author_kind: 'agent', created_at: tick(), deleted_at: NOW }) // prettier-ignore
        } else if (goalTurn && goalState !== 'over') {
          const set = (sql: string) => sqlite.prepare(`UPDATE goals SET ${sql} WHERE job_id = ?`).run(jobId) // prettier-ignore
          const isOver = step.to === 'met' || step.to === 'not_met'
          // A goal ends and goes on to the next round only when nobody is at work on it.
          if (liveOf().some((one) => one.of === 'goal')) return
          if (step.to === 'round' && goalState === 'running') set(`round = ${++round}`)
          else if (step.to === 'on') {
            set("state = 'running', pause_reason = NULL")
            goalState = 'running'
          } else if (isOver) {
            set(`state = 'ended', outcome = '${step.to}', ended_at = updated_at`)
            goalState = 'over'
            if (step.to === 'met') for (const one of turns) if (one.of === 'goal') one.isNews = false // prettier-ignore
          } else if (step.to !== 'round') {
            set(`state = 'paused', pause_reason = '${step.to}', paused_at = updated_at`)
            goalState = step.to
          }
        }
      })

      const work = read(jobId, true)
      const line = home().lines.find((one) => one.jobId === jobId)
      told[line?.kind ?? 'rest']++
      // Home has only so many lines: the next history needs its own.
      sqlite.prepare('UPDATE rooms SET archived = 1 WHERE id = ?').run(id)
      const state = (...states: string[]) => work.agents.filter((one) => states.includes(one.state))
      // What the chat itself says, whatever the history was.
      const asks = state('asks').length > 0 || work.pauses.length > 0
      expect(line?.kind === 'asks').toBe(asks)
      const isAtWork = state('works', 'waits').length > 0 || goalState === 'running'
      if (line?.kind === 'works') expect(isAtWork).toBe(true)
      if (isAtWork) expect(line).toBeDefined()
      if (line?.kind === 'failed') {
        const one = work.agents.find(({ agentId }) => agentId === line.agentId)
        expect(one?.state).toBe(line.restarted ? 'restarted' : 'failed')
      }
      const lists = work.agents.filter(({ listIsOver }) => !listIsOver)
      const counts = [lists.reduce((n, one) => n + one.done, 0), lists.reduce((n, one) => n + one.total, 0)] // prettier-ignore
      if (line) expect([line.done, line.total]).toEqual(counts)

      // And both say what happened.
      expect(work.pauses).toHaveLength(pauses.size + (goalState === 'step' ? 1 : 0))
      const byAgent = new Map(work.agents.map((one) => [one.agentId, one]))
      for (const { agent, runId } of liveOf()) {
        expect(byAgent.get(agent)).toMatchObject({ runId, endedAt: null })
        expect(['works', 'asks']).toContain(byAgent.get(agent)!.state)
      }
      const news = turns.filter((one) => one.isNews && (one.of !== 'goal' || goalState === 'over'))
      for (const { agent, runId, end } of news)
        expect(byAgent.get(agent)).toMatchObject({ runId, state: end === 'failed' ? 'failed' : 'restarted' }) // prettier-ignore
      if (news.length > 0) expect(line!.kind).not.toBe('works')
      else expect(line?.kind).not.toBe('failed')
    }),
    { numRuns: 250 },
  )
  // Every kind came up.
  for (const times of Object.values(told)) expect(times).toBeGreaterThan(5)
}, 60_000)

test('steps of a finished list are never those of what goes on now', () => {
  const jobId = chat('over')
  list(turn('was', jobId), s('Read', 'done'), s('Write', 'doing'))
  over('was', 'cancelled')
  turn('is', jobId)
  expect(seen(read(jobId))).toEqual([['coder', 'works', 'Read: done', 'Write: left']])
  expect(read(jobId).agents[0]).toMatchObject({ runId: 'is', listIsOver: true })
})
