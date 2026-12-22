import type { FastifyRequest, onSendHookHandler } from 'fastify'

type Body = Record<string, unknown>

/**
 * A receipt holds 64 KB, compressed; a profile text may have 256 KB. So the receipt of an answer with texts is stored
 * without them, and a repeated request gets them put back. Without this the text was saved, the first answer was a 500 and
 * every retry a 409 `idempotency_pending`.
 */
export function textsOutsideReceipts(
  store: onSendHookHandler,
  /** The answer without its texts, or null when it has none. */
  cut: (body: Body, request: FastifyRequest) => Body | null,
  /** The answer whole again, for a repeated request. */
  fill: (request: FastifyRequest, body: Body) => Body,
): onSendHookHandler[] {
  const whole = new WeakMap<FastifyRequest, string>()
  const before: onSendHookHandler<unknown> = async (request, _reply, payload) => {
    if (typeof payload !== 'string') return payload
    const body = cut(JSON.parse(payload) as Body, request)
    if (!body) return payload
    whole.set(request, payload)
    return JSON.stringify({ ...body, textsLeftOut: true })
  }
  const after: onSendHookHandler<unknown> = async (request, _reply, payload) => {
    const sent = whole.get(request)
    if (sent !== undefined) return sent
    if (typeof payload !== 'string') return payload
    const { textsLeftOut, ...body } = JSON.parse(payload) as Body
    return textsLeftOut === true ? JSON.stringify(fill(request, body)) : payload
  }
  return [before, store, after]
}
