import type { Token } from './highlight.ts'

// The two languages the word scanner of highlight.ts can't read: markup (HTML, XML, SVG) goes by its tags, a diff by
// how each line starts. Every character of the source comes back, in order (highlight.property.test.ts).

const TAG = /<!--[\s\S]*?(?:-->|$)|<![^>]*>?|<\/?[A-Za-z][^\s/>]*/y
const SPACE = /\s+/y
const NAME = /[^\s=/>"']+/y
const VALUE = /"[^"]*"?|'[^']*'?|[^\s>"']+/y

function at(pattern: RegExp, code: string, index: number): string | null {
  pattern.lastIndex = index
  return pattern.exec(code)?.[0] ?? null
}

export function markupTokens(code: string): Token[] {
  const tokens: Token[] = []
  const push = (text: string, type: Token['type']) => {
    const last = tokens.at(-1)
    if (last && last.type === type) last.text += text
    else tokens.push({ text, type })
  }
  let index = 0
  while (index < code.length) {
    const opening = at(TAG, code, index)
    if (opening === null) {
      const next = code.indexOf('<', index + 1)
      const text = code.slice(index, next === -1 ? undefined : next)
      push(text, 'plain')
      index += text.length
      continue
    }
    index += opening.length
    if (opening.startsWith('<!')) {
      push(opening, 'comment')
      continue
    }
    push(opening, 'keyword')
    let value = false
    while (index < code.length && code[index] !== '>') {
      const space = at(SPACE, code, index)
      const word: string | null = space ?? at(value ? VALUE : NAME, code, index)
      if (space !== null) push(space, 'plain')
      else if (word === null) push(code[index]!, 'plain')
      else push(word, value ? 'string' : 'number')
      if (space === null) value = word === null && code[index] === '='
      index += word?.length ?? 1
    }
    if (code[index] === '>') {
      push('>', 'keyword')
      index += 1
    }
  }
  return tokens
}

export function diffTokens(code: string): Token[] {
  const lines = code.split(/(?<=\n)/)
  const typeOf = (line: string): Token['type'] => {
    if (/^(?:diff |index |--- |\+\+\+ |@@)/.test(line)) return 'comment'
    if (line.startsWith('+')) return 'added'
    return line.startsWith('-') ? 'removed' : 'plain'
  }
  return lines.map((text) => ({ text, type: typeOf(text) }))
}
