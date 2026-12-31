import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// How full Claude Code's chat is, made up from what the real one printed (context/*.jsonl). A turn: `[size:N]` in the message ends with
// N tokens; with `[shortens]` it shortens its chat in the middle, from N tokens to 88,000. `/compact` sums up, unless its words hold
// `[short]`, `[refused]` or `[slow]` (waits to be stopped); It had 248,000 tokens then, and `/context` says 72k, or nothing with
// SCORE_CODING_FAKE_CONTEXT=silent. With `[shortens] [ends]` a turn ends right after its chat was shortened.
const here = dirname(fileURLToPath(import.meta.url))
const MODEL = 'claude-opus-5-6'
const print = (record) => process.stdout.write(`${JSON.stringify(record)}\n`)
const recorded = (name) =>
  readFileSync(join(here, 'context', `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line && !line.startsWith('{"_'))
    .map((line) => JSON.parse(line))

const sizeOf = (prompt) =>
  Number([...prompt.split('\n\nRoom context:')[0].matchAll(/\[size:(\d+)\]/g)].at(-1)?.[1] ?? 0)

/** Whether this start is one of these. */
export const isContext = (prompt) =>
  /^\/(?:compact|context)(?:\s|$)/.test(prompt) || sizeOf(prompt) > 0

export async function playContext(prompt, args) {
  const session = args.includes('--resume')
    ? args[args.indexOf('--resume') + 1]
    : '00000000-0000-4000-8000-0000000000c1'
  const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : MODEL
  const say = (record) => print({ ...record, session_id: session })
  if (prompt.startsWith('/compact')) {
    const words = prompt.slice('/compact'.length).trim()
    if (words.includes('[slow]')) {
      say({ type: 'system', subtype: 'status', status: 'compacting' })
      await new Promise((resolve) => setTimeout(resolve, 120_000))
    }
    const lines = recorded(
      words.includes('[short]') || words.includes('[refused]') ? 'too-short' : 'compact',
    )
    // Long enough for a page to show that it is at it.
    await new Promise((resolve) =>
      setTimeout(resolve, Number(process.env.SCORE_CODING_FAKE_COMPACT_MS ?? 0)),
    )
    for (const line of lines)
      say(
        JSON.parse(
          words.includes('[refused]')
            ? JSON.stringify(line).replaceAll(
                'Not enough messages to compact.',
                'Error during compaction',
              )
            : JSON.stringify(line)
                .replace(/"pre_tokens":\d+/, '"pre_tokens":248000')
                .replaceAll(
                  'Remember the word',
                  `Keep: ${words.replaceAll('"', '')}. Remember the word`,
                ),
        ),
      )
    return
  }
  if (prompt.startsWith('/context')) {
    if (process.env.SCORE_CODING_FAKE_CONTEXT === 'silent') return
    for (const line of recorded('size-after'))
      say(JSON.parse(JSON.stringify(line).replaceAll('8.9k / 100k (9%)', '72k / 400k (18%)')))
    return
  }
  const size = sizeOf(prompt)
  const usage = (tokens) => ({
    ...{ input_tokens: 2, cache_creation_input_tokens: 1_000 },
    ...{ cache_read_input_tokens: tokens - 1_002, output_tokens: 0 },
  })
  const text = (words, tokens) =>
    say({
      type: 'assistant',
      message: {
        role: 'assistant',
        model,
        content: [{ type: 'text', text: words }],
        usage: usage(tokens),
      },
      parent_tool_use_id: null,
    })
  say({ type: 'system', subtype: 'init', model })
  // A message of a sub-agent: it has a chat of its own.
  say({
    type: 'assistant',
    message: { role: 'assistant', model, content: [], usage: usage(5_000) },
    parent_tool_use_id: 'toolu_sub',
  })
  const shortens = prompt.includes('[shortens]')
  text(
    shortens
      ? 'I’ll look through the form first and list what is there.'
      : 'The first page has the three colours we chose.',
    size,
  )
  if (shortens) {
    const [status, ended, boundary, summary] = (() => {
      const all = recorded('by-itself')
      const at = all.findIndex((line) => line.subtype === 'compact_boundary')
      return [
        { type: 'system', subtype: 'status', status: 'compacting' },
        { type: 'system', subtype: 'status', status: null, compact_result: 'success' },
        { ...all[at], compact_metadata: { ...all[at].compact_metadata, pre_tokens: size } },
        all.slice(at).find((line) => line.isSynthetic),
      ]
    })()
    for (const line of [status, ended, boundary, summary]) say(line)
    if (!prompt.includes('[ends]'))
      text(
        'The form has four pages. The third one can go: it asks for what the first one knows already.',
        88_000,
      )
  }
  say({
    type: 'result',
    ...{ subtype: 'success', is_error: false, num_turns: 1, total_cost_usd: 0.001 },
    result: shortens
      ? 'The form has four pages. The third one can go: it asks for what the first one knows already.'
      : 'The first page has the three colours we chose.',
    usage: usage(size),
    modelUsage: {
      [model]: {
        ...{ inputTokens: 100, outputTokens: 100, cacheReadInputTokens: 1_000 },
        ...{ cacheCreationInputTokens: 100, costUSD: 0.001, contextWindow: 1_000_000 },
      },
    },
  })
}
