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
