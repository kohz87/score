import { withoutHidden } from '../../visible-text.ts'

// What a text of the person says about Telegram (decision 231), in English: that they want it, that they don't, or nothing.
// When in doubt it is a no, or nothing: an agent that doesn't write there says the same in the chat.

export type Says = 'yes' | 'no'

/** The word itself; not a path, a site, a name with more to it, or an agent called that. */
const NAMED = /(?<![\p{L}\p{N}_./\\@#-])telegram(?![\p{L}\p{N}_/\\-]|\.[\p{L}\p{N}])/giu
const REFUSES =
  /(?<![\p{L}\p{N}])(?:no|not|never|nobody|nothing|nowhere|none|neither|nor|without|stop|quit|avoid|skip|forget|instead|than|except|off|cannot|(?:ca|do|wo|does|is|should|must)nt)(?![\p{L}\p{N}])|n't(?!\p{L})/iu
/** "Will you use Telegram? No, please don't." */
const JUST_NO =
  /^(?:(?:please|actually|better|rather|no|oh)[ ,]+)*(?:no|nope|never|not|do not|don't|dont)(?:[ ,]+(?:thanks|thank you|please|do|use|that|it|this|there|ever|again|no))*[.!]*$/iu

const plain = (text: string) => withoutHidden(text.normalize('NFKC')).replace(/[’‘ʼ`´]/g, "'")
/**
 * A line break alone ends no sentence, or half of "don't use" / "Telegram" would count. A blank line, a point of a list and
 * `.`, `!`, `?` do; quoted lines are somebody else's.
 */
const sentencesOf = (text: string): string[] =>
  plain(text)
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line))
    .join('\n')
    .split(
      /\n\s*\n|\n(?=\s*(?:[-*•]|\d+[.)])\s)|(?<=[^.\s][.!?]["')\]]*)(?<!\b(?:e\.g|i\.e|etc|esp|incl|vs)\.)\s+/iu,
    )
    .map((one) => one.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

const MARK = 'telegramnamed'
/** Its words alone, so that a tick, a comma or a line break is no change. */
const flat = (text: string): string =>
  ` ${plain(text)
    .replace(NAMED, ` ${MARK} `)
    .replace(/\[[ x]\]/gi, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `

/** Every place where the sentence names it, with the word before and the word after. */
function placesIn(sentence: string): string[][] {
  const words = flat(sentence).trim().split(' ')
  return words.flatMap((word, at) => {
    if (word !== MARK) return []
    const [before, after] = [words[at - 1], words[at + 1]]
    const pairs = [before && ` ${before} ${MARK} `, after && ` ${MARK} ${after} `]
    const beside = pairs.filter((pair): pair is string => Boolean(pair))
    return [beside.length > 0 ? beside : [` ${MARK} `]]
  })
}

/** What stood there and wasn't the person's: each sentence of theirs is taken out once. */
const withoutOwn = (given: string, own: string): string =>
  sentencesOf(own).reduce((rest, one) => rest.replace(flat(one), ' ¦ '), flat(given))

/**
 * What the person said about Telegram in a text, and the sentences that say it. `given`: what stood there without them (an
 * agent's, an app's or the page's words): only what isn't in it is theirs. `own`: what of that was theirs already. One no in
 * it makes the whole text a no.
 */
export function wordsOn(text: string, given = '', own = ''): { says: Says; text: string } | null {
  const others = withoutOwn(given, own)
  const all = sentencesOf(text)
  const kept: string[] = []
  let says: Says | null = null
  for (const [at, sentence] of all.entries()) {
    if (!/telegram/i.test(sentence)) continue
    const next = all[at + 1]
    const answered = next !== undefined && JUST_NO.test(next)
    if (answered || REFUSES.test(sentence)) {
      const whole = answered ? `${sentence}\n\n${next}` : sentence
      if (others.includes(flat(whole))) continue
      says = 'no'
      kept.push(whole)
    } else if (
      placesIn(sentence).some((beside) => !beside.some((words) => others.includes(words)))
    ) {
      says ??= 'yes'
      kept.push(sentence)
    }
  }
  return says && { says, text: kept.join('\n\n') }
}
