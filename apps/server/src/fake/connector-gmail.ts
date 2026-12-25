import { randomBytes } from 'node:crypto'
import { STATELESS_VERSION } from '../net/mcp-elicit.ts'
import type { SaidThere, SentThere } from './connector-services.ts'

// The made-up Gmail (RT.R3-31): a mailbox, and a server that asks the person before it moves something to the trash, in the way
// Google does it since 28 July 2026 or in the older one. Without saying that a person can be asked it does nothing, as Google.

export interface MadeUpMail {
  id: string
  subject: string
  sender: string
  date: string
  trashed?: boolean
  /** Its question says that others lose it too, so it is another question than for the rest. */
  shared?: boolean
  /** The server refuses, whatever anybody says. */
  held?: boolean
}
const mail = (n: number, subject: string, sender: string, more: Partial<MadeUpMail> = {}) => ({
  ...{ id: `19b4c0de${String(n).padStart(8, '0')}`, subject, sender },
  ...{ date: `2026-12-${String(24 - n).padStart(2, '0')}`, ...more },
})
export const MAILS = (): MadeUpMail[] => [
  mail(1, 'Winter sale: 40% off lamps', 'Lamp Shop <news@lamps.example>'),
  mail(2, 'Your weekly digest', 'Forum <digest@forum.example>'),
  mail(3, 'New sign-in to your account', 'Service <no-reply@service.example>'),
  mail(4, 'Webinar on Thursday', 'Academy <events@academy.example>'),
  mail(5, 'We updated our terms', 'Bank <info@bank.example>'),
  mail(6, 'Rate your last order', 'Parcel Post <survey@post.example>'),
  mail(7, 'Last chance: free shipping', 'Shoe Shop <news@shoes.example>'),
  mail(8, 'Invoice 4711', 'Print Shop <billing@print.example>', { held: true }),
  mail(9, 'Garden newsletter', 'Garden Club <post@garden.example>'),
  mail(10, 'Summer plans', 'Family list <family@lists.example>', { shared: true }),
  mail(11, 'Offer: two nights for one', 'Hotel <offers@hotel.example>'),
  mail(12, 'Offer: ferry tickets', 'Ferry Line <offers@ferry.example>'),
  mail(13, 'Receipt 88 for a lamp', 'Lamp Shop <news@lamps.example>'),
  mail(14, 'Receipt 89 for shoes', 'Shoe Shop <news@shoes.example>'),
  mail(15, 'Receipt 90 for a parcel', 'Parcel Post <survey@post.example>'),
]

interface Call {
  id?: number | string
  method?: string
  result?: { action?: string; content?: Record<string, unknown> }
  params?: {
    name?: string
    arguments?: Record<string, unknown>
    capabilities?: { elicitation?: unknown }
    _meta?: Record<string, { elicitation?: { form?: unknown } } | string>
    requestState?: string
    inputResponses?: Record<string, { action?: string; content?: Record<string, unknown> }>
  }
}
const CHOICE = 'approval_choice'
const ALWAYS = [
  ['ALLOW_TOOL_ALWAYS', 'Always allow this tool'],
  ['ALLOW_OWNER_ALWAYS', 'Always allow for my own mail'],
] as const

/** What it asks, in words that stay the same but for the mail. Nobody has seen Google's own yet, so these are made up. */
export const wordsOfGmail = ({ subject, sender, shared }: MadeUpMail) =>
  `**Gmail** wants to move this conversation to the trash:\n\n"${subject}" from ${sender}${shared ? '\n\nOther people can see this conversation too: 4 members of a group lose it.' : ''}`

const questionOf = (message: string) => {
  const choices = [['ALLOW_ONCE', 'Allow once'], ...ALWAYS, ['DENY_ONCE', 'Deny']] as const
  return {
    mode: 'form',
    message,
    requestedSchema: {
      type: 'object',
      properties: {
        [CHOICE]: {
          ...{ type: 'string', title: 'Your choice' },
          ...{ enum: choices.map(([value]) => value), enumNames: choices.map(([, name]) => name) },
        },
      },
      required: [CHOICE],
    },
  }
}

export class MadeUpGmail {
  mails = MAILS()
  /** `result`: protocol 2026-07-28. `stream`: a request of its own inside the open answer. */
  asksBy: 'result' | 'stream' = 'result'
  /** Another wording, or something that happens at the moment it asks. */
  wording = wordsOfGmail
  /** How often it asks about one call. */
  times = 1
  /** Conversations that somebody said yes to, in order. A second one for the same id would be a call that ran twice. */
  readonly trashed: string[] = []
  readonly #waiting = new Map<string, (given: NonNullable<Call['result']>) => void>()
  readonly #canAsk = new Set<string>()
  readonly #open = new Map<string, () => void>()

  /** Ends calls in the middle of their question: of one conversation, or all. */
  hangUp(id?: string): void {
    for (const [mail, end] of this.#open) if (id === undefined || id === mail) end()
  }

  /** Null: this isn't something that only Gmail answers. */
  answer(sent: SentThere): SaidThere | null {
    if (sent.method !== 'POST') return null
    const asked = JSON.parse(sent.body) as Call
    const { id, method, params } = asked
    const body = (rest: object) => ({ jsonrpc: '2.0', id, ...rest })
    if (method === undefined && typeof id === 'string') {
      this.#waiting.get(id)?.(asked.result ?? { action: 'cancel' })
      this.#waiting.delete(id)
      return { status: 202 }
    }
    if (method === 'initialize' && params?.capabilities?.elicitation && this.asksBy === 'stream') {
      const session = randomBytes(8).toString('hex')
      this.#canAsk.add(session)
      const result = { protocolVersion: '2025-11-25', capabilities: {} }
      return { status: 200, headers: { 'mcp-session-id': session }, body: body({ result }) }
    }
    if (method !== 'tools/call') return null
    const given = params?.arguments ?? {}
    const text = (value: string, isError = false): SaidThere => ({
      status: 200,
      body: body({ result: answerOf(value, isError) }),
    })
    if (params?.name === 'search_threads') return text(this.#search(given))
    if (params?.name !== 'trash_thread') return null
    const found = this.mails.find((each) => each.id === given['threadId'])
    if (!found) return text('Requested entity was not found.', true)
    if (this.asksBy === 'stream') {
      if (!this.#canAsk.has(sent.headers['mcp-session-id'] ?? '')) return needsForm(body)
      return { status: 200, events: (say, end) => this.#askInside(found, id, say, end) }
    }
    const able = params._meta?.['io.modelcontextprotocol/clientCapabilities']
    if (
      sent.headers['mcp-protocol-version'] !== STATELESS_VERSION ||
      typeof able !== 'object' ||
      !able.elicitation?.form
    )
      return needsForm(body)
    const answer = params.inputResponses?.[CHOICE]
    const round = answer
      ? Array.from({ length: this.times }, (_, n) => stateOf(found, n)).indexOf(params.requestState ?? '') + 1 // prettier-ignore
      : 0
    if (!answer || round === 0 || (round < this.times && answer.action === 'accept')) {
      const one = { method: 'elicitation/create', params: questionOf(this.wording(found)) }
      const result = {
        ...{ resultType: 'input_required', inputRequests: { [CHOICE]: one } },
        requestState: stateOf(found, round),
      }
      return { status: 200, body: body({ result }) }
    }
    const [said, isError] = this.#trash(found, answer)
    return text(said, isError)
  }

  #askInside(
    found: MadeUpMail,
    id: Call['id'],
    say: (message: unknown) => void,
    end: () => void,
    round = 1,
  ): void {
    const question = `ask-${randomBytes(6).toString('hex')}`
    this.#open.set(found.id, end)
    this.#waiting.set(question, (given) => {
      this.#open.delete(found.id)
      if (round < this.times && given.action === 'accept')
        return this.#askInside(found, id, say, end, round + 1)
      const [said, isError] = this.#trash(found, given)
      say({ jsonrpc: '2.0', id, result: answerOf(said, isError) })
      end()
    })
    say({
      jsonrpc: '2.0',
      id: question,
      method: 'elicitation/create',
      params: questionOf(this.wording(found)),
    })
  }

  #trash(found: MadeUpMail, given: NonNullable<Call['result']>): [string, boolean] {
    const choice = String(given.content?.[CHOICE] ?? '')
    if (given.action !== 'accept' || !choice.startsWith('ALLOW_'))
      return ['The user declined this action.', true]
    if (found.held) return ['This conversation is on hold and can’t be moved.', true]
    found.trashed = true
    this.trashed.push(found.id)
    return [`Moved to the trash: ${found.id}`, false]
  }

  #search({ q }: Record<string, unknown>): string {
    const words = typeof q === 'string' ? q.toLowerCase() : ''
    const threads = this.mails
      .filter(
        (each) => !each.trashed && `${each.subject} ${each.sender}`.toLowerCase().includes(words),
      )
      .map(({ id, subject, sender, date }) => ({ id, subject, sender, date }))
    return JSON.stringify({ threads })
  }
}

const stateOf = ({ id }: MadeUpMail, round: number) =>
  Buffer.from(`state ${round} of ${id}`).toString('base64url')
const answerOf = (text: string, isError: boolean) => ({
  ...{ resultType: 'complete', content: [{ type: 'text', text }] },
  ...(isError ? { isError } : {}),
})
const needsForm = (body: (rest: object) => object): SaidThere => ({
  status: 400,
  body: body({
    error: {
      ...{ code: -32021, message: 'This tool needs a client that can ask the user.' },
      data: { requiredCapabilities: { elicitation: { form: {} } } },
    },
  }),
})
