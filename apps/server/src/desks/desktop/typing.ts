import { DesktopError } from './types.ts'

// Typing in parts. The driver can't be stopped in the middle of a text, and a letter that isn't on the keyboard takes it about
// 40 ms, as it puts it on a free key first. So each part is short in time, and Score looks for a stop between two of them.

/** In letters (code points). */
export const TYPING = { quick: 500, slow: 20, most: 10_000 }

const isQuick = (letter: string) => /[\t\n\x20-\x7e]/.test(letter)

/** Joined, they are the text. Each has only quick letters or only slow ones. */
export function typingParts(text: string): string[] {
  const parts: string[] = []
  let part = ''
  let length = 0
  let quick = true
  for (const letter of text) {
    if (
      length > 0 &&
      (isQuick(letter) !== quick || length === (quick ? TYPING.quick : TYPING.slow))
    ) {
      parts.push(part)
      part = ''
      length = 0
    }
    quick = isQuick(letter)
    part += letter
    length += 1
  }
  return length > 0 ? [...parts, part] : parts
}

/** What can be typed, with plain ends of lines. Keys such as Escape are pressed, not typed. */
export function typeable(text: string): string {
  const plain = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  if (plain.length > TYPING.most)
    throw new DesktopError('wrong', `Type at most ${TYPING.most} characters at once.`)
  if (!plain.isWellFormed() || /[^\P{Cc}\t\n]/u.test(plain))
    throw new DesktopError('wrong', 'The text holds a character that can’t be typed.')
  return plain
}
