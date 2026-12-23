import { namedFile } from './named-file.ts'

type Node = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

/** The element a file's name in plain words becomes; `Markdown` draws it as a link once the file is known to be there. */
export const FILE_NAME_TAG = 'score-file'

/** In these a name is drawn already, or is no name. */
const LEAVE = new Set(['a', 'code', 'pre', FILE_NAME_TAG])
const WORD = /[^\s"'“”‘’«»<>|*,;!?]+/gu

/** A text cut at the words that may name a file. Nothing is lost: the pieces put together are the text. */
export function splitAtFiles(text: string): { text: string; file: boolean }[] {
  const pieces: { text: string; file: boolean }[] = []
  let done = 0
  for (const found of text.matchAll(WORD)) {
    // A bracket around it and the end of the sentence are no part of the name.
    const lead = /^[([{]*/.exec(found[0])![0].length
    const word = found[0].slice(lead).replace(/[.:)\]}…]+$/u, '')
    if (!word.includes('.') || namedFile(word) === null) continue
    const from = found.index + lead
    if (from > done) pieces.push({ text: text.slice(done, from), file: false })
    pieces.push({ text: word, file: true })
    done = from + word.length
  }
  if (done < text.length) pieces.push({ text: text.slice(done), file: false })
  return pieces
}

/** Marks the names of files that stand in plain words. */
export function rehypeFileNames() {
  const walk = (node: Node) => {
    if (!node.children || (node.tagName && LEAVE.has(node.tagName))) return
    node.children = node.children.flatMap((child) => {
      if (child.type !== 'text' || !child.value) return [child]
      const pieces = splitAtFiles(child.value)
      if (!pieces.some(({ file }) => file)) return [child]
      return pieces.map(({ text, file }): Node => {
        const words: Node = { type: 'text', value: text }
        return file
          ? { type: 'element', tagName: FILE_NAME_TAG, properties: {}, children: [words] }
          : words
      })
    })
    node.children.forEach(walk)
  }
  return walk
}
