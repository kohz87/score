import type { Said } from '../../../domain/work-status/step-list.ts'

// Codex 0.170.0 has no tool for a to-do list, so it writes its steps into its messages as a Markdown checklist (decision 260). A person
// may ask for a checklist of their own, such as for packing, so only one under this very line is taken for the agent's steps.

export const STEPS_HEAD = 'My steps:'

/** A longer message is no place to look for a few steps. */
const MOST_CHARS = 32_000
/** One step alone is no list. */
const LEAST = 2

const HEAD = /^ {0,3}(?:#{1,6} +)?[*_]{0,3}my steps:?[*_]{0,3}:? *$/i
const FENCE = /^ *(`{3,}|~{3,})(.*)$/
const ITEM = /^( *)(?:[-*+]|\d{1,9}[.)]) +\[(.)\] +(\S.*)$/u

/** As the words stand on the card: without their number and Markdown's signs. */
const words = (text: string) =>
  text
    .replace(/^\d{1,3}[.)] +/, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')

/** The agent's own steps in one of its messages, the last ones when it wrote them twice; null: none. Never from code or a quote. */
export function checklistIn(message: string): Said[] | null {
  if (message.length > MOST_CHARS) return null
  let found: Said[] | null = null
  /** The list under the head, while it goes on. */
  let list: Said[] | null = null
  let indent = 0
  let fence: string | null = null
  for (const raw of message.split(/\r?\n/)) {
    const line = raw.replaceAll('\t', '    ')
    const [, marks = '', rest = ''] = FENCE.exec(line) ?? []
    if (fence !== null) {
      if (marks.startsWith(fence) && rest.trim() === '') fence = null
      continue
    }
    if (marks !== '' && !(marks.startsWith('`') && rest.includes('`'))) {
      ;[fence, list] = [marks, null]
      continue
    }
    if (HEAD.test(line)) {
      list = []
      continue
    }
    if (list === null || line.trim() === '') continue
    const [, before = '', mark = '', text = ''] = ITEM.exec(line) ?? []
    // What belongs to a step stands further in.
    if (list.length > 0 && line.search(/\S/) > indent) continue
    if (text === '' || before.length > 3 || (list.length > 0 && before.length < indent)) {
      list = null
      continue
    }
    indent = before.length
    list.push({ text: words(text), state: /x/i.test(mark) ? 'done' : 'to_do' })
    if (list.length >= LEAST) found = list
  }
  return found
}
