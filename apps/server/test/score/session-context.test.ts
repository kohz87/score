import fc from 'fast-check'
import { expect, test } from 'vitest'
import { SessionContextReadingSchema } from '@score/contract'
import {
  estimateTokens,
  historyBytes,
  requestTokens,
  specBytes,
} from '../../src/runtimes/score/context.ts'
import { sessionContextOf } from '../../src/runtimes/score/session-context.ts'
import type { TurnTools } from '../../src/runtimes/score/types.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import { handChat } from './compact-by-hand-helpers.ts'
import { engineSuite } from './engine-helpers.ts'

engineSuite()

type Facts = Parameters<typeof sessionContextOf>[1]
const NONE: Pick<Facts, 'system' | 'tools' | 'window'> = {
  ...{ system: { persona: '', instructions: '' }, tools: [], window: null },
}
const readOf = ({ db, chat }: ReturnType<typeof handChat>, own: Partial<Facts> = {}) => {
  const { agentId, sessionId } = chat
  const read = db.read((sqlite) =>
    sessionContextOf(sqlite, { agentId, sessionId, ...NONE, ...own }),
  )
  return read && SessionContextReadingSchema.parse(read)
}
const sum = (read: ReturnType<typeof readOf>) =>
  read!.parts.reduce((total, part) => total + part.tokens, 0)

const text = fc.oneof(
  fc.constant(''),
  fc.string({ unit: 'grapheme', maxLength: 60 }),
  fc.constant('é\n# x\n'.repeat(300)),
)
const spec = fc.record({
  name: fc.constantFrom('shell', 'orch_start', 'mcp_docs_find', 'mcp_docs_read'),
  // Together as large as the lists of outside servers: they alone can push old turns out.
  description: fc.oneof(text, fc.constant('é\n# x\n'.repeat(1500))),
  parameters: fc.constant({ type: 'object' as const }),
})
const factsOf = fc.record({
  system: fc.record({
    ...{ persona: text, instructions: text, skills: text, memory: text, helpers: text },
    workspace: fc.constantFrom(null, { network: true }, { network: false }),
    rules: fc.constantFrom(
      null,
      { text: 'Be kind.', problem: null },
      { text: null, problem: 'Unread.' },
    ),
  }),
  tools: fc.uniqueArray(spec, { selector: (tool) => tool.name }),
  window: fc.option(fc.integer({ min: 3000, max: 40_000 })),
})

test('R4-4a: the parts together are the estimate of the request that the next turn really sends', async () => {
  const seen = { compared: 0, small: 0, summary: 0, pushedOut: 0 }
  await fc.assert(
    fc.asyncProperty(
      factsOf,
      fc.integer({ min: 1, max: 9 }),
      fc.option(fc.integer({ min: 1, max: 3 })),
      fc.integer({ min: 0, max: 3 }),
      async (facts, turns, keep, more) => {
        const tools: TurnTools = {
          offer: () => ({ specs: facts.tools, run: () => Promise.reject(new Error('No tool')) }),
        }
        const made = handChat({
          window: facts.window,
          // It can't make room by itself, so the turn sends what fits.
          summary: () => [{ fail: 'bad_request' }],
          engine: {
            runTurn: (turn, deps) => runTurn({ ...turn, ...facts.system }, { ...deps, tools }),
          },
        })
        await made.talk(turns)
        if (keep !== null) await made.compact(keep)
        await made.talk(more, 50)
        const read = readOf(made, facts)!
        const input = 'n'
        const { requests } = await made.play('next', input)
        const sent = requests.at(-1)
        if (!sent) return
        const size = requestTokens(sent.system, sent.messages, specBytes(sent.tools))
        // The new message is one byte. It may take one token more, and with a summary alone two line breaks go before it.
        const most =
          facts.window === null ? Infinity : historyBytes([{ windowTokens: facts.window }])! / 3
        if (Math.abs(size - most) <= 2) return
        expect(size - sum(read)).toBeGreaterThanOrEqual(0)
        expect(size - sum(read)).toBeLessThanOrEqual(1)
        seen.compared += 1
        if (facts.window !== null) seen.small += 1
        if (made.summaries().length > 0) seen.summary += 1
        // Without the tools the same chat would have kept more: the range in which a meter that forgets them is wrong.
        const said = (own: ReturnType<typeof readOf>) =>
          own!.parts.find(({ kind }) => kind === 'conversation')?.tokens ?? 0
        if (said(readOf(made, { ...facts, tools: [] })) > said(read) + 10) seen.pushedOut += 1
      },
    ),
    { numRuns: 60 },
  )
  expect(seen.compared).toBeGreaterThan(30)
  expect(seen.small).toBeGreaterThan(10)
  expect(seen.summary).toBeGreaterThan(5)
  expect(seen.pushedOut).toBeGreaterThan(5)
}, 60_000)

test('each text is counted under its own name, and an empty one isn’t listed', () => {
  const made = handChat()
  expect(readOf(made)).toBeNull()
  return made.talk(1).then(() => {
    expect(readOf(made)!.parts.map(({ kind }) => kind)).toEqual(['system_prompt', 'conversation'])
    const words = (n: number) => 'abc '.repeat(n * 3)
    const tool = (name: string, n: number) => ({ name, description: words(n), parameters: {} })
    const read = readOf(made, {
      system: {
        ...{
          persona: words(100),
          instructions: words(200),
          rules: { text: words(300), problem: null },
        },
        ...{ skills: words(400), memory: words(500), helpers: words(600) },
      },
      tools: [tool('shell', 700), tool('mcp_docs_find', 800)],
      window: 100_000,
    })!
    const near: Record<string, number> = {
      ...{ rules: 2000, skills: 1600, memory: 2000, subagent_definitions: 2400 },
      ...{ tool_definitions: 2800, mcp: 3200 },
    }
    expect(read.parts).toHaveLength(8)
    for (const { kind, tokens } of read.parts)
      if (near[kind]) expect(Math.abs(tokens - near[kind])).toBeLessThan(60)
    expect(read).toMatchObject({ window: 100_000, autoCompactAt: 80_000, model: 'example-large' })
    expect(read).toMatchObject({ source: 'local_estimate', used: sum(read) })
  })
})

test('the reported number counts until something is taken back or summarised', async () => {
  const made = handChat()
  await made.talk(3)
  await made.play('a')
  const said = estimateTokens('Fine.'.length)
  const reported = { source: 'provider_usage_plus_estimate', used: 100 + said }
  expect(readOf(made)).toMatchObject(reported)
  await made.talk(1, 10)
  const later = readOf(made)!
  expect(later.source).toBe('provider_usage_plus_estimate')
  expect(later.used).toBeGreaterThan(1000)
  // The call of `a` is still there, but its number was followed by a text that is gone.
  made.chat.undo('m10')
  expect(readOf(made)).toMatchObject({ source: 'local_estimate', used: sum(readOf(made)) })
  await made.play('b')
  expect(readOf(made)).toMatchObject(reported)
  made.chat.undo('b')
  const undone = readOf(made)!
  expect(undone).toMatchObject({ source: 'local_estimate', used: sum(undone) })
  expect(undone.used).not.toBe(reported.used)
  await made.play('c')
  expect(await made.compact(1)).toMatchObject({ status: 'compacted' })
  const short = readOf(made)!
  expect(short).toMatchObject({ source: 'local_estimate', used: sum(short) })
  await made.play('d')
  expect(readOf(made)).toMatchObject(reported)
})
