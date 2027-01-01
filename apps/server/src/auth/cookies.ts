export const SESSION_COOKIE = 'score_session'
/** At the network door (decision 280). `__Host-`: only over HTTPS, and no plain HTTP page of the same address can set it. */
export const DOOR_COOKIE = '__Host-score_session'
export const SESSION_MAX_AGE = 30 * 24 * 60 * 60

export function readCookie(header: string | undefined, name: string): string | undefined {
  let value: string | undefined
  for (const part of header?.split(';') ?? []) {
    const separator = part.indexOf('=')
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue
    // Ambiguous credentials should never select a different session based on parsing order.
    if (value !== undefined) return undefined
    try {
      value = decodeURIComponent(part.slice(separator + 1).trim())
    } catch {
      return undefined
    }
  }
  return value
}

export function sessionCookie(id: string, maxAge = SESSION_MAX_AGE, secure = false): string {
  return cookieLine(SESSION_COOKIE, id, maxAge, secure)
}

export function doorCookie(id: string, maxAge = SESSION_MAX_AGE): string {
  return cookieLine(DOOR_COOKIE, id, maxAge, true)
}

function cookieLine(name: string, id: string, maxAge: number, secure: boolean): string {
  return `${name}=${encodeURIComponent(id)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
}
