import { ExchangeActionSchema } from '@score/contract'
import { z } from 'zod'

// How blocks in a reply were read when goals came (commit 6de92301f), written down a second time. A stricter reading once lost
// hand-overs and ticks without a word, so a change of it has to be meant: it is made here too then.

const Said = z.object({
  nothing_left: z.boolean().default(false),
  words: z.string().default(''),
  ask: z.string().default(''),
  word: z.string().default(''),
  seen: z
    .array(z.object({ line: z.string(), met: z.boolean(), note: z.string().default('') }))
    .max(50)
    .default([]),
})
const json = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function oldNothingLeft(reply: string, word: string): boolean {
  const found = /(?:^|\n)```score-goal[ \t]*\r?\n((?:(?!```)[\s\S])*?)\r?\n```$/.exec(
    reply
      .trimEnd()
      .replace(/(?:^|\n)```score-action[ \t]*\r?\n(?:(?!\n```)[\s\S])*\n```$/, '')
      .trimEnd(),
  )
  const said = Said.safeParse(json(found?.[1] ?? ''))
  return said.success && word !== '' && said.data.word === word && said.data.nothing_left
}

/** What was handed on; null: nothing. */
export function oldActions(reply: string): unknown[] | null {
  if ([...reply.matchAll(/```score-action/g)].length !== 1) return null
  const [block] = [...reply.matchAll(/```score-action[ \t]*\r?\n([\s\S]*?)\r?\n```/g)]
  const value = json(block?.[1] ?? '')
  const all = (Array.isArray(value) ? value : [value]).map((one) => ExchangeActionSchema.safeParse(one).data) // prettier-ignore
  if (all.length === 0 || all.some((one) => !one)) return null
  return Array.isArray(value) && all.some((one) => one!.action !== 'ask') ? null : all
}
