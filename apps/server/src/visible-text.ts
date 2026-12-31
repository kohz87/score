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

/** A sign that joins or parts two letters, where neither is of a key: Persian and the languages of India write with it. */
const IN_A_WORD = String.raw`(?<=(?![\x00-\x7F])[\p{L}\p{M}])[\u{200C}\u{200D}](?=(?![\x00-\x7F])[\p{L}\p{M}])`
/** Signs of Arabic that stand over numbers and verses: Unicode counts them with the hidden ones, but they are seen. */
const SEEN = String.raw`[\u{600}-\u{605}\u{6DD}\u{8E2}]`
const UNSEEN = new RegExp(`(?!\\p{Cc})(?=${HIDDEN})(?!${ORDINARY}|${IN_A_WORD}|${SEEN})[^]`, 'gu')

/** Without what nobody sees, but as readable in every language as before; colours and other control codes are for others to take out. */
export const readableText = (text: string): string => text.replace(UNSEEN, '')

/** Whether a text, of one line or more, has a character that nobody sees. */
export const hidesText = (text: string): boolean => HIDDEN_HERE.test(text)
