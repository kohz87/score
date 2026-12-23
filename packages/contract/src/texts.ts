/** Half a character pair and U+0000 don't come back from the database as they went in, so the copies would differ. */
export const storable = (text: string): string => text.replaceAll('\0', '').toWellFormed()

export const oneLine = (text: string): string => storable(text).replace(/\p{Cc}+/gu, ' ')

/** What has no look of its own: it can turn the letters around it, or make two names look like one. */
const UNSEEN = /[\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu
/** What an emoji is made of, only where it has it. */
const IN_AN_EMOJI = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}]\uFE0F?)(?:\uFE0F|\u200D(?=\p{Extended_Pictographic}))/gu // prettier-ignore

/** A text of one line in which everything can be seen (RT.U3-9). An emoji stays whole. */
export function seenLine(text: string): string {
  const joins = new Set([...oneLine(text).matchAll(IN_AN_EMOJI)].map(({ index }) => index))
  return oneLine(text)
    .replace(UNSEEN, (one, at: number) => (joins.has(at) ? one : ''))
    .replace(/\s+/gu, ' ')
    .trim()
}
