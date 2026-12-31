import { CHOICE_CHARS, MAX_CHOICES, type TaskNeedKind, type TaskOutcome } from '@score/contract'

// How an agent without Score's two tools says that its task ended (RT.U5-6): one line of its own, the very last of its last reply.
// It reads as plain words in the chat, and needs nothing of the program. A success is exactly `TASK DONE` and not a sign more; whatever
// could be a quote, an example or a list of what is still to do says nothing, and then the person looks. What stays: an agent that
// copies such a line bare, as its own last one, is taken at its word.

export interface Said {
  outcome: TaskOutcome | null
  need: Extract<TaskNeedKind, 'question' | 'partly' | 'couldnt'> | null
  text: string
  choices: string[]
}

export const TOLD_LINE =
  ' End your last reply with one plain line that says how it went: exactly “TASK DONE” and nothing else on it, or “TASK PARTLY: what is missing”, “TASK COULD NOT: why”, “TASK QUESTION: what you need to know” (you may offer answers after it, each behind a “|”). No list sign, quote, bold or code around it, and nothing after it. Say DONE only when all of it is done as asked. Without that line nobody knows, and the person has to look.'

const LINE = /^TASK (?:(DONE)|(PARTLY|COULD NOT|QUESTION)[ \t]*(?:[:.–—-][ \t]*(.*))?)$/
/** Also with signs in front: such a line says that the last one isn't the only word on it. */
const LOOKS_LIKE = /^[\s>*_`~#+\-\d.)[\]]*TASK (DONE|PARTLY|COULD NOT|QUESTION)\b/
const FENCE = /^[\s>]*(`{3,}|~{3,})/

/** Whether a block of code is still open at the end. */
function inCode(lines: readonly string[]): boolean {
  let open: string | null = null
  for (const line of lines) {
    const fence = FENCE.exec(line)?.[1]
    if (fence === undefined) continue
    if (open === null) open = fence
    else if (fence[0] === open[0] && fence.length >= open.length) open = null
  }
  return open !== null
}

export const cleanChoices = (texts: readonly string[]): string[] =>
  [
    ...new Set(texts.map((text) => text.trim().slice(0, CHOICE_CHARS).trim()).filter(Boolean)),
  ].slice(0, MAX_CHOICES)

/** Whether anything in it looks like such a line, also one that doesn't count. */
export const namesOutcome = (reply: string): boolean =>
  reply.split(/\r?\n/).some((line) => LOOKS_LIKE.test(line))

/** Null: the reply doesn't say how it ended. Two such lines contradict each other, so they say nothing either. */
export function lastLine(reply: string): Said | null {
  const lines = reply.trimEnd().split(/\r?\n/)
  if (lines.filter((line) => LOOKS_LIKE.test(line)).length !== 1) return null
  const found = LINE.exec(lines.at(-1)!)
  // Right below a quote a plain line still belongs to it.
  if (!found || inCode(lines) || /^\s*>/.test(lines.at(-2) ?? '')) return null
  const before = lines.slice(0, -1).join('\n').trim()
  const rest = (found[3] ?? '').trim()
  switch (found[1] ?? found[2]) {
    case 'DONE':
      return { outcome: 'done', need: null, text: before, choices: [] }
    case 'QUESTION': {
      const [question = '', ...choices] = rest.split('|')
      // Nobody can answer a question that isn't there.
      if (!question.trim()) return null
      return {
        outcome: null,
        need: 'question',
        text: question.trim(),
        choices: cleanChoices(choices),
      }
    }
    default: {
      const kind = found[2] === 'PARTLY' ? 'partly' : 'couldnt'
      return { outcome: kind, need: kind, text: [rest, before].filter(Boolean).join('\n\n'), choices: [] } // prettier-ignore
    }
  }
}
