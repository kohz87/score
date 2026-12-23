// What a request to the proxy asks for. Node's strict parser has read it already, by lengths and not by line breaks; here it
// is taken apart and only what is understood goes on.

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'])
const WITH_BODY = new Set(['POST', 'PUT', 'PATCH'])
/** For one connection only. `host` is written anew from the address; `expect` was answered here. */
const OWN_LINE =
  /^(?:host|connection|keep-alive|te|trailer|transfer-encoding|upgrade|expect|proxy-.*)$/

export interface Asked {
  /** As it was written, in small letters; whether it is a host at all is judged later. */
  host: string
  port: number
}
export type Lines = Map<string, string[]>
export interface PlainRequest extends Asked {
  method: string
  path: string
  lines: Lines
}
/** The parts of Node's `IncomingMessage` that are read. */
export interface Head {
  method?: string | undefined
  url?: string | undefined
  httpVersion: string
  rawHeaders: string[]
}

export function readAuthority(text: string, defaultPort?: number): Asked | null {
  const [, host, port] = /^(\[[^\][]*\]|[^\s:@/\\?#[\]]+)(?::([1-9]\d{0,4}))?$/.exec(text) ?? []
  const number = port === undefined ? defaultPort : Number(port)
  if (host === undefined || number === undefined || number > 65_535) return null
  return { host: host.toLowerCase(), port: number }
}

/** Not `message.headers`: that joins or drops what came twice, and a header may be called `__proto__`. */
export function linesOf(raw: readonly string[]): Lines {
  const lines: Lines = new Map()
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = raw[i]!.toLowerCase()
    const values = lines.get(name)
    if (values) values.push(raw[i + 1]!)
    else lines.set(name, [raw[i + 1]!])
  }
  return lines
}

/** `none`, `chunked` or the length; null when it could be read in two ways. */
export function bodyOf(lines: Lines): 'none' | 'chunked' | 'length' | null {
  const [lengths, codings] = [lines.get('content-length'), lines.get('transfer-encoding')]
  if (codings)
    return !lengths && codings.length === 1 && /^chunked$/i.test(codings[0]!) ? 'chunked' : null
  if (!lengths) return 'none'
  return lengths.length === 1 && /^\d{1,15}$/.test(lengths[0]!) ? 'length' : null
}

/** Without what was meant for this connection, and what `Connection` itself names. */
export function passedOn(lines: Lines): Lines {
  const named = new Set(
    (lines.get('connection') ?? []).flatMap((line) =>
      line.split(',').map((one) => one.trim().toLowerCase()),
    ),
  )
  // The length says where the body ends. It is no connection's own, whatever the other side calls it.
  named.delete('content-length')
  return new Map([...lines].filter(([name]) => !OWN_LINE.test(name) && !named.has(name)))
}

export const sizeOf = (lines: Lines): number =>
  [...lines].reduce(
    (sum, [name, values]) =>
      sum + values.reduce((all, value) => all + name.length + value.length + 4, 0),
    0,
  )

const oneHost = (head: Head, lines: Lines): boolean => {
  const hosts = lines.get('host')?.length ?? 0
  return head.httpVersion === '1.1' ? hosts === 1 : head.httpVersion === '1.0' && hosts <= 1
}

export function readConnect(head: Head): Asked | null {
  const lines = linesOf(head.rawHeaders)
  return oneHost(head, lines) && bodyOf(lines) === 'none' ? readAuthority(head.url ?? '') : null
}

export function readPlain(head: Head): PlainRequest | null {
  const { method = '', url = '' } = head
  const lines = linesOf(head.rawHeaders)
  const body = bodyOf(lines)
  if (!METHODS.has(method) || !oneHost(head, lines) || body === null || lines.has('upgrade'))
    return null
  const [, authority, rest] = /^http:\/\/([^/?#]+)([\x21-\x7e]*)$/i.exec(url) ?? []
  const asked = authority === undefined ? null : readAuthority(authority, 80)
  if (!asked || rest === undefined || rest.includes('#')) return null
  const passed = passedOn(lines)
  passed.set('host', [asked.host.replace(/\.$/, '') + (asked.port === 80 ? '' : `:${asked.port}`)])
  if (body === 'chunked') passed.set('transfer-encoding', ['chunked'])
  if (body === 'none' && WITH_BODY.has(method)) passed.set('content-length', ['0'])
  return { ...asked, method, path: rest.startsWith('/') ? rest : `/${rest}`, lines: passed }
}
