import type { FastifyReply } from 'fastify'

/**
 * RT.U1-11: an HTML file as a page, asked for with `view=page` and shown in the panel's frame. An agent wrote it, so it may
 * reach nothing, wherever it is opened. The answer is a page of Score's own that holds the file in a frame:
 * - `sandbox` without a word more: no scripts, no forms, no new tabs, no redirect by `<meta>`, and an origin of its own (no
 *   cookies, no way to Score's window). The frame inside inherits it.
 * - A page can still send its frame elsewhere by a link that is clicked. That asks the policy of the page around it, and
 *   this one allows no address. Served bare, a file in a tab of its own would have nobody around it to ask.
 * Only its own inline styles, and pictures and fonts that are part of it, work.
 */
export const PAGE_POLICY = [
  'sandbox',
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  'font-src data:',
  "form-action 'none'",
  'base-uri about:',
  "frame-ancestors 'self'",
].join('; ')

/**
 * Links do nothing, but for those to a place in the page; without this a click would leave an empty frame. The base makes
 * `#place` mean this page, not the address of the page around it; only the first base of a page counts.
 */
const FIRST =
  '<base href="about:srcdoc">' +
  '<meta http-equiv="x-dns-prefetch-control" content="off">' +
  '<style>a[href]:not([href^="#"]),area{pointer-events:none}</style>'

/**
 * No policy covers a connection that `<link>` opens ahead of time, and its host name alone can say something. A frame could
 * hold such a link in its `srcdoc`. Neither does anything else in a page that may load nothing.
 */
const quiet = (page: string): string =>
  page.replace(/<link(?=[\s/>])/gi, '<meta').replace(/<(\/?)iframe(?=[\s/>])/gi, '<$1object')

const attribute = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;')

export const pageAround = (page: string): string =>
  '<!doctype html><html><head><meta charset="utf-8"><title>Preview</title><style>' +
  'html,body{height:100%;margin:0;background:#fff}iframe{display:block;width:100%;height:100%;border:0}' +
  `</style></head><body><iframe sandbox title="Preview" srcdoc="${attribute(FIRST + quiet(page))}"></iframe></body></html>`

export function sendPage(reply: FastifyReply, page: string | Buffer): FastifyReply {
  return reply
    .header('X-Content-Type-Options', 'nosniff')
    .header('X-DNS-Prefetch-Control', 'off')
    .header('Referrer-Policy', 'no-referrer')
    .header('Content-Security-Policy', PAGE_POLICY)
    .header('Content-Type', 'text/html; charset=utf-8')
    .header('Content-Disposition', 'inline')
    .send(pageAround(page.toString('utf8')))
}
