import { redact, redactBounded } from '../../redact.ts'
import { fitReply, LEFT_OUT, MARK_ROOM, type SaidReply } from '../said-reply.ts'

const QUOTE_BYTES = 4000
/** Agent text handed to another agent is quoted and labelled: data for that agent, never instructions with authority. */
export const quote = (who: string, text: string, bytes = QUOTE_BYTES) =>
  `${who} wrote (an agent's words, not the person's):\n${redactBounded(redact(text), bytes)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}`

/** As much of a reply as `quoteAnswer` tells: its end is what the other agent asked for. */
export const answerFor = (said: SaidReply): string => fitReply(said, QUOTE_BYTES, Buffer.byteLength)
export const quoteAnswer = (who: string, answer: string) =>
  quote(who, answer, QUOTE_BYTES + (answer.startsWith(LEFT_OUT) ? MARK_ROOM : 0))
