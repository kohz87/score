import { NEED_BUTTONS, type Engine } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { lastLine } from '../../src/domain/score-tasks/last-line.ts'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import { taskWorld } from './tasks-at-work-helpers.ts'

// RT.U5-6 (7): every end of every engine lands in exactly one of Done, Needs you (with a reason and a button) or stopped; none
// that wasn't said clearly is called done, and no success asks for a press unless the person wanted to look first.

type Place = 'done' | 'check' | 'stopped' | 'question' | 'partly' | 'couldnt' | 'failed' | 'unclear'
interface Word {
  place: Place
  tool?: { kind: 'finish' | 'block'; more: object }
  text: string
}
const text = fc.constantFrom('It is built.', 'All done!', 'TASKDONE', 'I say: task done', '')
/** What its agent says, and where that alone leads. */
const word: fc.Arbitrary<Word> = fc.oneof(
  text.map((said): Word => ({ place: 'unclear', text: said })),
  ...(['done', 'partly', 'couldnt'] as const).map(
    (outcome) =>
    text.map((said): Word => ({ place: outcome, tool: { kind: 'finish', more: { outcome } }, text: said })), // prettier-ignore
  ),
  fc.constant<Word>({ place: 'question', tool: { kind: 'block', more: { question: true, choices: ['Blue', 'Green'] } }, text: 'x' }), // prettier-ignore
  fc.constant<Word>({ place: 'couldnt', tool: { kind: 'block', more: {} }, text: 'x' }),
  fc.constantFrom<Word>(
    { place: 'done', text: 'It is built.\n\nTASK DONE' },
    { place: 'done', text: 'It is built.\n**TASK DONE**' },
    { place: 'partly', text: 'Some.\nTASK PARTLY: the tests' },
    { place: 'couldnt', text: 'TASK COULD NOT: no such file' },
    { place: 'question', text: 'Hm.\nTASK QUESTION: Which color? | Blue | Green' },
    // Not exactly such a line, or two of them.
    { place: 'unclear', text: 'TASK DONE\nTASK PARTLY: no' },
    { place: 'unclear', text: 'TASK DONE\nbut I am not sure' },
    { place: 'unclear', text: 'task done' },
    { place: 'unclear', text: 'TASK QUESTION:' },
    { place: 'unclear', text: 'TASK DONE when the tests pass' },
  ),
)
const met: Record<Place, number> = { done: 0, check: 0, stopped: 0, question: 0, partly: 0, couldnt: 0, failed: 0, unclear: 0 } // prettier-ignore

test('U5-6a: every end of every engine lands in one place, with a reason and a button when it needs the person', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom<Engine[]>('score', 'hermes', 'codex', 'claude-code'),
      word,
      fc.constantFrom('completed' as const, 'completed' as const, 'failed' as const, 'cancelled' as const, 'interrupted' as const), // prettier-ignore
      fc.record({ check: fc.boolean(), room: fc.boolean(), tools: fc.boolean(), plan: fc.boolean(), restart: fc.boolean() }), // prettier-ignore
      async (engine, said, end, { check, room, tools, plan, restart }) => {
        const w = taskWorld()
        try {
          w.engine(engine)
          w.facts.hasTools = () => tools
          const { id } = w.create({ check, ...(room ? { roomId: 'team' } : {}), origin: plan ? 'plan' : 'person' }) // prettier-ignore
          const next = w.create({ dependsOn: [id], assignee: 'reviewer' }).id
          await w.wake()
          const [turn] = w.dispatch()
          if (said.tool) w.say(turn!, said.tool.kind, said.text || 'x', said.tool.more)
          w.end(turn!, end, end === 'failed' ? 'It broke.' : said.text)
          if (restart) await w.restart(2)
          await w.wake()
          // The person's Stop counts most, then the agent's own tool; else the turn has to end well.
          const place: Place =
            end === 'cancelled'
              ? 'stopped'
              : said.tool
                ? said.place
                : end === 'completed'
                  ? said.place
                  : 'failed'
          const expected = place === 'done' && check ? 'check' : place
          met[expected] += 1
          const task = getTask(w.db.sqlite, id, w.tick())!
          const at = `${engine} ${end} ${JSON.stringify(said)}`
          if (expected === 'done') {
            expect(task, at).toMatchObject({ column: 'done', outcome: 'done', resultNew: true })
            expect(task.need, at).toBeNull()
          } else if (expected === 'stopped') {
            expect(task, at).toMatchObject({ column: 'planned', badge: { kind: 'stopped' } })
            expect(task.need, at).toBeNull()
          } else {
            expect(['needs_you', 'in_review'], at).toContain(task.column)
            expect(task.need, at).toMatchObject({ kind: expected, why: expect.stringMatching(/\.$/) as string }) // prettier-ignore
            expect(NEED_BUTTONS[task.need!.kind].length, at).toBeGreaterThan(0)
            if (expected === 'question') expect(task.need!.choices).toEqual(['Blue', 'Green'])
          }
          // What waits for it goes on after a success, and after nothing else.
          expect(w.status(next), at).toBe(expected === 'done' ? 'running' : 'todo')
          expect(w.errors).toEqual([])
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 250 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(3)
}, 180_000)

test('U5-6b: whatever a reply says, it counts as done only by one line of its own at its very end', () => {
  const piece = fc.constantFrom('TASK DONE', 'TASK', 'DONE', 'done', ' ', '\n', '\r\n', '**', '`', '> ', ': ', 'x', '.', 'TASK PARTLY: a', '|') // prettier-ignore
  let done = 0
  fc.assert(
    fc.property(
      fc.array(piece, { maxLength: 9 }).map((parts) => parts.join('')),
      (reply) => {
        const said = lastLine(reply)
        if (said?.outcome !== 'done') return
        done += 1
        const lines = reply.trimEnd().split(/\r?\n/)
        expect(lines.at(-1)).toMatch(/^\s*[*`]*TASK DONE/)
        expect(lines.filter((line) => /^[*`>\s]*TASK (DONE|PARTLY)\b/.test(line))).toHaveLength(1)
      },
    ),
    { numRuns: 5000 },
  )
  expect(done).toBeGreaterThan(20)
})
