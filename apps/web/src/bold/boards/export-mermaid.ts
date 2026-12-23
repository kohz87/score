import type { BoardItem, BoardLink } from '@score/contract'
import { readingOrder } from './board-geometry.ts'

// A board as Mermaid text (RT.U2-5). The texts are written by people and agents and may hold anything, so all that means
// something to Mermaid or HTML becomes one of Mermaid's own codes (`#35;`), and the ids are made here.

/** `%%{…}%%` in a text would be a setting for the whole drawing, `$$` a formula, a backtick Markdown. */
const CODED = /["<>&#`%{}$\\]/g
const BREAKS = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/g

/** Never empty, for `[""]` isn't a label. */
export const mermaidText = (text: string): string =>
  text
    .replace(CODED, (sign) => `#${sign.charCodeAt(0)};`)
    .replace(BREAKS, '<br/>')
    .replace(/\p{Cc}/gu, ' ') || ' '

/** Frames are left out, and connections with them. */
export function mermaidOf({
  items,
  links,
}: {
  items: readonly BoardItem[]
  links: readonly BoardLink[]
}): string {
  const cards = readingOrder(items.filter(({ kind }) => kind !== 'frame'))
  const names = new Map(cards.map(({ id }, at) => [id, `n${at + 1}`]))
  const arrows = links.flatMap(({ from, to }) => {
    const [a, b] = [names.get(from), names.get(to)]
    return a && b ? [`  ${a} --> ${b}`] : []
  })
  return [
    'flowchart LR',
    ...cards.map(({ id, text }) => `  ${names.get(id)}["${mermaidText(text)}"]`),
    ...arrows,
  ].join('\n')
}
