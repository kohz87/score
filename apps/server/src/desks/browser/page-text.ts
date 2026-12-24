import { promptLine } from '../../visible-text.ts'
import type { Element } from './types.ts'

// Texts of a page, made fit for one line: nothing hidden, nothing endless.

export const NAME_CHARACTERS = 200

/** The first characters of a text, never half of one. */
export function cut(text: string, characters: number): string {
  if (text.length <= characters) return text
  return (
    text
      .slice(0, characters - 1)
      .toWellFormed()
      .replace(/\uFFFD$/, '') + '…'
  )
}

/** One line without hidden characters, at most 200 long. A huge text is cut before it is cleaned. */
export const pageLine = (text: string): string =>
  cut(promptLine(text.slice(0, NAME_CHARACTERS * 20).toWellFormed()), NAME_CHARACTERS)

const quoted = (text: string) => `“${text.replace(/[“”„‟"]/g, "'")}”`
export const quotePage = (text: string): string => quoted(pageLine(text))

const WORDS: Record<Element['kind'], string> = {
  link: 'link',
  button: 'button',
  field: 'field',
  password: 'password field',
  choice: 'choice',
}

/** An element as the card names it. The page's own word is in quotes, and none inside can end them. */
export const targetOf = ({
  kind,
  role,
  name,
}: Pick<Element, 'kind' | 'name'> & Partial<Pick<Element, 'role'>>): string => {
  // A tab is pressed like a button but leads somewhere like a link, and the rules tell them apart.
  const word = kind === 'button' && role === 'tab' ? 'tab' : WORDS[kind]
  return name ? `${word} ${quoted(name)}` : `${word} without a name`
}

/** `https://shop.example:443` as a person reads it. */
export const siteName = (hostKey: string): string => URL.parse(hostKey)?.origin ?? 'another place'

/** Scheme, host and path of an address, or nothing for what isn't a web page. */
export function plainAddress(url: string): string {
  const parsed = URL.parse(url)
  if (parsed?.protocol !== 'http:' && parsed?.protocol !== 'https:') return ''
  return cut(parsed.origin + parsed.pathname, 500)
}
