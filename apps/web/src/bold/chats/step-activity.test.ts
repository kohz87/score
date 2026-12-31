import type { Message, MessagePart } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { activityRows, stepCount } from './step-activity.ts'

const rowsOf = (messages: readonly Message[]) => activityRows(messages, (id) => id)

function message(over: Partial<Message> & Pick<Message, 'id'>, parts: MessagePart[]): Message {
  return {
    roomId: 'r1',
    author: { kind: 'agent', agentId: 'builder' },
    to: [],
    parts,
    createdAt: '2026-12-22T10:00:00.000Z',
    streaming: false,
    refs: [],
    ...over,
  }
}

function tool(over: Partial<Extract<MessagePart, { kind: 'tool' }>> = {}): MessagePart {
  return { kind: 'tool', tool: 'read_file', args: 'src/a.ts', result: null, status: 'ok', ...over }
}

test('rows: every tool call in message then part order, with its agent and verb', () => {
  const rows = rowsOf([
    message({ id: 'm1' }, [
      { kind: 'text', text: 'hi' },
      tool({ tool: 'grep', args: 'needle' }),
      tool(),
    ]),
    message({ id: 'm2', author: { kind: 'you' } }, [tool({ tool: 'bash', args: 'ls' })]),
  ])
  expect(rows).toEqual([
    { key: 'm1:1', agentId: 'builder', verb: 'Search', target: 'needle', status: 'ok' },
    { key: 'm1:2', agentId: 'builder', verb: 'Read', target: 'src/a.ts', status: 'ok' },
    { key: 'm2:0', agentId: null, verb: 'Command', target: 'ls', status: 'ok' },
  ])
})

test('the count of the tab is the number of rows, whatever the messages hold', () => {
  const part = fc.constantFrom<MessagePart>(
    { kind: 'text', text: 'hi' },
    tool(),
    tool({ tool: 'bash' }),
  )
  fc.assert(
    fc.property(fc.array(fc.array(part, { maxLength: 6 }), { maxLength: 6 }), (parts) => {
      const messages = parts.map((list, index) => message({ id: `m${index}` }, list))
      expect(stepCount(messages)).toBe(rowsOf(messages).length)
    }),
  )
})

test('a running call in a finished message reads ok; in a streaming one it stays running', () => {
  const rows = rowsOf([
    message({ id: 'done', streaming: false }, [tool({ status: 'running' })]),
    message({ id: 'live', streaming: true }, [tool({ status: 'running' })]),
    message({ id: 'bad', streaming: false }, [tool({ status: 'error' })]),
    message({ id: 'above', streaming: false, goesOn: true }, [tool({ status: 'running' })]),
  ])
  expect(rows.map((row) => row.status)).toEqual(['ok', 'running', 'error', 'running'])
})

test('a message with no tool calls gives no rows', () => {
  expect(rowsOf([message({ id: 'm' }, [{ kind: 'text', text: 'only text' }])])).toEqual([])
})

test('property: keys are unique for messages with unique ids, whatever the part counts', () => {
  const ids = fc.uniqueArray(fc.stringMatching(/^[a-z:0-9]{1,6}$/), { minLength: 1, maxLength: 6 })
  fc.assert(
    fc.property(
      ids,
      fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 6, maxLength: 6 }),
      (messageIds, counts) => {
        const messages = messageIds.map((id, index) =>
          message(
            { id },
            Array.from({ length: counts[index] ?? 0 }, () => tool()),
          ),
        )
        const rows = rowsOf(messages)
        expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length)
        expect(rows.length).toBe(
          counts.slice(0, messageIds.length).reduce((sum, count) => sum + count, 0),
        )
      },
    ),
    { numRuns: 200 },
  )
})
