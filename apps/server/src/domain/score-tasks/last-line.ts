import { CHOICE_CHARS, MAX_CHOICES, type TaskNeedKind, type TaskOutcome } from '@score/contract'

// How an agent without Score's two tools says that its task ended (RT.U5-6): one line of its own at the end of its last reply.
// It reads as plain words in the chat, and needs nothing of the program. Whatever isn't exactly such a line says nothing.

export interface Said {
  outcome: TaskOutcome | null
  need: Extract<TaskNeedKind, 'question' | 'partly' | 'couldnt'> | null
  text: string
  choices: string[]
}

export const TOLD_LINE =
  ' End your last reply with one line of its own that says how it went: “TASK DONE”, “TASK PARTLY: what is missing”, “TASK COULD NOT: why”, or “TASK QUESTION: what you need to know” (you may offer answers after it, each behind a “|”). Say DONE only when all of it is done as asked. Without that line nobody knows, and the person has to look.'

const LINE =
  /^[*_`]*TASK (DONE|PARTLY|COULD NOT|QUESTION)\b[*_`]*[ \t]*(?:[:.–—-][*_`]*[ \t]*(.*))?$/
const LOOKS_LIKE = /^[*_`>\s]*TASK (DONE|PARTLY|COULD NOT|QUESTION)\b/

export const cleanChoices = (texts: readonly string[]): string[] =>
  [
    ...new Set(texts.map((text) => text.trim().slice(0, CHOICE_CHARS).trim()).filter(Boolean)),
  ].slice(0, MAX_CHOICES)

/** Null: the reply doesn't say how it ended. Two such lines contradict each other, so they say nothing either. */
export function lastLine(reply: string): Said | null {
  const lines = reply.trimEnd().split(/\r?\n/)
  if (lines.filter((line) => LOOKS_LIKE.test(line)).length !== 1) return null
  const found = LINE.exec(lines.at(-1)!.trim())
  if (!found) return null
  const before = lines.slice(0, -1).join('\n').trim()
  const rest = (found[2] ?? '').replace(/[*_`]+$/, '').trim()
  switch (found[1]) {
    case 'DONE':
      return { outcome: 'done', need: null, text: before || rest, choices: [] }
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
      const kind = found[1] === 'PARTLY' ? 'partly' : 'couldnt'
      return { outcome: kind, need: kind, text: [rest, before].filter(Boolean).join('\n\n'), choices: [] } // prettier-ignore
    }
  }
}
