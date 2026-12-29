// Codex 0.170.0 has no tool for a to-do list, so it writes its steps into its messages as a Markdown checklist (decision 260). A person
// may ask for a checklist of their own, such as for packing, so only one under this very line is taken for the agent's steps.

export const STEPS_HEAD = 'My steps:'

/** One step alone is no list. */
const LEAST = 2

const HEAD = /^ {0,3}(?:#{1,6} +)?[*_]{0,3}my steps(?::[*_]{0,3}|[*_]{1,3}:) *$/i
const MAY_HAVE = /my steps/i
const FENCE = /^ *(`{3,}|~{3,})(.*)$/
const ITEM = /^( *)(?:[-*+]|\d{1,9}[.)]) +\[(.)\] +(\S.*)$/u

export interface StepChecklist {
  /** From the first sign of its head to the end of its last line, without the line break. */
  start: number
  end: number
  items: { text: string; isDone: boolean }[]
}

/** The agent's own lists in what it wrote, in their order. Never from code or a quote. */
export const stepChecklists = (message: string): StepChecklist[] => readChecklists(message).lists

/** `open`: the list under the newest head, when nothing but its steps came after it; it may have none yet. */
export function readChecklists(message: string): {
  lists: StepChecklist[]
  open: StepChecklist | null
} {
  if (!MAY_HAVE.test(message)) return { lists: [], open: null }
  const found: StepChecklist[] = []
  /** The list under the head, while it goes on. */
  let list: StepChecklist | null = null
  let indent = 0
  let fence: string | null = null
  let next = 0
  for (const raw of message.split('\n')) {
    const start = next
    next += raw.length + 1
    const line = raw.replace(/\r$/, '').replaceAll('\t', '    ')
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
      list = { start, end: start + raw.length, items: [] }
      continue
    }
    if (list === null || line.trim() === '') continue
    const { items }: StepChecklist = list
    // What belongs to a step stands further in.
    if (items.length > 0 && line.search(/\S/) > indent) {
      list.end = start + raw.length
      continue
    }
    const [, before = '', mark = '', text = ''] = ITEM.exec(line) ?? []
    if (text === '' || before.length > 3 || (items.length > 0 && before.length < indent)) {
      list = null
      continue
    }
    indent = before.length
    items.push({ text, isDone: /x/i.test(mark) })
    list.end = start + raw.length
    if (items.length === LEAST) found.push(list)
  }
  return { lists: found, open: list }
}

/** What else was written; the empty lines after a list go with it. */
export function withoutChecklists(message: string, lists = stepChecklists(message)): string {
  let left = ''
  let from = 0
  for (const list of lists) {
    left += message.slice(from, list.start)
    from = list.end + /^\s*/.exec(message.slice(list.end))![0].length
  }
  return left + message.slice(from)
}
