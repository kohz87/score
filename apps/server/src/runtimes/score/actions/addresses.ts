import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// An address can do something by being opened: `…/sendMessage?chat_id=1&text=hi`.

/** Opening these is enough to say something elsewhere, also without a query. */
const HOOKS =
  /^(?:hooks\.zapier\.com|maker\.ifttt\.com|hooks\.slack\.com|hook\.(?:[\w-]+\.)?(?:make|integromat)\.com)$/
const DISCORD = /^(?:[\w-]+\.)?discord(?:app)?\.com$/
/** Slack does by GET whatever its method is called. Only these read. */
const SLACK_READS =
  /^\/api\/(?:(?:api|auth)\.test|search\.\w+|[\w.]+\.(?:list\w*|info|history|replies|members|get\w*|lookupByEmail))\/?$/i

function isHook(address: string): boolean {
  const url = URL.parse(address)
  if (!url) return false
  const host = url.hostname.replace(/\.$/, '')
  let path = url.pathname
  try {
    path = decodeURIComponent(path)
  } catch {
    // As it is.
  }
  path = path.replace(/\/{2,}/g, '/')
  if (HOOKS.test(host)) return path !== '/'
  if (DISCORD.test(host)) return /^\/api\/(?:v\d+\/)?webhooks\/./i.test(path)
  return /^(?:\w+\.)?slack\.com$/.test(host) && /^\/api\/./i.test(path) && !SLACK_READS.test(path)
}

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
  if (isHook(address)) return { kinds: [...new Set<Kind>([...kinds, 'send'])], asks: true }
  return { kinds: [...new Set(kinds)], asks: query !== '' }
}
