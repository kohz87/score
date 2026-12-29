import {
  readChecklists,
  stepChecklists,
  withoutChecklists,
  type Message,
  type MessagePart,
} from '@score/contract'

// Codex writes its whole list of steps anew after each step (decision 260). The chat shows the newest one; the ones before it
// stand with the steps of the reply. Only the drawing changes: the message, what is copied and what the phone gets stay whole.

/** The earlier lists of a reply, drawn as one line among its thoughts and steps. */
export type ListsPart = Extract<MessagePart, { kind: 'thinking' }> & { lists: number }
export const isLists = (part: MessagePart): part is ListsPart => 'lists' in part

/** The line that is being written may become the head of the next list. */
const mayBeHead = (line: string) =>
  line !== '' && 'mysteps:'.startsWith(line.toLowerCase().replace(/[ #*_]+/g, ''))
/** It may become the next step of a list, or stands further in and so belongs to the last one. */
const goesOn = (line: string) =>
  /^\s/.test(line) || /^(?:[-*+]|\d{1,9}[.)]?)?(?: +(?:\[(?:.(?:\](?: .*)?)?)?)?)?$/u.test(line)

/** At the end of a text: where the list begins that is being written, and a line that may be the head of one. Null: none. */
function writtenNow(text: string): { begins: number | null; head: number | null } {
  const at = text.lastIndexOf('\n') + 1
  const line = text.slice(at)
  const { open } = readChecklists(text.slice(0, at))
  return { begins: open && goesOn(line) ? open.start : null, head: mayBeHead(line) ? at : null }
}

/** How many lines, and how long the last one is: a list as big as the one before it can take its place. */
const sizeOf = (text: string, { start, end }: { start: number; end: number }) => {
  const lines = text.slice(start, end).split('\n')
  return { lines: lines.length, last: lines.at(-1)!.length }
}

/** A text without all its lists but the newest, and those. While the next one is being written the last whole one stays. */
export function newestList(text: string, isWriting: boolean): { text: string; earlier: string[] } {
  const lists = stepChecklists(text)
  const { begins, head } =
    isWriting && lists.length > 0 ? writtenNow(text) : { begins: null, head: null }
  // Only under a list that ended already: its own last line isn't held back.
  let shown = head === null || head < lists.at(-1)!.end ? text : text.slice(0, head)
  const before = lists.findLast(({ start }) => begins !== null && start < begins)
  if (begins !== null && before) {
    const last = lists.at(-1)!
    const [had, has] = [sizeOf(text, before), sizeOf(text, last)]
    const isWhole =
      last.start === begins &&
      (has.lines > had.lines || (has.lines === had.lines && has.last >= had.last))
    if (!isWhole) {
      shown = text.slice(0, begins)
      if (last.start === begins) lists.pop()
    }
  }
  const earlier = lists.slice(0, -1)
  return {
    text: withoutChecklists(shown, earlier),
    earlier: earlier.map((list) => text.slice(list.start, list.end)),
  }
}

/** The reply as the chat draws it. Where nothing was done after a list it is none of the agent's own, so it stays as it is. */
export function withNewestList(message: Message): Message {
  const { parts, streaming } = message
  if (!parts.some((part) => part.kind === 'tool')) return message
  const earlier: string[] = []
  const lastText = parts.findLastIndex((part) => part.kind === 'text')
  const drawn = parts.map((part, index) => {
    if (part.kind !== 'text') return part
    const found = newestList(part.text, streaming && index === lastText)
    earlier.push(...found.earlier)
    return found.text === part.text ? part : { ...part, text: found.text }
  })
  if (drawn.every((part, index) => part === parts[index])) return message
  if (earlier.length > 0) {
    const lists: ListsPart = { kind: 'thinking', text: earlier.join('\n\n'), lists: earlier.length }
    drawn.splice(
      parts.findLastIndex(({ kind }) => kind === 'tool' || kind === 'thinking') + 1,
      0,
      lists,
    )
  }
  return { ...message, parts: drawn }
}
