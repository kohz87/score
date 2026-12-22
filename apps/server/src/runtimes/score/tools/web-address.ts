import { parseAddress } from '../../../net/address.ts'
import { hostKeyOf } from './host-key.ts'

export interface WebAddress {
  /** Written out by the URL parser, without the part after `#`. */
  href: string
  /** Path and query. */
  path: string
  /** Scheme, host and port: what the gate asked about. */
  hostKey: string
  /** The same as a person reads it. */
  site: string
}

const MAX_LENGTH = 2048
const bare = (host: string) => host.replace(/^\[|\]$/g, '')

function fromUrl(url: URL | null): WebAddress | null {
  if (!url || url.username || url.password) return null
  const hostKey = hostKeyOf(url.href)
  const port = Number(hostKey?.slice(hostKey.lastIndexOf(':') + 1))
  if (hostKey === null || (port !== 80 && port !== 443 && !(port >= 1024))) return null
  url.hash = ''
  if (url.href.length > MAX_LENGTH) return null
  return {
    href: url.href,
    path: url.pathname + url.search,
    hostKey,
    site: `${url.protocol}//${url.host}`,
  }
}

/**
 * An address as the model wrote it, or null. The parser would repair more than is good here: it drops tabs, takes `\` for
 * `/`, and makes an address out of `2130706433`.
 */
export function readWebAddress(text: string): WebAddress | null {
  // eslint-disable-next-line no-control-regex -- control characters are what is looked for
  if (text.length > MAX_LENGTH || /[\u0000-\u0020\u007f\\]/.test(text)) return null
  const authority = /^https?:\/\/([^/?#]+)/i.exec(text)?.[1]
  if (authority === undefined || authority.includes('@')) return null
  const url = URL.parse(text)
  if (!url) return null
  const written = bare(authority.replace(/:\d*$/, ''))
  if (parseAddress(bare(url.hostname)) && !parseAddress(written)) return null
  return fromUrl(url)
}

/** Where a redirect leads, or null when it isn't an address Score opens. */
export function redirectTarget(location: string, from: WebAddress): WebAddress | null {
  return fromUrl(URL.parse(location, from.href))
}
