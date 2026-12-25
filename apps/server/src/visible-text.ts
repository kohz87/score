// Characters that nobody sees on a page. With them a text can say something to a model that the person who reads it doesn't
// know of.

const HIDDEN = String.raw`[\p{Cc}\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}]`
const ALL_HIDDEN = new RegExp(HIDDEN, 'gu')

/** Line ends and tabs, and what an emoji is made of, each only where an emoji has it. */
const ORDINARY = [
  String.raw`[\t\n\r\f]`,
  String.raw`(?<=\p{Extended_Pictographic})\uFE0F`,
  String.raw`(?<=[0-9#*])\uFE0F(?=\u20E3)`,
  String.raw`(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}]\uFE0F?)\u200D(?=\p{Extended_Pictographic})`,
].join('|')
const HIDDEN_HERE = new RegExp(`(?=${HIDDEN})(?!${ORDINARY})[^]`, 'u')
const ALL_HIDDEN_HERE = new RegExp(HIDDEN_HERE.source, 'gu')

/** A text for one line of a prompt, without the hidden characters, those that join an emoji included. */
export const promptLine = (text: string): string =>
  text
    .replace(/[\s\u0085]+/g, ' ')
    .replace(ALL_HIDDEN, '')
    .trim()

/** The text without what nobody sees, turned writing direction included; its lines and its emoji stay. */
export const withoutHidden = (text: string): string => text.replace(ALL_HIDDEN_HERE, '')

/** Whether a text, of one line or more, has a character that nobody sees. */
export const hidesText = (text: string): boolean => HIDDEN_HERE.test(text)
