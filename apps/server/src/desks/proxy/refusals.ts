import type { Duplex } from 'node:stream'

const SAID = {
  request: [400, 'Bad Request', "Score doesn't take this kind of request."],
  head: [431, 'Request Header Fields Too Large', "Score doesn't take this kind of request."],
  address: [403, 'Forbidden', "Score doesn't open addresses inside this computer or its network."],
  port: [403, 'Forbidden', "Score doesn't open this port."],
  /** The browser's own calls. Nobody asked, so nobody is told. */
  unasked: [403, 'Forbidden', ''],
  day: [429, 'Too Many Requests', 'This screen has moved all it may in one day.'],
  busy: [503, 'Service Unavailable', 'This screen has too many connections open.'],
  network: [502, 'Bad Gateway', "Score couldn't reach this address."],
  timeout: [504, 'Gateway Timeout', 'This address took too long to answer.'],
} as const
export type Refusal = keyof typeof SAID

const escaped = (text: string): string =>
  text.replace(/[^\x20-\x7e]|[&<>"']/g, (one) => `&#${one.charCodeAt(0)};`)

function pageOf(why: Refusal, host: string): string {
  const text = SAID[why][2]
  if (text === '') return ''
  const where = host === '' ? '' : `<p>${escaped(host.slice(0, 200))}</p>`
  return `<!doctype html><meta charset="utf-8"><title>Score</title><p>${escaped(text)}</p>${where}`
}

/** Score's own answer, and the end of the connection. The host is shown as text; the page can run and load nothing. */
export function refuse(socket: Duplex, why: Refusal, host = ''): void {
  const [status, reason] = SAID[why]
  const page = pageOf(why, host)
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\ncontent-type: text/html; charset=utf-8\r\n` +
      `content-length: ${page.length}\r\ncontent-security-policy: default-src 'none'\r\n` +
      `x-content-type-options: nosniff\r\ncache-control: no-store\r\nconnection: close\r\n\r\n${page}`,
    () => socket.destroy(),
  )
}
