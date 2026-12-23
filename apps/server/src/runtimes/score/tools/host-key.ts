/**
 * The place an address points at, for "this host in this session": scheme, host and port, the port always written out. The
 * host is in lower case and punycode, as the URL parser writes it. Null for anything but http and https.
 */
export function hostKeyOf(url: string): string | null {
  const parsed = URL.parse(url)
  if (parsed?.protocol !== 'http:' && parsed?.protocol !== 'https:') return null
  const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
  return `${parsed.protocol}//${parsed.hostname}:${port}`
}

/**
 * The same host by http, for a place on https at the usual port: a site that sends its visitors on to https is one site.
 * Never the other way round, and null for everything else.
 */
export function unsecuredOf(site: string): string | null {
  const host = /^https:\/\/(.+):443$/.exec(site)?.[1]
  return host === undefined ? null : `http://${host}:80`
}

/** Whether what is allowed for `site` counts at `to`: it is the same place, or the same host by https now. */
export const coversSite = (site: string, to: string): boolean =>
  site === to || site === unsecuredOf(to)
