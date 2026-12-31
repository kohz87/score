const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** Where a text may be cut in two without changing how either half reads: before a paragraph, never within code or an item of a list. */
function paragraphs(text: string): number[] {
  const at: number[] = []
  let fence: string | null = null
  let empty = false
  let start = 0
  for (const line of text.split('\n')) {
    const mark = FENCE.exec(line)?.[1]
    if (fence === null && empty && /^\S/.test(line)) at.push(start)
    if (mark && fence === null) fence = mark
    else if (mark && fence !== null && mark.startsWith(fence) && line.trim() === mark) fence = null
    empty = line.trim() === ''
    start += line.length + 1
  }
  return at
}

/**
 * Where a line that belongs after so many characters of a reply stands in it: before the next paragraph, or at the end. The
 * places are counted while the reply is being written, so a finished text may be shorter.
 */
export function cutPlaces(text: string, places: readonly number[]): number[] {
  const all = paragraphs(text)
  return places.map((place) => (place <= 0 ? 0 : (all.find((at) => at >= place) ?? text.length)))
}
