import type { FastifyReply } from 'fastify'

/**
 * RT.U1-11: an HTML file as a page, asked for with `view=page` and shown in the panel's sandboxed frame. The header
 * makes the page a stranger to Score wherever it is opened: an origin of its own (no cookies, no storage, no way to
 * Score's window), nothing from the network and no forms. Only its own inline styles, scripts and pictures work.
 */
export const PAGE_POLICY = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  'font-src data:',
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ')

export function sendPage(reply: FastifyReply, page: string | Buffer): FastifyReply {
  return reply
    .header('X-Content-Type-Options', 'nosniff')
    .header('Referrer-Policy', 'no-referrer')
    .header('Content-Security-Policy', PAGE_POLICY)
    .header('Content-Type', 'text/html; charset=utf-8')
    .header('Content-Disposition', 'inline')
    .send(page)
}
