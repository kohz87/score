import { KeyReadersResponseSchema, ModelProviderSchema, type KeyReader } from '@score/contract'
import type { FastifyRequest } from 'fastify'
import { isKey, type ProviderKeys } from '../auth/provider-keys.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import { keyReaders, type KeyReaderFacts } from '../domain/key-readers.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import { redactLogError } from '../logging.ts'
import { addressProblem } from '../net/address-problem.ts'
import { withoutKnownSecrets } from '../redact.ts'
import { sessionKey } from './session.ts'

// What every key and address a person types passes on its way in: of a model provider and of a search service.

export interface KeyDoorDeps {
  /** Its list of agents is read now, not taken from what Score last knew: a new Hermes agent could read the key too. */
  port: Pick<EnginePort, 'engines'>
  keys: ProviderKeys
  /** Without it no key and no address can be changed. */
  security: Pick<SecurityPassword, 'verify'> | undefined
  /** Asked each time: what is confined can change while Score runs. */
  facts: () => KeyReaderFacts
}

/** Hermes may be asked for every profile; the person waits for the answer. */
const READERS_MS = 10_000

const badRequest = (status: number, message: string) =>
  new HttpError(status, 'bad_request', message)
const badAddress = (message: string) => new HttpError(422, 'bad_address', message)

export const holdsSecret = (text: string) => withoutKnownSecrets(text) !== text
/** Id, name and address are shown to everyone, so a key pasted into one of them must not get that far. */
export function assertNoKeyIn(...texts: string[]): void {
  if (texts.some(holdsSecret))
    throw badRequest(422, 'This holds one of your keys. A key goes only into the key field.')
}

/** The one spelling an address is stored in. */
export function addressOf(typed: string, local: boolean): string {
  const problem = addressProblem(typed, local)
  if (problem) throw badAddress(problem)
  const address = new URL(typed).href.replace(/\/+$/, '')
  // Spelling a character as %XX makes it longer; an address over the limit could be stored and never answered.
  if (!ModelProviderSchema.shape.baseUrl.safeParse(address).success)
    throw badAddress('This address is too long.')
  return address
}

/** What the key store wouldn't take is refused here, not trimmed in silence. `shown`: texts that everyone sees. */
export function assertKey(key: string, shown: readonly string[]): void {
  const address = key.includes('://')
  if (!address && !isKey(key))
    throw badRequest(400, 'A key has 16 to 512 letters, digits and signs, without spaces.')
  if (shown.some((text) => text.includes(key)))
    throw badRequest(422, 'This is part of a provider’s name or address, so it can’t be a key.')
  if (address)
    throw badRequest(400, 'This is a web address, not a key. The address goes into its own field.')
}

export function keyDoor({ port, keys, security, facts }: KeyDoorDeps) {
  async function readersNow(request: FastifyRequest): Promise<KeyReader[]> {
    let timer: NodeJS.Timeout | undefined
    try {
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('The agents were not listed in time')),
          READERS_MS,
        )
      })
      const agents = await Promise.race([port.engines.listAgents(), late])
      return KeyReadersResponseSchema.parse({ items: keyReaders(agents, facts()) }).items
    } catch (error) {
      request.log.warn({ err: redactLogError(error, request.headers) }, 'Agents not listed')
      throw new HttpError(
        503,
        'agents_unknown',
        "Score couldn't list the agents, so it can't say who could read this key.",
      )
    } finally {
      clearTimeout(timer)
    }
  }
  return {
    readersNow,
    async verifyPassword(request: FastifyRequest, password: string): Promise<void> {
      if (!security) throw new HttpError(501, 'unsupported', 'Keys can’t be changed here.')
      await security.verify(password, sessionKey(request.headers.cookie))
    },
    /** The person agreed to exactly the readers of this moment. Nothing may wait between this and the write. */
    async assertAccepted(request: FastifyRequest, acceptReaders: readonly string[]): Promise<void> {
      const readers = await readersNow(request)
      const accepted = new Set(acceptReaders)
      const current = new Set(readers.map((reader) => reader.agentId))
      if (accepted.size !== current.size || [...current].some((agentId) => !accepted.has(agentId)))
        throw new HttpError(
          409,
          'readers_changed',
          'The agents that could read this key have changed. Check the list and try again.',
          readers,
        )
    },
    sealed(request: FastifyRequest, { id, origin }: { id: string; origin: string }, key: string) {
      try {
        return keys.seal({ id, origin }, key)
      } catch (error) {
        request.log.error({ err: redactLogError(error, request.headers) }, 'Key not sealed')
        throw new HttpError(
          503,
          'security_store_unavailable',
          'Can’t read the file that protects saved keys, so this key wasn’t saved. Check `sealing.key` in Score’s folder.',
        )
      }
    },
  }
}
