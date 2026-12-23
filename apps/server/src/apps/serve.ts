import type { FastifyReply, FastifyRequest } from 'fastify'
import { sendContained, sendPage } from '../http/page-view.ts'
import { scriptsIn } from './browsers.ts'
import { appPage } from './page.ts'

/**
 * Whether the browser says that a page of Score's asks for this, for a frame. Pages can't set these headers. A browser that
 * says nothing (an old one, or plain http from another computer) gets the page without scripts.
 */
export const isFrameOfScore = (headers: FastifyRequest['headers']): boolean =>
  headers['sec-fetch-dest'] === 'iframe' && headers['sec-fetch-site'] === 'same-origin'

/** An app: with its scripts in a frame of Score's in a browser that keeps its walls (browsers.ts), and anywhere else as a still page. */
export function sendApp(request: FastifyRequest, reply: FastifyReply, html: string): FastifyReply {
  if (!isFrameOfScore(request.headers) || !scriptsIn(request.headers).run)
    return sendPage(reply, html)
  const { page, policy } = appPage(html)
  return sendContained(reply, page, policy)
}
