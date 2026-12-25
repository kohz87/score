import fc from 'fast-check'
import { expect, test } from 'vitest'
import { wordsOn } from '../../src/domain/telling/words.ts'

// Decision 231: what a text of the person says about Telegram. In doubt a no, or nothing.

const says = (text: string, given?: string, own?: string) => wordsOn(text, given, own)?.says ?? null

test('examples: wanted, not wanted, not about it', () => {
  const examples: Record<'yes' | 'no' | 'null', string[]> = {
    yes: [
      'Tell me on Telegram when it is done',
      'telegram me the result',
      'Is it ready? Then write me on Telegram.',
      'Make it blue.\n\nNo images.\n\nTell me on TELEGRAM, please',
      '> Don’t use Telegram\nDo tell me on Telegram',
      '- no images\n- tell me on Telegram',
    ],
    no: [
      'Don’t use Telegram',
      "don't tell me on Telegram",
      'dont use telegram',
      'Do not write to me on Telegram.',
      'Never message me on Telegram again',
      'Tell me here instead of on Telegram',
      'Anything but no Telegram',
      'Stop the Telegram messages',
      'You can’t use Telegram for this',
      'Do it without Telegram, please',
      'Don’t use\nTelegram',
      'Don’t use chat apps, e.g. Telegram',
      'Will you tell me on Telegram? No, please don’t.',
      'Telegram? No thanks!',
      'Tell me on Telegram. But never on Telegram at night.',
      'Don\u200B’t use Tele\u200Bgram',
      // The safe side.
      'No rush, but write me on Telegram',
    ],
    null: [
      'Tell me when it is done',
      '> Tell me on Telegram',
      'See https://telegram.org/faq',
      'Fix src/telegram/send.ts',
      '@telegram-bot make it blue',
      '@telegram make it blue',
      'Ask telegram_bot',
    ],
  }
  for (const [want, texts] of Object.entries(examples))
    for (const text of texts) expect(says(text), text).toBe(want === 'null' ? null : want)
})

const word = fc.constantFrom('the', 'summary', 'page', 'blue', 'send', 'it', 'to', 'on', 'Telegram', 'when', 'done') // prettier-ignore
const sentence = fc
  .array(word, { minLength: 1, maxLength: 7 })
  .map((words) => `${words.join(' ')}.`)
const text = fc
  .array(fc.tuple(sentence, fc.constantFrom(' ', '\n', '\n\n', '\n- ')), { maxLength: 6 })
  .map((all) => all.flat().join(''))
const refusal = fc.constantFrom('no', 'not', 'never', 'without', 'stop', 'instead', 'cannot', 'don’t', "don't", 'won’t') // prettier-ignore

test('what stood there before the person came never counts, also with other words of theirs beside it', () => {
  const quiet = fc.array(fc.constantFrom('make', 'this', 'green', 'and', 'quick'), { maxLength: 5 })
  fc.assert(
    fc.property(text, quiet, quiet, fc.boolean(), (given, before, after, ticked) => {
      expect(says(given, given)).toBeNull()
      const around = `${before.join(' ')}\n\n${given}\n\n${after.join(' ')}`
      expect(says(ticked ? `- [x] ${around}` : around, `- [ ] ${given}`)).toBeNull()
    }),
  )
})

test('a wish that the person adds to words of others counts, and only that is kept', () => {
  fc.assert(
    fc.property(text, (given) => {
      const mine = 'Please ping my Telegram today.'
      expect(wordsOn(`${given}\n\n${mine}`, given)).toEqual({ says: 'yes', text: mine })
      // Later somebody changes the rest: theirs stays theirs, and is gone when it is taken out.
      expect(says(`Other. ${mine}`, `${given}\n\n${mine}`, mine)).toBe('yes')
      expect(says(given, `${given}\n\n${mine}`, mine)).toBeNull()
    }),
  )
})

test('a word of refusal anywhere in a sentence that names it makes the text a no; a quoted line is nobody’s wish', () => {
  fc.assert(
    fc.property(text, refusal, fc.array(word), fc.array(word), fc.nat(), (rest, no, a, b, at) => {
      const words = [...a, 'Telegram', ...b]
      words.splice(at % (words.length + 1), 0, no)
      expect(says(`${rest}\n\n${words.join(' ')}`)).toBe('no')
      const quoted = rest.split('\n').map((line) => `> ${line}`).join('\n') // prettier-ignore
      expect(says(quoted)).toBeNull()
    }),
  )
})

test('a no that stood there before the person came isn’t theirs either; theirs beside it is', () => {
  fc.assert(
    fc.property(refusal, fc.array(word), (no, words) => {
      const given = `${[no, ...words, 'Telegram'].join(' ')}.`
      expect(says(`Make it blue.\n\n${given}`, given)).toBeNull()
      expect(says(`${given}\n\nDon’t ever use Telegram for me.`, given)).toBe('no')
    }),
  )
})
