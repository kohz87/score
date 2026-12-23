/** Half a character pair and U+0000 don't come back from the database as they went in, so the copies would differ. */
export const storable = (text: string): string => text.replaceAll('\0', '').toWellFormed()

export const oneLine = (text: string): string => storable(text).replace(/\p{Cc}+/gu, ' ')
