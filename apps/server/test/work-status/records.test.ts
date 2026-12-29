import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { StepList } from '../../src/domain/work-status/step-list.ts'
import { StepRecords } from '../../src/runtimes/coding/step-lists/records.ts'
import { listened, StepKeeper } from '../../src/runtimes/coding/step-lists/keeper.ts'

// Decision 260: the to-do lists in what the programs print. Claude Code's step tools are read from a recording; its older whole list and
// the list of a tool of Codex, which 0.170.0 doesn't have, are made up. What Codex writes instead: checklist.property.test.ts.

const at = '2026-01-01T00:00:00.000Z'
const claude = (type: string, rest: object, parent: string | null = null) =>
  JSON.stringify({ type, parent_tool_use_id: parent, ...rest })
const use = (name: string, input: unknown, parent: string | null = null) =>
  claude('assistant', { message: { content: [{ type: 'tool_use', id: 'toolu_1', name, input }] } }, parent) // prettier-ignore
const result = (tool_use_result: unknown, parent: string | null = null) =>
  claude('user', { message: { content: [] }, tool_use_result }, parent)
const codex = (type: string, items: unknown, id = 'item_1', more = {}) =>
  JSON.stringify({ type, item: { id, type: 'todo_list', items }, ...more })

function read(as: 'tools' | 'items', lines: string[]) {
  const list = new StepList()
  const records = new StepRecords(as, () => list)
  for (const line of lines) records.read(line, at)
  return list.value().steps.map(({ text, state }) => [text, state])
}

test('the step tools of Claude Code, as recorded', () => {
  const file = fileURLToPath(new URL('../fixtures/coding/long-work/steps.jsonl', import.meta.url))
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  expect(read('tools', lines)).toEqual([
    ['Write two.txt with the word two', 'done'],
    ['Run node tool.mjs exact', 'done'],
    ['Run git branch --show-current', 'done'],
  ])
})

test('a step that gets other words, goes, or a state nobody knows', () => {
  const made = (id: string, subject: string) => result({ task: { id, subject } })
  const moved = (taskId: string, to: string | null, updatedFields = ['status']) =>
    result({ success: true, taskId, updatedFields, ...(to ? { statusChange: { from: 'pending', to } } : {}) }) // prettier-ignore
  const lines = [
    ...[made('1', 'Read'), made('2', 'Write'), made('3', 'Test')],
    use('TaskUpdate', { taskId: '1', subject: 'Read it all' }),
    moved('1', null, ['subject']),
    // Asked for, and refused.
    use('TaskUpdate', { taskId: '2', subject: 'Nothing' }),
    result({ success: false, taskId: '2', updatedFields: ['subject'] }),
    ...[moved('2', 'deleted'), moved('3', 'constructor'), moved('9', 'completed')],
  ]
  expect(read('tools', lines)).toEqual([
    ['Read it all', 'to_do'],
    ['Test', 'to_do'],
  ])
})

test('the whole list of Claude Code; the lists of its own agents are theirs', () => {
  const todos = (content: string, status: string) => ({
    todos: [{ content, status, activeForm: '' }],
  })
  expect(
    read('tools', [
      use('TodoWrite', todos('Mine', 'in_progress')),
      use('TodoWrite', todos('Of a sub-agent', 'completed'), 'toolu_9'),
      result({ task: { id: '1', subject: 'Of a sub-agent' } }, 'toolu_9'),
      result({ success: true, taskId: 's1', statusChange: { to: 'completed' } }, 'toolu_9'),
    ]),
  ).toEqual([['Mine', 'doing']])
})

test('Codex: with or without a mark for the current step, and only its own newest list', () => {
  const lines = [
    codex('item.started', [{ text: 'Read', completed: false }, { text: 'Write', completed: false }]), // prettier-ignore
    codex('item.updated', [{ text: 'Read', completed: true }, { text: 'Write', completed: false }]), // prettier-ignore
  ]
  expect(read('items', lines.slice(0, 1))).toEqual([['Read', 'doing'], ['Write', 'to_do']]) // prettier-ignore
  expect(read('items', lines)).toEqual([['Read', 'done'], ['Write', 'doing']]) // prettier-ignore
  const marked = [
    { step: 'Read', status: 'pending' },
    { step: 'Write', status: 'in_progress' },
  ]
  expect(read('items', [codex('item.started', marked)])).toEqual([['Read', 'to_do'], ['Write', 'doing']]) // prettier-ignore
  const next = codex('item.started', [{ text: 'Ship', completed: false }], 'item_2')
  const late = codex('item.completed', [{ text: 'Read', completed: true }], 'item_1')
  expect(read('items', [...lines, next, late])).toEqual([['Ship', 'doing']])
  const other = codex('item.started', [{ text: 'Other' }], 'item_3', { thread_id: 'theirs' })
  const begun = JSON.stringify({ type: 'thread.started', thread_id: 'mine' })
  expect(read('items', [begun, ...lines, other])).toHaveLength(2)
})

test('the words are plain text of one line, without a key, and never empty', () => {
  const key = `sk-ant-api03-${'a1B2'.repeat(12)}`
  const items = [`Use\n\x1b[31m${key.slice(0, 20)}\x1b[0m${key.slice(20)}`, 'x'.repeat(5_000), ' ']
  const [first, second, third] = read('items', [codex('item.started', items.map((text) => ({ text })))]) // prettier-ignore
  expect(first![0]).toMatch(/^Use \S*redacted/)
  expect(first![0]).not.toContain('a1B2')
  expect(second![0]).toHaveLength(300)
  expect(third![0]).toBe('A step without words')
})

test('whatever a program sends, reading it never throws, and what the parser says stays the same', async () => {
  const odd = fc.oneof(fc.jsonValue(), fc.constantFrom(null, [], {}, 'x', 7))
  const lineArb = fc.oneof(
    fc.string(),
    odd.map((items) => codex('item.updated', items)),
    odd.map((item) => JSON.stringify({ type: 'item.started', item, note: '"todo_list"' })),
    odd.map((input) => use('TodoWrite', input)),
    odd.map((todos) => use('TodoWrite', { todos })),
    odd.map((one) => use('TodoWrite', { todos: [one, { content: 'Read', status: one }] })),
    odd.map((task) => result({ task, subject: 1 })),
    odd.map((statusChange) => result({ success: true, taskId: '1', statusChange })),
    fc.constant('{"type":"item.started","todo_list"'),
    odd.map((text) => JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } })), // prettier-ignore
    fc.string({ unit: fc.constantFrom('My steps:\n', '- [ ] ', '- [x] a\n', '```', '> ', '\t', 'b\n') }).map((text) => JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } })), // prettier-ignore
    odd.map((item) => JSON.stringify({ type: 'item.started', item })),
  )
  const errors: unknown[] = []
  await fc.assert(
    fc.asyncProperty(
      fc.array(lineArb),
      fc.constantFrom('tools' as const, 'items' as const),
      async (lines, as) => {
        // prettier-ignore
        const keeper = new StepKeeper(as, 'run', {
        read: () => null as never,
        // A database that takes nothing isn't worth a turn either.
        submit: () => Promise.reject(new Error('full')),
        onError: (error) => {
          errors.push(error)
          throw new Error('nobody listens')
        },
      })
        const seen: string[] = []
        const parser = listened({ parse: (line: string) => (seen.push(line), []), stats: { unknown: 0, malformed: 0 } }, keeper) // prettier-ignore
        for (const line of lines) expect(parser.parse(line)).toEqual([])
        expect(seen).toEqual(lines)
        keeper.end()
        await Promise.resolve()
      },
    ),
  )
  expect(errors.every((error) => error instanceof Error && error.message === 'full')).toBe(true)
})
