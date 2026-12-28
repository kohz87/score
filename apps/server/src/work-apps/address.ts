/** `http://host:port` as the browser writes it, or null. Only a name of this computer: nothing else could be meant. */
export function siteOfApp(address: string): string | null {
  const url = URL.parse(address.trim())
  if (!url || url.protocol !== 'http:' || url.username || url.password) return null
  if (url.pathname !== '/' || url.search || url.hash) return null
  if (!/^(?:localhost|127\.0\.0\.1|[a-z0-9-]+\.localhost)$/.test(url.hostname)) return null
  // Port 80 needs rights that a box doesn't have.
  return Number(url.port) >= 1024 ? url.origin : null
}
