import type { AnsweredPart, McpServer } from '@score/contract'

// How a question that was answered for good reads on the connector's page (decision 228). Nothing is decided here: what counts is
// the exact text, and that stands whole in a closed part beside it.

/** A word that only programs read: `ALLOW_ONCE`, `trash_thread`. */
const CODE = /^[^\s_]+(?:_[^\s_]+)+$/
const isCode = (line: AnsweredPart) =>
  line.length === 1 && typeof line[0] === 'string' && CODE.test(line[0])

/** Without the marks around words. They may also stand around an open place, so the line is read as one. */
function plain(line: AnsweredPart): AnsweredPart {
  const words = line.filter((piece) => typeof piece === 'string').join('')
  const places = line.filter((piece) => typeof piece !== 'string')
  // One sign for each open place, and one that the words themselves don't have.
  let code = 0xe000
  while (words.includes(String.fromCharCode(code))) code += 1
  const sign = String.fromCharCode(code)
  return line
    .map((piece) => (typeof piece === 'string' ? piece : sign))
    .join('')
    .replace(/^ {0,3}#{1,6} +/gm, '')
    .replace(/(\*\*|__)(?=\S)([^\n]{1,300}?)\1/g, '$2')
    .replace(/`([^`\n]{1,300})`/g, '$1')
    .split(sign)
    .flatMap((text, at) => [...(at > 0 ? [places[at - 1]!] : []), ...(text === '' ? [] : [text])])
}

/** The question as a person reads it: its sentences and the names of its choices. */
export const readWords = (words: readonly AnsweredPart[]): AnsweredPart[] =>
  words.filter((line) => !isCode(line)).map(plain)

/** `trash_thread` as “Trash thread”, `ALLOW_ONCE` as “Allow once”. */
export function readable(name: string): string {
  const words = name
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/[_\-.\s]+/g, ' ')
    .trim()
    .toLowerCase()
  return words === '' ? name : words[0]!.toUpperCase() + words.slice(1)
}

const TRASH = /^(?:(?:move|to|the|trash|threads?|conversations?|messages?|e?mails?|files?) )+$/
/** What the tool does, where Score knows it (Google's own); else its name in readable words. */
export function toolTitle({ signIn }: Pick<McpServer, 'signIn'>, tool: string): string {
  const name = readable(tool)
  const known = `${name.toLowerCase()} `
  return signIn?.with === 'google' && TRASH.test(known) && known.includes('trash ')
    ? 'Move to the trash'
    : name
}
