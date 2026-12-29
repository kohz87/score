import { STEPS_HEAD } from '@score/contract'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { StepList } from '../../src/domain/work-status/step-list.ts'
import { OWN_STEPS } from '../../src/runtimes/coding/instructions.ts'
import { checklistIn } from '../../src/runtimes/coding/step-lists/checklist.ts'
import { StepRecords } from '../../src/runtimes/coding/step-lists/records.ts'

// Decision 260, NEW LW-u12: Codex writes its steps into its messages. What it writes for the person is never taken for them.

const at = '2026-01-01T00:00:00.000Z'
const recorded = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../fixtures/coding/lists/${name}`, import.meta.url)), 'utf8')
    .split('\n')
    .filter(Boolean)
const item = (type: string, more: object = {}, phase = 'completed') =>
  JSON.stringify({ type: `item.${phase}`, item: { id: 'item', type, ...more } })
const says = (text: string) => item('agent_message', { text })
const works = item('command_execution', {}, 'started')
const own = (...lines: string[]) => says([STEPS_HEAD, ...lines].join('\n'))

/** The list after each line. */
function follow(as: 'tools' | 'items', lines: readonly string[]) {
  const list = new StepList()
  const records = new StepRecords(as, () => list)
  return lines.map((line) => {
    records.read(line, at)
    return list.value().steps.map(({ text, state }) => `${state}: ${text}`)
  })
}
const last = (lines: readonly string[]) => follow('items', lines).at(-1)

test('Claude Code 2.1.358, as recorded: four steps, one after the other', () => {
  const seen = follow('tools', recorded('claude-2.1.358.jsonl'))
  const names = ['Write a.txt (tea)', 'Write b.txt (cups)', 'Write c.txt (both lines)', 'Delete a.txt and b.txt'] // prettier-ignore
  const states = [...new Set(seen.map((list) => list.map((step) => step.split(':')[0]).join(' ')))]
  expect(seen.at(-1)).toEqual(names.map((name) => `done: ${name}`))
  expect(states).toContain('doing to_do to_do to_do')
  expect(states).toContain('done done done doing')
})

test('Codex 0.170.0, as recorded: without the line that Score asks for there is no list, with it there is', () => {
  const lines = recorded('codex-0.170.0.jsonl')
  expect(last(lines)).toEqual([])
  const headed = lines.map((line) => line.replace('"text":"- [', `"text":"${STEPS_HEAD}\\n- [`))
  const seen = follow('items', headed)
  const first = headed.findIndex((line) => line.includes('item.started'))
  // Not before it works on, and then the first open one is the current one.
  expect(seen[first - 1]).toEqual([])
  expect(seen[first]).toEqual([
    'doing: Write one line about tea in a.txt.',
    'to_do: Write one line about cups in b.txt.',
    'to_do: Combine both lines in c.txt.',
    'to_do: Delete a.txt and b.txt.',
  ])
  expect(seen.at(-1)!.map((step) => step.split(':')[0])).toEqual(['done', 'done', 'done', 'done'])
})

test('the form that Score asks for is the one it reads', () => {
  expect(checklistIn(OWN_STEPS.items)).toEqual([
    { text: 'a step that is done', state: 'done' },
    { text: 'a step that is still open', state: 'to_do' },
  ])
})

test('a list for the person is no work status', () => {
  const packing = '- [ ] Passport\n- [ ] Socks'
  // As the answer, written into a file on the way, or below the steps.
  expect(last([says(packing)])).toEqual([])
  expect(last([says(packing), works, says(packing.replace('[ ]', '[x]'))])).toEqual([])
  const steps = ['doing: Read', 'to_do: Write']
  expect(last([own('- [ ] Read', '- [ ] Write'), works, says(packing)])).toEqual(steps)
  const both = own('- [ ] Read', '- [ ] Write', '', 'For your trip:', packing)
  expect(last([both, works])).toEqual(steps)
  // Its line above a list in the last answer alone brings none, whatever else ends after it.
  for (const after of [item('command_execution'), item('reasoning', {}, 'started'), item('todo')])
    expect(last([works, own('- [x] Read', '- [x] Write'), after])).toEqual([])
})

test('its own tool for a list wins, whenever it comes', () => {
  const tool = item('todo_list', { items: [{ text: 'Ship', completed: false }] }, 'started')
  const written = [own('- [ ] Read', '- [ ] Write'), works]
  expect(last([...written, tool])).toEqual(['doing: Ship'])
  expect(last([tool, ...written])).toEqual(['doing: Ship'])
})

test('forms of Markdown: numbers, steps within steps, other marks, code and quotes', () => {
  const read = (text: string) =>
    checklistIn(text)?.map((step) => `${step.state}: ${step.text}`) ?? null
  expect(
    read(
      '## **My steps:**\r\n\r\n1. [X] 1. Read `a.txt`\r\n   - [ ] a part\r\n2. [-] **Write**\r\n\r\nSo far.',
    ),
  ).toEqual(['done: Read a.txt', 'to_do: Write'])
  // A line without its colon is a title like any other.
  expect(read('My steps\n- [ ] Read\n- [ ] Write')).toBeNull()
  expect(read('**My steps**:\n- [ ] Read\n- [ ] Write')).toHaveLength(2)
  expect(read(`${STEPS_HEAD}\n- [ ] Alone`)).toBeNull()
  expect(read(`${STEPS_HEAD}\nFirst this:\n- [ ] Read\n- [ ] Write`)).toBeNull()
  expect(read(`> ${STEPS_HEAD}\n> - [ ] Read\n> - [ ] Write`)).toBeNull()
  expect(read(`~~~~\n~~~\n${STEPS_HEAD}\n- [ ] Read\n- [ ] Write`)).toBeNull()
  expect(read(`${STEPS_HEAD}\n- [ ] Read\n- [ ] Write${' '.repeat(40_000)}`)).toBeNull()
})

const step = fc.record({
  text: fc.stringMatching(/^[a-z]+( [a-z]+){0,3}$/),
  state: fc.constantFrom('to_do' as const, 'done' as const),
})
const drawn = (steps: readonly { text: string; state: string }[]) =>
  steps.map(({ text, state }) => `- [${state === 'done' ? 'x' : ' '}] ${text}`).join('\n')
const list = fc.array(step, { minLength: 2, maxLength: 8 })
/** Whatever else stands in a message, with lists that aren't its steps: without the line, in code, in a quote. */
const other = fc.oneof(
  fc.constantFrom(
    'Done.',
    '',
    '## Steps',
    'My steps so far:',
    'Here are my steps: read, write',
    '`inline`',
  ),
  list.map(drawn),
  list.map((steps) => `\`\`\`md\n${STEPS_HEAD}\n${drawn(steps)}\n\`\`\``),
  list.map((steps) => `~~~\n\`\`\`\n${STEPS_HEAD}\n${drawn(steps)}\n~~~`),
  list.map((steps) => `${STEPS_HEAD}\n${drawn(steps)}`.replace(/^/gm, '> ')),
  list.map((steps) => `${STEPS_HEAD}\n${drawn(steps)}`.replace(/^/gm, '    ')),
)
const others = fc.array(other, { maxLength: 4 }).map((parts) => parts.join('\n\n'))

test('for any message: exactly the list under its line, and none from code, a quote or a list without the line', () => {
  fc.assert(
    fc.property(others, fc.option(list), others, (before, steps, after) => {
      const mine = steps && `${STEPS_HEAD}\n${drawn(steps)}\n\nThat is all.`
      const text = [before, mine, after].filter((part) => part !== null).join('\n\n')
      expect(checklistIn(text)).toEqual(steps)
    }),
  )
})

test('for any turn: a list only once the agent worked on after writing it, then always its newest', () => {
  const event = fc.oneof(
    list.map((steps) => ({ kind: 'steps' as const, steps })),
    others.map((text) => ({ kind: 'other' as const, text })),
    fc.constant({ kind: 'work' as const }),
    fc.constant({ kind: 'thought' as const }),
  )
  fc.assert(
    fc.property(fc.array(event, { maxLength: 12 }), (events) => {
      const lines = events.map((one) =>
        one.kind === 'steps' ? own(drawn(one.steps))
        : one.kind === 'other' ? says(one.text)
        : one.kind === 'work' ? works
        : item('reasoning'),
      ) // prettier-ignore
      let newest: string[] = []
      let isOwn = false
      const expected = events.map((one) => {
        if (one.kind === 'steps') newest = one.steps.map(({ text }) => text)
        if (one.kind === 'work' && newest.length > 0) isOwn = true
        return isOwn ? newest : []
      })
      const seen = follow('items', lines).map((steps) => steps.map((said) => said.split(': ')[1]))
      expect(seen).toEqual(expected)
    }),
  )
})
