import {
  AppLinkRequestSchema,
  LINK_PATH,
  type AppLinkAnswer,
  type LinkCode,
  type PhoneLink,
} from '@score/contract'
import { randomBytes, randomUUID, X509Certificate } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { HttpError } from '../errors.ts'
import { Gate, type GateLimits } from './gate.ts'
import { keyHash, readSpki, spkiOf } from './keys.ts'
import { listen, type Listener } from './listener.ts'
import type { placeOf } from './places.ts'
import {
  approvalKeyProved,
  linkNumber,
  newNonce,
  phoneProof,
  sameBytes,
  scoreProof,
  type Linking,
} from './proofs.ts'

// Linking a phone (decision 232). Its key isn't known yet, so this is a listener of its own, on a port that the system picks: nobody
// can have forwarded that one, and it answers only addresses of the home network. It is there while the QR code is on the screen.
//
// The phone speaks only with the key in the QR code, and TLS proves that Score has it and that the phone has its own. Then each shows
// that it knows the secret of the QR code, in a MAC over both keys. Somebody in the middle has other keys, so their MAC is another.
// The number on both screens comes from the same words; without the person's yes there is no link.

export const LINK_MS = 5 * 60_000
/** Wrong proofs until the code is worthless. */
export const TRIES = 5
/** The page asks every second or two how it stands. When it stops, the code is no longer on a screen. */
const LOOKED_AT_MS = 20_000
/** For the phone to hear how it ended. */
const FAREWELL_MS = 10_000
/** The phone asks every second how it stands. One without a connection for so long has gone, and so has one that is silent for longer. */
const AWAY_MS = 3_000
const SILENT_MS = 10_000
const BODY_MAX = 2048

const LIMITS: GateLimits = {
  ...{ under: 8, underEach: 3, underKnown: 3, reserved: 0 },
  ...{ burst: 20, perSecond: 2, burstEach: 10, perMinuteEach: 60 },
  ...{ burstKnown: 10, perMinuteKnown: 60, addresses: 64, knownMs: 0, knownEach: 1 },
}

export interface NewPhone {
  id: string
  name: string
  key: Uint8Array
  approvalKey: Uint8Array | null
}
interface Asking extends Linking {
  key: string
  answer: AppLinkAnswer
  number: string
  state: 'asks' | 'linked' | 'refused'
}
export interface LinkSession {
  readonly id: string
  /** Whose page began it: only that one can say yes. */
  readonly owner: string
  readonly code: LinkCode
  /** The page looks at it. Null: it is over. */
  look(this: void): PhoneLink | null
  /** `store` keeps the phone; when it throws, nothing is linked. */
  confirm(this: void, number: string, store: (phone: NewPhone) => void): void
  /** No was pressed. The phone that waits hears it, which `close` leaves no time for. */
  end(this: void): void
  close(this: void): Promise<void>
}

export async function openLinking(options: {
  owner: string
  host: string
  identity: { certificate: string; key: string }
  /** The addresses of the QR code. */
  at: { home: readonly string[]; door: Pick<LinkCode, 'home' | 'outside'> }
  clock: () => number
  placeOf?: typeof placeOf
  onOver(this: void): void
}): Promise<LinkSession> {
  const { identity, clock } = options
  const id = randomUUID()
  const secret = randomBytes(32)
  const scoreKey = spkiOf(new X509Certificate(identity.certificate).publicKey)!
  const until = clock() + LINK_MS
  let lookedAt = clock()
  let wrong = 0
  let over = false
  let asking: Asking | null = null
  /** The phone that asked has gone: nobody is left to say yes to. The page hears it until it makes a new code. */
  let stopped = false
  let heardAt = 0
  /** The keys of the phones that are connected, by their hash. */
  const keys = new Map<string, Buffer>()

  const http = createServer(
    { maxHeaderSize: 4096, headersTimeout: 5000, requestTimeout: 5000, keepAliveTimeout: 5000 },
    (request, response) => {
      // Taken now: when its peer is gone, the request has none any more.
      const { socket } = request
      answer(request, response, socket).catch(() => socket.destroy())
    },
  )
  http.maxRequestsPerSocket = 400
  hangUp(http)
  const listener: Listener = await listen({
    ...{ host: options.host, port: 0, identity, http },
    gate: new Gate(LIMITS, clock),
    ...{ handshakeMs: 5000, most: 16, mostEach: 3, placeOf: options.placeOf },
    admit(spki, place) {
      if (place !== 'home') return null
      const hash = keyHash(spki)
      // Another phone has the code already. The one that asked may come back after the end: it has to hear how that was.
      if (asking ? asking.key !== hash : over) return null
      if (keys.size >= 32) keys.clear()
      keys.set(hash, spki)
      return hash
    },
  })

  const timer = setInterval(() => {
    const now = clock()
    if (now >= until || (asking?.state !== 'linked' && now - lookedAt >= LOOKED_AT_MS)) end()
    else if (hasGone()) stop()
  }, 1000)
  timer.unref()

  const isHere = () => asking !== null && listener.has(asking.key)
  function hasGone(): boolean {
    if (asking?.state !== 'asks') return false
    return clock() - heardAt >= (isHere() ? SILENT_MS : AWAY_MS)
  }
  function stop(): void {
    if (asking?.state !== 'asks') return
    asking.state = 'refused'
    stopped = true
  }

  /** Nobody is taken from now on; one that waits hears how it ended. */
  function end(): void {
    if (over) return
    over = true
    clearInterval(timer)
    secret.fill(0)
    if (asking?.state === 'asks') asking.state = 'refused'
    const last = setTimeout(() => void listener.close(), asking ? FAREWELL_MS : 0)
    last.unref()
    options.onOver()
  }

  async function answer(
    request: IncomingMessage,
    response: ServerResponse,
    socket: Socket,
  ): Promise<void> {
    const guest = listener.guestOf(socket)
    const key = guest && keys.get(guest.id)
    if (!key || request.url !== LINK_PATH) return void socket.destroy()
    if (request.method === 'GET' || request.method === 'DELETE') {
      if (asking?.key !== guest.id) return void socket.destroy()
      heardAt = clock()
      // The phone stops. When the person's yes was faster it hears "linked", and unlinks itself at the door.
      if (request.method === 'DELETE') stop()
      return reply(response, { state: asking.state })
    }
    if (request.method !== 'POST' || over || stopped) return void socket.destroy()
    const body = AppLinkRequestSchema.safeParse(await bodyOf(request))
    // Nothing waited between here and the end: two phones can't both be the first.
    if (over || stopped || !body.success) return void socket.destroy()
    const { name, approval, proof } = body.data
    const linking: Linking = {
      ...{ score: scoreKey, phone: key, name },
      approval: approval ? Buffer.from(approval.key, 'base64url') : Buffer.alloc(0),
    }
    if (!sameBytes(phoneProof(secret, linking), Buffer.from(proof, 'base64url'))) {
      wrong += 1
      if (wrong >= TRIES) end()
      return void socket.destroy()
    }
    if (approval) {
      const own = readSpki(Buffer.from(linking.approval))
      const isOther = own !== null && !sameBytes(linking.approval, linking.phone)
      if (!isOther || !approvalKeyProved(linking, approval.signature)) return void socket.destroy()
    }
    // Asked again after its connection broke: the same answer, so that both screens go on showing one number.
    heardAt = clock()
    if (asking) {
      const same = asking.key === guest.id && asking.name === name && sameBytes(asking.approval, linking.approval) // prettier-ignore
      return same ? reply(response, asking.answer) : void socket.destroy()
    }
    const nonce = newNonce()
    asking = {
      ...{ ...linking, key: guest.id, state: 'asks', number: linkNumber(secret, linking, nonce) },
      answer: {
        nonce: nonce.toString('base64url'),
        proof: scoreProof(secret, linking, nonce).toString('base64url'),
      },
    }
    return reply(response, asking.answer)
  }

  const shown = (): PhoneLink => ({
    ...{ id, until: new Date(until).toISOString() },
    asks: asking && { name: asking.name, number: asking.number },
    stopped,
  })
  return {
    ...{ id, owner: options.owner },
    code: {
      v: 1,
      key: keyHash(scoreKey),
      secret: secret.toString('base64url'),
      link: options.at.home.map((address) => `${address}:${listener.port}`),
      ...options.at.door,
    },
    look() {
      if (!over && clock() >= until) end()
      if (over) return null
      lookedAt = clock()
      if (hasGone()) stop()
      return shown()
    },
    confirm(number, store) {
      if (!over && clock() >= until) end()
      if (hasGone()) stop()
      if (!over && stopped)
        throw new HttpError(409, 'conflict', 'The phone stopped, so nothing was linked. Make a new code.') // prettier-ignore
      if (over || asking?.state !== 'asks')
        throw new HttpError(409, 'conflict', 'This code is no longer valid. Make a new one.')
      if (asking.number !== number)
        throw new HttpError(409, 'conflict', 'That isn’t the phone that waits now. Look again.')
      // It may be back in a moment, or be gone for good: a phone that doesn't hear the yes would be linked without its keys.
      if (!isHere())
        throw new HttpError(409, 'conflict', 'The phone isn’t connected just now. Look at it, then press again.') // prettier-ignore
      const { name, phone, approval } = asking
      store({ id: randomUUID(), name, key: phone, approvalKey: approval.length ? approval : null })
      asking.state = 'linked'
      end()
    },
    end,
    async close() {
      end()
      await listener.close()
    },
  }
}

/** For anybody who can't be answered: no words, no status. */
export function hangUp(http: Server): void {
  http.on('clientError', (_error, socket) => socket.destroy())
}
function reply(response: ServerResponse, body: object): void {
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.end(JSON.stringify(body))
}
async function bodyOf(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length
    if (size > BODY_MAX) throw new Error('Too long')
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown
}
