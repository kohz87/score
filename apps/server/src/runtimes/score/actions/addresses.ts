import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// An address can do something by being opened: `…/sendMessage?chat_id=1&text=hi`.

const isDeed = (kind: Kind): boolean => !['read', 'draft', 'meeting'].includes(kind)

/** `asks`: whether it has a query, as an address that does something nearly always has. */
export function deedsOfAddress(address: string): { kinds: Kind[]; asks: boolean } {
  const [path = '', query = ''] = address
    .replace(/#.*$/s, '')
    .replace(/^[a-z][\w+.-]*:\/\/[^/?]*/i, '')
    .split(/\?(.*)/s)
  const plain = (text: string) => {
    try {
      return decodeURIComponent(text)
    } catch {
      return text
    }
  }
  const said = [
    // A long part of a path is a title: `how-to-buy-a-house`.
    ...path.split('/').map((part) => wordsOf(plain(part).replace(/\.\w{1,5}$/, ''))),
    ...query.split('&').flatMap((pair) => {
      const [key = '', value = ''] = pair.split(/=(.*)/s)
      return /^(?:action|method|op|operation|cmd|command|do|act)$/i.test(plain(key)) ? [wordsOf(plain(value))] : [] // prettier-ignore
    }),
  ].filter((words) => words.length > 0 && words.length <= 3)
  const kinds = said.flatMap((words) => {
    const [first = ''] = words
    // `/post/12` and `/order` are things to look at; `/sendMessage`, `/delete` and `/unsubscribe` are deeds.
    if (
      /^(?:post|comment|release|order|book|reply|share|transfer|charge|payment|payments|empty)$/.test(
        first,
      ) &&
      words.length === 1
    )
      // prettier-ignore
      return []
    return first === 'unsubscribe' ? ['unknown' as const] : kindsOfWords(words).filter(isDeed)
  })
  return { kinds: [...new Set(kinds)], asks: query !== '' }
}
