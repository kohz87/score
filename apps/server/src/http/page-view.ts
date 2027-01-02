import type { FastifyReply, FastifyRequest } from 'fastify'
import { PAGE_GUARD, quiet } from './page-guard.ts'

/**
 * An HTML file as a page, asked for with `view=page` (RT.U1-11). An agent wrote it, so it may reach nothing, wherever it is
 * opened. The answer is a page of Score's own that holds the file in a frame:
 * - `sandbox`: an origin of its own (no cookies, no way to Score's window), no forms, no new tabs, no dialogs, no downloads.
 *   Its scripts run only in a frame of Score (RT.U1-17, `scripts=1`); in a tab of its own they don't. The frame inside
 *   inherits all of it.
 * - A page can still send its frame elsewhere: by a script, a refresh, or a link that is clicked. That asks the policy of
 *   the page around it, and this one allows no address. Served bare, nobody would be there to ask. Score's own page allows
 *   its frames only Score (web-assets.ts).
 * - A browser may open a connection for an address before it asks the policy, and its host name alone can say something.
 *   `Connection-Allowlist` with an empty list stops that, and WebRTC, where the browser knows it.
 * - What no policy covers: page-guard.ts.
 * Only its own inline styles and scripts, and pictures and fonts that are part of it, work.
 */
const policy = (scripts: boolean): string =>
  [
    scripts ? 'sandbox allow-scripts' : 'sandbox',
    "default-src 'none'",
    ...(scripts
      ? [
          "script-src 'unsafe-inline'",
          'trusted-types default',
          "require-trusted-types-for 'script'",
        ]
      : []),
    "style-src 'unsafe-inline'",
    'img-src data:',
    'font-src data:',
    "connect-src 'none'",
    "worker-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    'base-uri about:',
    "frame-ancestors 'self'",
  ].join('; ')

/**
 * Links do nothing, but for those to a place in the page; without this a click would leave an empty frame. The base makes
 * `#place` mean this page, not the address of the page around it; only the first base of a page counts.
 */
export const FIRST =
  '<base href="about:srcdoc">' +
  '<meta http-equiv="x-dns-prefetch-control" content="off">' +
  '<style>a[href]:not([href^="#"]),area{pointer-events:none}</style>'

const attribute = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;')

/**
 * The policies again in the page itself, for the day a proxy drops the header: the frame inherits them. A `<meta>` can't say
 * who may sandbox or frame the page.
 */
const repeated = (policies: readonly string[]): string =>
  policies
    .map((one) => one.split('; ').filter((part) => !/^(?:sandbox|frame-ancestors)\b/.test(part)))
    .map((one) => `<meta http-equiv="Content-Security-Policy" content="${one.join('; ')}">`)
    .join('')

/** Score's own page with one frame in it, which holds `held` and nothing else, and `note` above it, in plain words. */
export const frameAround = (
  held: string,
  title: string,
  attributes: string,
  policies: readonly string[],
  note = '',
  ground = '#fff',
): string =>
  `<!doctype html><html><head><meta charset="utf-8">${repeated(policies)}<title>${title}</title><style>` +
  `html,body{height:100%;margin:0;background:${ground}}` +
  'body{display:flex;flex-direction:column}' +
  'iframe{display:block;flex:1;min-height:0;width:100%;border:0}' +
  'p{margin:0;padding:12px 16px;font:15px/1.4 sans-serif;color:#12131a;background:#eceef2}' +
  `</style></head><body>${note && `<p role="status">${note}</p>`}` +
  `<iframe ${attributes} title="${title}" srcdoc="${attribute(held)}"></iframe></body></html>`

export const pageAround = (page: string, scripts = false): string =>
  frameAround(
    `${FIRST}${scripts ? `<script>${PAGE_GUARD}</script>` : ''}${quiet(page)}`,
    'Preview',
    scripts ? 'sandbox="allow-scripts"' : 'sandbox',
    [policy(scripts)],
    '',
    // The look of the frame around it reaches the page's own words for dark; one that has none stays white.
    'Canvas;color-scheme:light dark',
  )

/**
 * Whether the page may run its scripts: asked for, and not for a tab. A browser on another computer without HTTPS doesn't
 * say what it asks for; there the page would run in a tab too, held by the same walls.
 */
export const runsScripts = (request: FastifyRequest, asked: '1' | undefined): boolean =>
  asked === '1' && (request.headers['sec-fetch-dest'] ?? 'iframe') === 'iframe'

/** What every page of an agent goes out with, whatever its policy. */
export function sendContained(reply: FastifyReply, page: string, csp: string): FastifyReply {
  return (
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-DNS-Prefetch-Control', 'off')
      .header('Referrer-Policy', 'no-referrer')
      .header('Content-Security-Policy', csp)
      .header('Connection-Allowlist', '()')
      // The same address answers a frame and a tab differently.
      .header('Cache-Control', 'no-store')
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Content-Disposition', 'inline')
      .send(page)
  )
}

export function sendPage(
  reply: FastifyReply,
  page: string | Buffer,
  scripts = false,
): FastifyReply {
  return sendContained(reply, pageAround(page.toString('utf8'), scripts), policy(scripts))
}
