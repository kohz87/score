/** Without line breaks and the invisible marks that turn text around or hide it. */
export const visible = (text: string): string =>
  text.toWellFormed().replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
/** The same for prose. */
export const plain = (text: string): string => visible(text).replace(/ {2,}/g, ' ').trim()
