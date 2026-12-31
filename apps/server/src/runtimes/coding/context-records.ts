import { z } from 'zod'
import type { CodingEvent } from './types.ts'

// What Claude Code tells of how full its chat is and of shortening it (2.1.358, recorded 2026-12-31,
// docs/runbooks/context-size-real-check.md). Nothing here decides a turn: an odd record only leaves the size unknown.

const Count = z.number().finite().nonnegative()
const Said = z.object({
  type: z.literal('assistant'),
  // A message of a sub-agent has a chat of its own.
  parent_tool_use_id: z.null().optional(),
  message: z.object({
    model: z.string().min(1).max(200),
    usage: z.object({
      input_tokens: Count,
      output_tokens: Count.optional(),
      cache_creation_input_tokens: Count.nullish(),
      cache_read_input_tokens: Count.nullish(),
    }),
  }),
})
const Shortened = z.object({
  type: z.literal('system'),
  subtype: z.literal('compact_boundary'),
  compact_metadata: z.object({ trigger: z.string(), pre_tokens: Count.optional() }),
})
const NotShortened = z.object({
  type: z.literal('system'),
  subtype: z.literal('status'),
  compact_result: z.literal('failed'),
  compact_error: z.string().optional(),
})
const Text = z.object({ type: z.literal('text'), text: z.string() })
const Summary = z.object({
  type: z.literal('user'),
  isSynthetic: z.literal(true),
  parent_tool_use_id: z.null().optional(),
  message: z.object({ content: z.union([z.string(), z.array(z.unknown())]) }),
})
const Windows = z.object({
  type: z.literal('result'),
  modelUsage: z.record(
    z.string(),
    z.object({ contextWindow: z.number().int().positive(), canonicalModel: z.string().optional() }),
  ),
})
/** The program's own words where no model spoke. */
const SYNTHETIC = '<synthetic>'

/** Without what the program says to itself around it: its reminders, and where its own record of the chat lies. */
export function summaryWords(text: string): string {
  const own = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>\s*/g, '')
  const begin = /^Summary:[ \t]*\n?/m.exec(own)
  const words = begin ? own.slice(begin.index + begin[0].length) : own
  return words
    .replace(
      /(?:^|\n)(?:If you need specific details from before compaction|Continue the conversation from where it left off)[\s\S]*$/,
      '',
    )
    .trim()
}

/** The size in the answer to `/context`, as "**Tokens:** 8.9k / 100k (9%)". */
export function sizeSaid(text: string): number | null {
  const found = /\*\*Tokens:\*\*\s*([\d.,]+)\s*([kKmM]?)\s*\//.exec(text)
  if (!found) return null
  const number = Number(found[1]!.replaceAll(',', ''))
  const unit = found[2]!.toLowerCase()
  const size = Math.round(number * (unit === 'k' ? 1_000 : unit === 'm' ? 1_000_000 : 1))
  return Number.isSafeInteger(size) ? size : null
}

/** Reads each record beside the parser. One for each stream. */
export function createContextReader(): (value: unknown) => CodingEvent[] {
  let model: string | null = null
  /** The next message of the program itself is the summary. */
  let awaitsSummary = false
  return (value) => {
    const said = Said.safeParse(value)
    if (said.success) {
      const { usage, model: speaks } = said.data.message
      const used =
        usage.input_tokens +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0)
      if (speaks === SYNTHETIC || used === 0) return []
      model = speaks
      awaitsSummary = false
      return [{ kind: 'size', used: Math.round(used + (usage.output_tokens ?? 0)), model }]
    }
    const shortened = Shortened.safeParse(value)
    if (shortened.success) {
      awaitsSummary = true
      const { trigger, pre_tokens: before } = shortened.data.compact_metadata
      return [
        {
          kind: 'shortened',
          byYou: trigger === 'manual',
          before: before === undefined ? null : Math.round(before),
        },
      ]
    }
    const summary = awaitsSummary ? Summary.safeParse(value) : null
    if (summary?.success) {
      awaitsSummary = false
      const { content } = summary.data.message
      const texts =
        typeof content === 'string'
          ? [content]
          : content.flatMap((block) => Text.safeParse(block).data?.text ?? [])
      const text = summaryWords(texts.join('\n\n'))
      return text === '' ? [] : [{ kind: 'summary', text }]
    }
    const failed = NotShortened.safeParse(value)
    if (failed.success) return [{ kind: 'not_shortened', said: failed.data.compact_error ?? null }]
    const windows = Windows.safeParse(value)
    if (windows.success) {
      const each = Object.entries(windows.data.modelUsage)
      // Several: those of its sub-agents too. Which one the chat is on is told by its last message.
      const own =
        each.find(([name, { canonicalModel }]) => name === model || canonicalModel === model) ??
        each.find(([name]) => model !== null && name.startsWith(`${model}[`)) ??
        (each.length === 1 ? each[0] : undefined)
      return own ? [{ kind: 'window', tokens: own[1].contextWindow }] : []
    }
    return []
  }
}
