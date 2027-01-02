import { APP_DRAWN_PICTURE_MAX, type Message } from '@score/contract'
import type { FastifyReply } from 'fastify'
import { HttpError } from '../../errors.ts'
import { MessageParams, readMessage } from './chats.ts'
import { asked, type AppApiDeps, type Part } from './context.ts'
import { ELSEWHERE, namedIn } from './drawn-named.ts'
import { FileNumberSchema } from './files.ts'

// The pictures, drawings and pages that a reply names (decision 284). The phone gets their places and numbers with the text, and asks
// by the number: no name and no path ever comes from a phone. What may be shown is the web's own rule (`readNamed`).

/** At one time, of all phones together: each is held in memory. */
const AT_ONCE = 4
let under = 0

/** The bytes of the `n`-th that a message names, or the sentence that says why not. */
export async function sendDrawn(
  { readNamed }: Pick<AppApiDeps, 'readNamed'>,
  message: Message | undefined,
  n: number,
  reply: FastifyReply,
) {
  if (message?.streaming)
    throw new HttpError(409, 'conflict', 'This reply is still being written. Try again when it is done.') // prettier-ignore
  const one = message && [...namedIn(message).values()].flat()[n]
  if (!message || !one) throw new HttpError(404, 'not_found', 'This picture isn’t there.')
  if (one.name === null) throw new HttpError(409, 'only_in_score', ELSEWHERE)
  if (under >= AT_ONCE)
    throw new HttpError(429, 'busy', 'Too many pictures at once. Try again in a moment.')
  // A phone that is gone already never closes again.
  if (reply.raw.destroyed) return reply.hijack()
  under += 1
  reply.raw.once('close', () => (under -= 1))
  const agentId = message.author.kind === 'agent' ? message.author.agentId : ''
  const { kind, title, type, bytes } = await readNamed({
    ...{ agentId, messageId: message.id, name: one.name },
  }).catch(asToldToPhones)
  if (kind === 'picture' && bytes.length > APP_DRAWN_PICTURE_MAX)
    throw new HttpError(413, 'payload_too_large', 'This picture is too large to show here.')
  const words = one.words.replace(/[\p{C}\p{Z}\s]+/gu, ' ').trim()
  const called = { page: 'Page', drawing: 'Drawing', picture: 'Picture' }[kind]
  const own = title === called ? '' : title
  return (
    reply
      .header('x-score-kind', kind)
      .header(
        'x-score-title',
        encodeURIComponent([...(own || words || called)].slice(0, 80).join('').toWellFormed()),
      )
      .header('content-type', type)
      // For a program that takes it for a page of its own.
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('content-disposition', 'attachment')
      .send(bytes)
  )
}
/** The web's refusals, by the codes that the app knows. */
function asToldToPhones(error: unknown): never {
  if (!(error instanceof HttpError)) throw error
  const { status, message } = error
  if (status === 404) throw new HttpError(404, 'not_found', message)
  if (status === 413) throw new HttpError(413, 'payload_too_large', message)
  if (status === 415) throw new HttpError(415, 'unsupported', message)
  throw new HttpError(409, 'only_in_score', message)
}

export const drawnRoute: Part = (app, deps) => {
  const Params = MessageParams.extend({ n: FileNumberSchema })
  app.get('/chats/:chatId/messages/:messageId/drawn/:n', async (request, reply) => {
    const { n, ...at } = asked(Params, request.params)
    return sendDrawn(
      deps,
      deps.db.read((sqlite) => readMessage(sqlite, at)),
      n,
      reply,
    )
  })
}
