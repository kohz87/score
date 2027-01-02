// Markup as a browser reads it, tag by tag and attribute by attribute, in time that grows with the text. For looking at what an agent
// wrote before it is drawn (svg-weight.ts, svg-outside.ts, page-files.ts); what it may do is decided by the walls around it.

export type Attributes = ReadonlyMap<string, string>

const TAG_NAME = /[^\s/>]*/y
const ATTRIBUTE = /[\s/]*([^\s=/>]+)\s*(=\s*)?|[\s/=]+/y
const UNQUOTED = /[^\s>]*/y
/** One tag as a browser reads it: the first attribute of a name counts, a quote only behind "=". Null: it has no end. */
export function readTag(text: string, from: number) {
  TAG_NAME.lastIndex = from
  const name = TAG_NAME.exec(text)![0]
  const attributes = new Map<string, string>()
  let at = TAG_NAME.lastIndex
  while (at < text.length && text[at] !== '>') {
    ATTRIBUTE.lastIndex = at
    const [all, key, equals] = ATTRIBUTE.exec(text)!
    at += all.length
    if (!key || !equals) continue
    const quote = text[at]
    let value: string
    if (quote === '"' || quote === "'") {
      const end = text.indexOf(quote, at + 1)
      if (end < 0) return null
      value = text.slice(at + 1, end)
      at = end + 1
    } else {
      UNQUOTED.lastIndex = at
      value = UNQUOTED.exec(text)![0]
      at += value.length
    }
    if (!attributes.has(key)) attributes.set(key, value)
  }
  return at < text.length ? { name, attributes, end: at + 1, isEmpty: text[at - 1] === '/' } : null
}

/** Behind a declaration; what stands in the brackets of a document type is read piece by piece. */
function endOfDeclaration(text: string, from: number): number {
  for (let at = from; at < text.length; at++) {
    const sign = text[at]!
    if (sign === '>' || sign === '[') return at + 1
    if (sign !== '"' && sign !== "'") continue
    at = text.indexOf(sign, at + 1)
    if (at < 0) break
  }
  return text.length
}

type Hears = {
  /** Text between tags, and what stands in CDATA. */
  words(from: number, to: number): void
  /** False: enough. */
  opens(name: string, attributes: Attributes, isEmpty: boolean): boolean
  closes(): void
}
/** Reads XML, as an SVG is. Comments say nothing. False: it was enough before the end. */
export function readMarkup(text: string, { words, opens, closes }: Hears): boolean {
  let at = 0
  for (;;) {
    const from = text.indexOf('<', at)
    words(at, from < 0 ? text.length : from)
    if (from < 0) return true
    const behind = (sign: string) => {
      const found = text.indexOf(sign, from)
      return found < 0 ? text.length : found + sign.length
    }
    const next = text[from + 1]
    if (text.startsWith('<!--', from)) at = behind('-->')
    else if (text.startsWith('<![CDATA[', from)) {
      at = behind(']]>')
      words(from + 9, at - 3)
    } else if (next === '?') at = behind('?>')
    else if (next === '!') at = endOfDeclaration(text, from + 1)
    else if (next === '/') {
      at = behind('>')
      closes()
    } else {
      const tag = readTag(text, from + 1)
      // Broken from here on: a browser draws nothing of it either.
      if (!tag) return true
      at = tag.end
      if (!opens(tag.name, tag.attributes, tag.isEmpty)) return false
    }
  }
}
