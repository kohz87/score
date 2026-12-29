import { stepChecklists, type Message, type MessagePart } from '@score/contract'

// Codex writes its whole list of steps anew after each step (decision 260). The chat shows the newest one; the ones before it
// stand with the steps of the reply. Only the drawing changes: the message, what is copied and what the phone gets stay whole.

/** The earlier lists of a reply, drawn as one line among its thoughts and steps. */
export type ListsPart = Extract<MessagePart, { kind: 'thinking' }> & { lists: number }
export const isLists = (part: MessagePart): part is ListsPart => 'lists' in part

const MAY_HAVE = /my steps/i
/** More than the signs with which the next step begins: the list is over. */
const AFTER = /[^-*+\d.)[\]\sx]/i
const BEGUN =
  /(?:^|\n)( *[#*_ ]*my steps[:*_ ]*(?:\n\s*(?:(?:[-*+]|\d+[.)])[^\n]*(?:\n[-*+\d.)[\]\sx]*)?)?)?)$/i
/** The line that is being written may become the head of the next list. */
const mayBeHead = (line: string) =>
  line !== '' && 'my steps:'.startsWith(line.toLowerCase().replace(/^[ #*_]+/, ''))

/** A text without all its lists but the newest, and those. While the next one is being written the last whole one stays. */
export function newestList(text: string, isWriting: boolean): { text: string; earlier: string[] } {
  const lists = MAY_HAVE.test(text) ? stepChecklists(text) : []
  let end = text.length
  if (isWriting && lists.length > 0) {
    const [before, last] = [lists.at(-2), lists.at(-1)!]
    const size = ({ items }: typeof last) => [items.length, items.at(-1)!.text.length] as const
    if (before && !AFTER.test(text.slice(last.end))) {
      const [[had, hadLast], [has, hasLast]] = [size(before), size(last)]
      if (has < had || (has === had && hasLast < hadLast)) {
        end = last.start
        lists.pop()
      }
    }
    // The next list before it has two steps: its head, or that, the first step and the signs of the second.
    if (end === text.length) {
      const rest = text.slice(lists.at(-1)!.end)
      const begun = BEGUN.exec(rest)
      const line = rest.slice(rest.lastIndexOf('\n') + 1)
      if (begun) end = text.length - begun[1]!.length
      else if (rest.includes('\n') && mayBeHead(line)) end = text.length - line.length
    }
  }
  const earlier = lists.slice(0, -1)
  let shown = ''
  let from = 0
  for (const list of earlier) {
    shown += text.slice(from, list.start)
    // The empty lines after a list go with it.
    from = list.end + /^\s*/.exec(text.slice(list.end))![0].length
  }
  return {
    text: shown + text.slice(from, end),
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
