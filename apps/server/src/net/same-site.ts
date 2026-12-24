import { isIP } from 'node:net'

// Whether two hosts belong to one owner, as far as their names tell. There is no list of all public suffixes here, so where
// the name leaves a doubt the answer is no: a line too many on the page costs less than one that is missing.

/** Under these anybody can have a name, so two names there have nothing to do with each other. */
const ANYBODYS = [
  ...['amazonaws.com', 'appspot.com', 'azurewebsites.net', 'blogspot.com', 'cloudfront.net', 'deno.dev'],
  ...['duckdns.org', 'firebaseapp.com', 'fly.dev', 'github.io', 'gitlab.io', 'glitch.me', 'herokuapp.com'],
  ...['hf.space', 'lovable.app', 'netlify.app', 'ngrok.app', 'ngrok.io', 'ngrok-free.app', 'onrender.com'],
  ...['pages.dev', 'r2.dev', 'railway.app', 'replit.app', 'run.app', 'supabase.co', 'surge.sh'],
  ...['trycloudflare.com', 'ts.net', 'vercel.app', 'web.app', 'windows.net', 'workers.dev'],
] // prettier-ignore
/** `co.uk` and the like. Every short one counts, also where it is somebody's own name. */
const SECOND_LEVEL = /^(?:.{1,3}|gouv|govt|school|firm|info|name|conf|asso|press|store|shop|blog)$/

/** The part of a name that somebody registered. Null: no two names of this kind go together. */
function registered(host: string): string | null {
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0) return null
  if (ANYBODYS.some((end) => host === end || host.endsWith(`.${end}`))) return null
  const parts = host.split('.')
  if (parts.length < 2 || parts.includes('')) return null
  const country = parts.at(-1)!.length === 2 && SECOND_LEVEL.test(parts.at(-2)!)
  const own = parts.slice(country ? -3 : -2)
  return own.length === (country ? 3 : 2) ? own.join('.') : null
}

/** Both as the URL parser writes a host name: without a port. */
export function sameSite(a: string, b: string): boolean {
  if (a === b) return true
  const owner = registered(a)
  return owner !== null && owner === registered(b)
}
