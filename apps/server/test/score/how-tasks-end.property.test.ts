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
    { place: 'unclear', text: 'It is built.\n**TASK DONE**' },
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
  const piece = fc.constantFrom('TASK DONE', '\nTASK DONE', 'TASK', 'DONE', 'done', ' ', '\n', '\r\n', '**', '`', '```\n', '~~~~\n', '> ', '- ', '1. ', '    ', ': ', 'x', '.', 'TASK PARTLY: a', '|') // prettier-ignore
  let done = 0
  fc.assert(
    fc.property(
      fc.array(piece, { maxLength: 9 }).map((parts) => parts.join('')),
      (reply) => {
        const said = lastLine(reply)
        if (said?.outcome !== 'done') return
        done += 1
        const lines = reply.trimEnd().split(/\r?\n/)
        expect(lines.at(-1)).toBe('TASK DONE')
        expect(lines.at(-2) ?? '').not.toMatch(/^\s*>/)
        expect(reply.match(/^[*`>\s\d.-]*TASK (DONE|PARTLY)\b/gm)).toHaveLength(1)
      },
    ),
    { numRuns: 5000 },
  )
  expect(done).toBeGreaterThan(20)
})

test('a line in code, a quote, a list, bold, set in or with more words after it says nothing', () => {
  const no = [
    ...[
      '```\nTASK DONE',
      '~~~\nTASK DONE',
      '```md\n~~~\nTASK DONE',
      '````\n```\nTASK DONE',
      '```\nx\nTASK DONE\n```',
    ],
    ...[
      '> TASK DONE',
      '> They wrote:\nTASK DONE',
      '- TASK DONE',
      '* TASK DONE',
      '1. TASK DONE',
      '- [ ] TASK DONE',
      '# TASK DONE',
    ],
    ...[
      '**TASK DONE**',
      '`TASK DONE`',
      '    TASK DONE',
      ' TASK DONE',
      '“TASK DONE”',
      'Say TASK DONE',
    ],
    ...[
      'TASK DONE.',
      'TASK DONE!',
      'TASK DONE: built',
      'TASK DONE, all tests pass',
      'TASK DONE except the tests',
      'TASK NOT DONE',
    ],
    ...['TASK DONE\nThe tests fail.', '- TASK DONE\nTASK DONE', 'TASK COULD NOT: x\nTASK DONE'],
  ]
  for (const end of no) expect(lastLine(`Text.\n${end}`), end).toBeNull()
  for (const yes of [
    'TASK DONE',
    'TASK DONE\n\n',
    'TASK DONE  ',
    '```\nx\n```\nTASK DONE',
    '~~~\n```\n~~~\nTASK DONE',
    '- one\nTASK DONE',
  ])
    expect(lastLine(`Text.\n${yes}`)?.outcome, yes).toBe('done')
})

test('an answer too long for its card shows how it begins and how it ends', async () => {
  const w = taskWorld()
  w.engine('codex')
  const { id } = w.create()
  await w.wake()
  w.end(
    w.dispatch()[0]!,
    'completed',
    `It began well.${' and'.repeat(3000)} then the tests failed.`,
  )
  await w.wake()
  const { need, note } = getTask(w.db.sqlite, id, w.tick())!
  expect(need?.kind).toBe('unclear')
  expect(note).toMatch(/^It began well\.[^]*\n\[…\]\n[^]*then the tests failed\.$/)
  expect(note!.length).toBeLessThanOrEqual(4000)
  await w.close()
})
