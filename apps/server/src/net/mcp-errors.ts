// How a call to a connector's server fails, and what a person reads then: a code and a sentence of Score's own.

export type McpErrorCode =
  | 'address'
  | 'unreachable'
  | 'timeout'
  | 'token'
  | 'denied'
  | 'sign_in'
  | 'client'
  | 'renewal'
  | 'wider'
  | 'google'
  | 'redirect'
  | 'not_mcp'
  | 'unreadable'
  | 'program'
  | 'bad_request'
  | 'not_found'
  | 'too_many'
  | 'says_no'
  | 'questions'
  | 'mismatch'
  | 'changed'

export const MCP_SAID: Record<McpErrorCode, string> = {
  address:
    "Score doesn't open addresses inside this computer or its network. Mark the server as local if it is yours.",
  unreachable: "Score couldn't reach the server.",
  timeout: 'The server took too long to answer.',
  token: "The server didn't accept the token.",
  denied: "The server doesn't allow this with the token or sign-in it was given.",
  sign_in:
    'Sign in again: a person does that on the Connectors page. Until then this tool does nothing.',
  client:
    'The service refused the client ID or its secret. A person enters them again on the Connectors page.',
  renewal: 'The service refused to renew the sign-in. A person can look on the Connectors page.',
  wider: 'Google gave more than a person allowed, so Score didn’t use it.',
  google:
    'Google’s server refused the sign-in. The likely cause: “Use this client for an AI-powered agent” is off for the client at Google.',
  redirect: 'The server points somewhere else, so Score stopped.',
  not_mcp: "This isn't an MCP server.",
  unreadable: "The server's answer couldn't be read.",
  program: 'The program of this connector isn’t running.',
  bad_request: 'The server says that something about the request is wrong, so it did nothing.',
  not_found:
    'The server says that there is nothing at this address, or that what was asked for is gone.',
  too_many: 'The server says that it got too many requests. Try again in a while.',
  says_no: 'The server refused the request.',
  questions: 'The server went on asking, so Score stopped answering. Nothing more was sent.',
  mismatch: 'The server didn’t accept how Score called it. Nothing was changed.',
  changed: 'This tool changed. Look at the tools again.',
}

/** A code only, or a sentence of Score's own: no word of the server and no address. */
export class McpError extends Error {
  override readonly name = 'McpError'
  readonly code: McpErrorCode
  /** False: the server said no, or never got the request. Then a tool didn't run. */
  readonly maybeDone: boolean
  constructor(code: McpErrorCode, maybeDone = true, said = MCP_SAID[code]) {
    super(said)
    this.code = code
    this.maybeDone = maybeDone
  }
}

/** With these a server refuses before it does anything. After any other the work may be done: a proxy can answer 408 late. */
export const REFUSES: ReadonlySet<number> = new Set([
  ...[400, 401, 403, 404, 405, 413, 415, 429, 431],
])

export function checkStatus(status: number): void {
  if (status >= 200 && status < 300) return
  const maybeDone = !REFUSES.has(status)
  if (status >= 300 && status < 400) throw new McpError('redirect', maybeDone)
  if (status === 401) throw new McpError('token', maybeDone)
  if (status === 403) throw new McpError('denied', maybeDone)
  if (status === 400) throw new McpError('bad_request', maybeDone)
  if (status === 404) throw new McpError('not_found', maybeDone)
  if (status === 429) throw new McpError('too_many', maybeDone)
  if (status >= 400 && status < 500) throw new McpError('says_no', maybeDone)
  throw new McpError(status >= 500 ? 'unreachable' : 'unreadable', maybeDone)
}
