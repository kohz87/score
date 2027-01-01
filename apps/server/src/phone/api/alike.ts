// What a person who reads a command on a phone may take for something else (decision 274). No list of look-alikes is ever whole, so
// this one goes the other way round: outside quotes, and in what looks like an address or a path, only an English keyboard counts.
// In quotes, comments and texts the letters and signs that people write with are written down here; every other one is refused. Signs
// without a look of their own are refused for every card (`showsAll`). Pure.

/** The letters of the languages that are written with English ones and marks. Not the dotless i, nor any phonetic or small capital. */
const LATIN =
  /[\u{00C0}-\u{00D6}\u{00D8}-\u{00F6}\u{00F8}-\u{0130}\u{0132}-\u{0137}\u{0139}-\u{0148}\u{014A}-\u{017E}\u{01A0}\u{01A1}\u{01AF}\u{01B0}\u{0218}-\u{021B}\u{1E00}-\u{1EFF}]/u
/** Chinese, Japanese and Korean, which stand beside English letters without a gap. */
const EAST = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u{30FC}\u{AC00}-\u{D7A3}]/u
/** Alphabets with some letters drawn like English ones: a word needs one that isn't. */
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
]
/** Of these a word of one sign may be an o or an l, and none stands within an English word. */
const OTHERS =
  /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}\p{Script=Ethiopic}\p{Script=Georgian}\p{Script=Armenian}]/u
/** Signs of a sentence, of money and sums, arrows, frames, wide ones of Chinese and Japanese, and emoji. */
const SIGNS =
  /[\u{00A1}\u{00A3}\u{00A5}\u{00A7}\u{00A9}\u{00AB}\u{00AC}\u{00AE}\u{00B0}-\u{00B3}\u{00B6}\u{00B7}\u{00B9}\u{00BB}-\u{00BF}\u{00D7}\u{00F7}\u{2013}\u{2014}\u{2018}\u{2019}\u{201C}-\u{201E}\u{2020}-\u{2022}\u{2026}\u{2030}\u{203C}\u{2047}-\u{2049}\u{20AC}\u{2116}\u{2122}\u{2190}-\u{21FF}\u{2208}\u{221A}\u{221E}\u{2248}\u{2260}\u{2264}\u{2265}\u{2300}-\u{23FF}\u{2460}-\u{24FF}\u{2500}-\u{2570}\u{2574}-\u{25FF}\u{2600}-\u{27BF}\u{3000}-\u{3003}\u{3008}-\u{3011}\u{3014}-\u{301F}\u{30FB}\u{FF01}-\u{FF20}\u{FF3B}-\u{FF40}\u{FF5B}-\u{FF5E}\p{Extended_Pictographic}\p{Emoji_Modifier}]/u
/** They may stand between two English letters without a gap. */
const JOINS =
  /[\u{2013}\u{2014}\u{2018}\u{2019}\u{201C}\u{201D}\u{2026}\u{2190}-\u{21FF}\u{00B7}\u{00D7}\u{3001}\u{3002}\u{FF01}-\u{FF20}]/u
/** Drawn over or through another letter: on an English letter, too many of them, or round it. */
const MARKS = /(?:^|\p{ASCII})\p{M}|\p{M}{4}|\p{Me}/u

export const isAscii = (text: string) => /^\p{ASCII}*$/u.test(text)
const WORD = /[\p{L}\p{M}\p{Nd}_]+/gu
/** What stands together between gaps, quotes, brackets and the signs of a sentence. */
const CHUNKS =
  /[\s"'`()[\]{}<>;,|&\u{2014}\u{2018}\u{2019}\u{201C}-\u{201E}\u{00AB}\u{00BB}\u{2026}\u{2190}-\u{21FF}\u{3000}-\u{3002}\u{3008}-\u{3011}\u{FF01}\u{FF08}\u{FF09}\u{FF0C}\u{FF1A}\u{FF1B}\u{FF1F}]+/u
/** An address, a path, a name with an ending. A full stop or colon at the end of a sentence is none. */
const PLACE = /[/\\@]|[^.:][.:]+[^.:]/
/** In what is searched for (`✓\|×`) the backslash belongs to the sign behind it and makes no path. The sign stays and parts, or doesn't. */
const ESCAPED = /\\([|(){}+?])/g

function isSureWord(word: string): boolean {
  const others = [...word].filter((sign) => !isAscii(sign) && !LATIN.test(sign))
  if (others.length === 0 || others.every((sign) => EAST.test(sign))) return true
  const alphabet = ALPHABETS.find(({ all }) => others.some((sign) => all.test(sign)))
  if (alphabet)
    return (
      others.every((sign) => alphabet.all.test(sign)) &&
      others.some((sign) => !alphabet.alike.test(sign))
    )
  return others.length === [...word].length && others.every((sign) => OTHERS.test(sign)) && new Set(others).size > 1 // prettier-ignore
}
/** Russian has words that are all such letters: the word beside it tells what they are. */
function isBesideSure(words: readonly RegExpExecArray[], at: number, text: string): boolean {
  const [word] = words[at]!
  const alphabet = ALPHABETS.find(({ alike }) => [...word].every((sign) => alike.test(sign)))
  if (!alphabet) return false
  return [at - 1, at + 1].some((other) => {
    const [first, last] = [words[Math.min(at, other)], words[Math.max(at, other)]]
    if (!first || !last) return false
    const gap = text.slice(first.index + first[0].length, last.index)
    const beside = words[other]![0]
    return /^[ ,]+$/.test(gap) && alphabet.all.test(beside) && isSureWord(beside)
  })
}

/** Something in it isn't surely what it looks like, wherever it stands. In words that nothing opens a file may be called `Menü.tsx`. */
export function isAlike(text: string, opensNothing = false): boolean {
  if (isAscii(text)) return false
  if (text !== text.normalize('NFC') || MARKS.test(text)) return true
  const all = [...text]
  const isJoined = (at: number) => /[A-Za-z\d]/.test(all[at - 1] ?? '') && /[A-Za-z\d]/.test(all[at + 1] ?? '') // prettier-ignore
  if (all.some((sign, at) => !isAscii(sign) && !/[\p{L}\p{M}]/u.test(sign) && (!SIGNS.test(sign) || (isJoined(at) && !JOINS.test(sign))))) return true // prettier-ignore
  if (
    !opensNothing &&
    text
      .replace(ESCAPED, '$1')
      .split(CHUNKS)
      .some((chunk) => !isAscii(chunk) && PLACE.test(chunk))
  )
    return true
  const words = [...text.matchAll(WORD)]
  return words.some(([word], at) => !isSureWord(word) && !isBesideSure(words, at, text))
}

const signs = new Intl.Segmenter('en', { granularity: 'grapheme' })
/** One line that names all that isn't on an English keyboard; null: all of it is. */
export function otherSigns(text: string): string | null {
  if (isAscii(text)) return null
  const all = [...signs.segment(text)].map(({ segment }) => segment)
  const found = [...new Set(all.filter((one) => !isAscii(one)))]
  return `Look closely at what isn’t on an English keyboard: ${found.join(' ')}`
}
