// What a person who reads a command on a phone couldn't see to be something else (decision 273): letters and signs that are drawn like
// those of an English keyboard, or that change the order of what stands beside them. Signs without a look of their own are refused
// for every card (`showsAll`). Ordinary words of any language stay, but for those written from right to left. Pure.

/** Letters that are drawn like English ones, for each alphabet whose words can still be told apart by the others. */
const ALPHABETS = [
  {
    all: /\p{Script=Cyrillic}/u,
    alike:
      /[\u{0430}\u{0441}\u{0435}\u{043E}\u{0440}\u{0445}\u{0443}\u{0455}\u{0456}\u{0458}\u{04BB}\u{0501}\u{051B}\u{051D}\u{0475}\u{04CF}\u{0410}\u{0412}\u{0415}\u{041A}\u{041C}\u{041D}\u{041E}\u{0420}\u{0421}\u{0422}\u{0423}\u{0425}\u{0405}\u{0406}\u{0408}\u{0417}\u{04AE}\u{04C0}\u{050C}\u{051A}\u{051C}\u{0474}]/u,
  },
  {
    all: /\p{Script=Greek}/u,
    alike:
      /[\u{03BF}\u{03BD}\u{03C1}\u{03C5}\u{03B9}\u{03B1}\u{03B3}\u{03C9}\u{03BA}\u{03F2}\u{03F3}\u{0391}\u{0392}\u{0395}\u{0396}\u{0397}\u{0399}\u{039A}\u{039C}\u{039D}\u{039F}\u{03A1}\u{03A4}\u{03A5}\u{03A7}\u{03F9}\u{037F}]/u,
  },
  {
    all: /\p{Script=Armenian}/u,
    alike: /[\u{0585}\u{057D}\u{0578}\u{0570}\u{0581}\u{0582}\u{056C}\u{0555}\u{054D}\u{053C}]/u,
  },
]
/** Alphabets with so many of them that no word is sure, and the letters of phonetic writing. */
const NEVER =
  /[\u{0251}\u{0261}\u{0269}\u{026A}\u{0274}\u{0280}\u{028F}\u{01C0}-\u{01C3}]|\p{Script=Cherokee}|\p{Script=Lisu}|\p{Script=Coptic}|\p{Script=Deseret}|\p{Script=Old_Italic}|\p{Script=Gothic}|\p{Script=Carian}|\p{Script=Lycian}|\p{Script=Lydian}|\p{Script=Osage}|\p{Script=Elbasan}|\p{Script=Tifinagh}|\p{Script=Runic}|\p{Script=Warang_Citi}|\p{Script=Canadian_Aboriginal}|\p{Script=Vai}|\p{Script=Bamum}|\p{Script=Miao}/u
/** Hyphens, slashes, colons, stars, tildes, dots, quotes. A dash and the curly quotes of a sentence aren't here: they count outside quotes only. */
const SIGNS =
  /[\u{2010}-\u{2012}\u{2212}\u{2043}\u{02D7}\u{2044}\u{2215}\u{29F8}\u{2571}\u{2236}\u{02D0}\u{A789}\u{0589}\u{2223}\u{2217}\u{204E}\u{02DC}\u{223C}\u{2024}\u{201A}\u{02B9}\u{02BB}-\u{02BD}\u{02C8}\u{02CA}\u{02CB}\u{2032}\u{2035}\u{1680}]/u
/** Hebrew, Arabic and the others. They need no hidden sign to turn round what stands between two of them. */
const FROM_RIGHT =
  /[\u{0590}-\u{08FF}\u{FB1D}-\u{FDFF}\u{FE70}-\u{FEFF}\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u
/** Drawn over or through another letter: on an English letter, too many of them, or round it. */
const MARKS = /(?:^|\p{ASCII})\p{M}|\p{M}{4}|\p{Me}/u
/** Small, wide or in a ring, so everybody sees that they are others. */
const SEEN =
  /[\u{00AA}\u{00B2}\u{00B3}\u{00B9}\u{00BA}\u{2026}\u{203C}\u{2047}-\u{2049}\u{2116}\u{2122}\u{2460}-\u{24FF}\u{3000}\u{FF01}-\u{FF5E}]/u

const isAscii = (text: string) => /^\p{ASCII}*$/u.test(text)
/** Another way to write what the keyboard has: letters of formulas, two letters joined to one, a space that is none to the shell. */
const isKeyboard = (sign: string) => !isAscii(sign) && isAscii(sign.normalize('NFKC'))
const WORD = /[\p{L}\p{M}\p{N}_]+/gu

/** Whether a word can't be told from an English one. Of one that is all such letters (Russian has some) the word beside it tells. */
function hasAlikeWord(text: string): boolean {
  const words = [...text.matchAll(WORD)]
  return ALPHABETS.some(({ all, alike }) => {
    const isClear = (word: string) => [...word].some((sign) => all.test(sign) && !alike.test(sign))
    const isBeside = (at: number, other: number) => {
      const [first, last] = [words[Math.min(at, other)], words[Math.max(at, other)]]
      if (!first || !last || !isClear(words[other]![0])) return false
      return /^[ ,]+$/.test(text.slice(first.index + first[0].length, last.index))
    }
    return words.some(([word], at) => {
      if (!alike.test(word) || isClear(word)) return false
      return /[A-Za-z\d_]/.test(word) || !(isBeside(at, at - 1) || isBeside(at, at + 1))
    })
  })
}

/** Something in the text looks like something else, wherever it stands. */
export const isAlike = (text: string): boolean =>
  !isAscii(text) &&
  (text !== text.normalize('NFC') ||
    [NEVER, SIGNS, FROM_RIGHT, MARKS].some((one) => one.test(text)) ||
    [...text].some((sign) => isKeyboard(sign) && !SEEN.test(sign)) ||
    hasAlikeWord(text))

/**
 * The same of what the shell itself reads, outside quotes: words between curly quotes aren't quoted, and what follows a `;` in them
 * runs. Only letters that are surely others may stand there.
 */
export const isAlikeBare = (word: string): boolean =>
  !isAscii(word) &&
  (/[^\p{ASCII}\p{L}\p{M}]/u.test(word) || [...word].some(isKeyboard) || isAlike(word))

const NAMED_MAX = 12
const signs = new Intl.Segmenter('en', { granularity: 'grapheme' })
/** One line that names what isn't on an English keyboard; null: all of it is. */
export function otherSigns(text: string): string | null {
  if (isAscii(text)) return null
  const all = [...signs.segment(text)].map(({ segment }) => segment)
  const found = [...new Set(all.filter((one) => !isAscii(one)))]
  const more = found.length - NAMED_MAX
  const named = `${found.slice(0, NAMED_MAX).join(' ')}${more > 0 ? ` and ${more} more` : ''}`
  return `Look closely at what isn’t on an English keyboard: ${named}`
}
