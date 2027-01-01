import {
  APP_ROOT,
  AppLinkAnswerSchema,
  AppLinkStateSchema,
  LinkCodeSchema,
  LINK_PATH,
  type AppApproval,
  type AppStartCard,
  type LinkCode,
} from '@score/contract'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { Agent, request as httpRequest, type IncomingMessage } from 'node:http'
import { connect, type ConnectionOptions, type TLSSocket } from 'node:tls'
import { certificateFor } from '../../src/phone/certificate.ts'
import { keyHash, spkiOf } from '../../src/phone/keys.ts'
import {
  agentsYesBytes,
  approvalBytes,
  canonical,
  cardDigest,
  linkNumber,
  phoneProof,
  sameBytes,
  scoreProof,
  startBytes,
  startDigest,
  type AgentsYes,
  type Linking,
} from '../../src/phone/proofs.ts'

// A phone for the tests (decision 232): real TLS over 127.0.0.1, and in a few lines everything that the Android app has to do.

export interface Pair {
  publicKey: KeyObject
  privateKey: KeyObject
  spki: Buffer
}
export function newKey(): Pair {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return { publicKey, privateKey, spki: spkiOf(publicKey)! }
}
export interface Answer {
  status: number
  headers: IncomingMessage['headers']
  bytes: Buffer
  json: any // eslint-disable-line @typescript-eslint/no-explicit-any -- the tests read many shapes
}
/** `127.0.0.1:1234` */
export const portOf = (address: string) => Number(address.split(':').at(-1))

export class MadeUpPhone {
  readonly tls = newKey()
  readonly approval = newKey()
  readonly #agent: Agent
  /** What it keeps after linking. */
  door: { port: number; key: string } | null = null
  id = ''
  /** Kept from the handshake: Node tells the certificate of the other side only once. */
  scoreKey: Buffer | null = null

  readonly name: string
  constructor(name = 'My phone') {
    this.name = name
    this.#agent = new Agent({ keepAlive: true, maxSockets: 4 })
    this.#agent.createConnection = ((_options: object, done: (e: Error | null, s?: TLSSocket) => void) => {
      this.connect(this.door!.port, this.door!.key).then((socket) => done(null, socket), done)
      return undefined
    }) as never // prettier-ignore
  }
  /** The certificate says nothing that counts; Android's own are signed by nobody that anyone knows. */
  get certificate() {
    return certificateFor(this.tls.publicKey, this.tls.privateKey)
  }
  /** Done when Score's key is the pinned one. That Score has let the phone in shows only in its first answer. */
  connect(port: number, key: string, more: ConnectionOptions = {}): Promise<TLSSocket> {
    return new Promise((resolve, reject) => {
      const socket = connect({
        ...{ host: '127.0.0.1', port, minVersion: 'TLSv1.3', rejectUnauthorized: false },
        ...{ cert: this.certificate, ALPNProtocols: ['http/1.1'] },
        key: this.tls.privateKey.export({ type: 'pkcs8', format: 'pem' }),
        ...more,
      })
      socket.once('error', reject)
      socket.once('close', () => reject(new Error('closed')))
      socket.once('secureConnect', () => {
        const spki = spkiOf(socket.getPeerX509Certificate()!.publicKey)
        this.scoreKey = spki
        if (spki && keyHash(spki) === key) return resolve(socket)
        socket.destroy()
        reject(new Error('This isn’t my Score'))
      })
    })
  }

  /** Steps 1 and 2 of linking. `number` stands on its screen until the person has said yes at the computer. */
  async link(text: string, change: Partial<{ proof: string; key: string; size: number }> = {}) {
    const code: LinkCode = LinkCodeSchema.parse(JSON.parse(text))
    const port = portOf(code.link[0]!)
    const secret = Buffer.from(code.secret, 'base64url')
    const socket = await this.connect(port, change.key ?? code.key)
    const linking: Linking = {
      score: this.scoreKey!,
      ...{ phone: this.tls.spki, name: this.name, approval: this.approval.spki },
    }
    const said = [linking.score, linking.phone, linking.name, linking.approval]
    const body = {
      name: this.name,
      approval: {
        key: this.approval.spki.toString('base64url'),
        signature: this.#finger(canonical('score link approval key v1', said)),
      },
      proof: change.proof ?? phoneProof(secret, linking).toString('base64url'),
    }
    // `size`: the same words with spaces behind them.
    const sent = change.size ? Buffer.from(JSON.stringify(body).padEnd(change.size)) : body
    const asked = await over(socket, 'POST', LINK_PATH, sent)
    const answer = AppLinkAnswerSchema.parse(asked.json)
    const nonce = Buffer.from(answer.nonce, 'base64url')
    if (!sameBytes(scoreProof(secret, linking, nonce), Buffer.from(answer.proof, 'base64url')))
      throw new Error('Score doesn’t know the secret')
    this.door = { port: portOf(code.home[0]!), key: code.key }
    return {
      number: linkNumber(secret, linking, nonce),
      state: async () =>
        AppLinkStateSchema.parse((await over(socket, 'GET', LINK_PATH)).json).state,
      end: () => void socket.destroy(),
    }
  }

  ask(method: string, path: string, body?: object | Buffer, headers = {}): Promise<Answer> {
    return this.askAt(method, `${APP_ROOT}${path}`, body, headers)
  }
  askAt(method: string, url: string, body?: object | Buffer, headers = {}): Promise<Answer> {
    return send({ agent: this.#agent }, method, url, body, headers)
  }
  /** For an answer that has to be good. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above
  async good<T = any>(method: string, path: string, body?: object | Buffer): Promise<T> {
    const { status, json, bytes } = await this.ask(method, path, body)
    if (status >= 300) throw new Error(`${method} ${path} -> ${status} ${bytes.toString()}`)
    return json as T
  }
  /** With its owner's finger, over what stands on its screen. */
  approve(card: AppApproval, ticked?: number[]) {
    const digest = cardDigest(card)
    const approved = { phoneId: this.id, approvalId: card.id, digest, ticked }
    const signature = this.#finger(approvalBytes(approved))
    return { choice: 'approve' as const, digest, signature, ...(ticked ? { ticked } : {}) }
  }
  /** The same for the rest of the job: over what it covers too. */
  approveForJob(card: AppApproval, covers = card.forJob!) {
    const digest = cardDigest(card)
    const signature = this.#finger(approvalBytes({ phoneId: this.id, approvalId: card.id, digest, covers })) // prettier-ignore
    return { choice: 'approve_job' as const, digest, covers, signature }
  }
  /** Start for these cards, as they stand on its screen. */
  start(cards: readonly AppStartCard[], now = false) {
    const tasks = cards.map((card) => ({ id: card.id, digest: startDigest(card) }))
    const signature = this.#finger(startBytes({ phoneId: this.id, now, tasks }))
    return { tasks, now, signature }
  }
  /** Resume, or another model, for exactly what its screen shows. */
  yes(act: AgentsYes): string {
    return this.#finger(agentsYesBytes(this.id, act))
  }
  #finger(bytes: Buffer): string {
    const { privateKey } = this.approval
    return sign('sha256', bytes, { key: privateKey, dsaEncoding: 'der' }).toString('base64url')
  }
  leave(): void {
    this.#agent.destroy()
  }
}

/** One request over a connection that is there. */
export const over = (socket: TLSSocket, method: string, path: string, body?: object) =>
  send({ createConnection: () => socket, agent: undefined }, method, path, body, {})

function send(
  way: object,
  method: string,
  path: string,
  body: object | Buffer | undefined,
  headers: object,
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const isFile = Buffer.isBuffer(body)
    const bytes = body === undefined ? null : isFile ? body : Buffer.from(JSON.stringify(body))
    const type = isFile ? 'application/octet-stream' : 'application/json'
    const request = httpRequest(
      {
        ...{ method, path, host: 'score', ...way },
        headers: {
          ...{ 'x-score-app': '1', connection: 'keep-alive' },
          ...(bytes ? { 'content-type': type, 'content-length': bytes.length } : {}),
          ...headers,
        },
      },
      (response) => {
        const parts: Buffer[] = []
        response.on('data', (part: Buffer) => parts.push(part))
        response.on('error', reject)
        response.on('end', () => {
          const all = Buffer.concat(parts)
          const isJson = String(response.headers['content-type']).includes('json')
          resolve({
            ...{ status: response.statusCode!, headers: response.headers, bytes: all },
            json: isJson ? JSON.parse(all.toString()) : null,
          })
        })
      },
    )
    request.on('error', reject)
    request.end(bytes ?? undefined)
  })
}
