import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { HttpError, registerErrorHandlers } from '../errors.ts'
import type { Config } from '../config.ts'
import { refuseForeignTargets } from '../request-target.ts'

// The HTTPS setup guide. Remote mode is HTTPS-only (5.18): a plain-HTTP request, or any request while no certificate is
// configured, gets this page instead of the app. It is static, shows no secrets and loads nothing from outside.
export const GUIDE_PATH = '/setup/https'
export const CA_PATH = '/setup/https/score-ca.crt'

const HOST = /^(?:[a-z\d](?:[a-z\d.-]*[a-z\d])?|\[[\da-f:.]+\])(?::\d{1,5})?$/i

const GUIDE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"

function secureAuthority(hostHeader: string | undefined, origins: readonly string[]): string {
  // The Host header comes from the client: it only reaches the page when it is a plain host[:port].
  if (hostHeader && HOST.test(hostHeader)) return hostHeader
  return new URL(origins[0] ?? 'https://localhost').host
}

const PAGE_HEAD = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Score needs HTTPS</title>
<style>
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; background: #ECEEF2; color: #12131A; font: 16px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 760px; margin: 0 auto; padding: 32px 16px 64px; }
.card { background: #fff; border-radius: 28px; padding: 28px 32px; margin-bottom: 20px; }
h1 { font-size: 30px; line-height: 1.15; margin: 0 0 12px; }
h2 { font-size: 20px; margin: 0 0 8px; }
h3 { font-size: 16px; margin: 18px 0 4px; }
p, ul, ol { margin: 0 0 12px; }
li { margin-bottom: 4px; }
code, pre { font-family: ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace; font-size: 14px; }
pre { background: #ECEEF2; border-radius: 14px; padding: 12px 16px; overflow-x: auto; }
a.button { display: inline-block; background: #12131A; color: #fff; text-decoration: none; padding: 12px 22px; border-radius: 999px; font-weight: 600; }
.note { color: #4a4d5c; }
@media (max-width: 480px) { .card { padding: 22px 18px; } }
</style>
</head>
<body>
<main>
`

const DEVICE_STEPS = `<h3>Windows</h3>
<p>Open the file, choose Install Certificate, <em>Current User</em>, Place all certificates in the following store, <em>Trusted Root Certification Authorities</em>. Windows shows a thumbprint and asks. Restart the browser.</p>
<h3>macOS</h3>
<p>Open the file (Keychain Access opens), add it to the <em>login</em> keychain, double-click it, expand Trust and set <em>Always Trust</em>. Restart the browser.</p>
<h3>iOS and iPadOS</h3>
<p>Open the file in Safari and allow the profile download. Settings, General, VPN &amp; Device Management: install the profile. Then Settings, General, About, Certificate Trust Settings: switch on full trust for Score's certificate authority.</p>
<h3>Android</h3>
<p>Settings, Security, Encryption &amp; credentials, Install a certificate, CA certificate. Choose the downloaded file. (Some versions: Settings, search for &quot;CA certificate&quot;.)</p>
<h3>Linux and Chrome</h3>
<p>Chrome and Chromium: Settings, Privacy and security, Security, Manage certificates, Authorities, Import the file and trust it for websites. System-wide on Debian or Ubuntu: copy it to <code>/usr/local/share/ca-certificates/score-ca.crt</code> and run <code>sudo update-ca-certificates</code>. Firefox: Settings, Privacy &amp; Security, View Certificates, Authorities, Import.</p>`

/** For a computer in the home network that came without https: where Score is, and the one file that it needs first. */
function doorPage(origin: string): string {
  return `${PAGE_HEAD}<section class="card">
<h1>Score needs a secure (HTTPS) connection</h1>
<p>This is a Score in your home network. It opens only at its https address.</p>
<p><a class="button" href="${origin}/">Open the secure address</a></p>
<p class="note">If your browser warns about the certificate there, do the step below once on this computer.</p>
</section>
<section class="card">
<h2>Once on each computer: Score's certificate authority</h2>
<p><a href="${CA_PATH}">Download Score's certificate authority (score-ca.crt)</a>. It lets this computer recognise that Score is really the one it talks to. It is a public file without any secret, and it is only meant for computers that open this Score.</p>
<p>Your computer will trust what this authority signs for addresses in home networks and for the names Score was set up with, so install it only if you know whose Score this is. Compare the fingerprint your computer shows with the one that <code>scripts/score door</code> shows on the computer Score runs on.</p>
${DEVICE_STEPS}
<p>Then open <a href="${origin}/">${origin}</a> with the pairing link you were given.</p>
</section>
</main>
</body>
</html>
`
}

function guidePage(secureUrl: string): string {
  return `${PAGE_HEAD}<section class="card">
<h1>Score needs a secure (HTTPS) connection</h1>
<p>You reached Score over plain HTTP. Score only serves its app over HTTPS when it runs on your network, so this page is all that is shown here.</p>
<p><a class="button" href="${secureUrl}">Open the secure address</a></p>
<p class="note">If that link shows a certificate warning, or does not open, follow the steps below once.</p>
</section>
<section class="card">
<h2>Why HTTPS is required</h2>
<p>Over plain HTTP everything between your browser and Score, including the pairing cookie, API keys and conversations, can be read by anyone on the same network. Browsers also switch off features Score needs (secure cookies, the clipboard, random identifiers) on pages that are not served securely. Only this machine (localhost) counts as secure without HTTPS.</p>
</section>
<section class="card">
<h2>Option A (recommended): Score's own certificate</h2>
<p>On the machine that runs Score:</p>
<pre>scripts/score tls
scripts/score stop
scripts/score start</pre>
<p>This creates a small local certificate authority and a certificate for this machine in <code>$SCORE_HOME/tls/</code> (default <code>~/.score/tls/</code>). Then install the authority on every device that opens Score, so the browser trusts it:</p>
<p><a href="${CA_PATH}">Download Score's certificate authority (score-ca.crt)</a>. It contains only the public certificate. The private key never leaves the server.</p>
${DEVICE_STEPS}
<p class="note">Running <code>scripts/score tls</code> again keeps the same authority and only renews the server certificate, so devices stay trusted. <code>scripts/score tls --new-ca</code> replaces both and every device must install the new file.</p>
</section>
<section class="card">
<h2>Option B: your own certificate</h2>
<p>If you already have a certificate the devices trust (from a reverse proxy, Tailscale, or your own authority), point Score at it before starting:</p>
<pre>SCORE_TLS_CERT=/path/to/fullchain.pem
SCORE_TLS_KEY=/path/to/private-key.pem
SCORE_PUBLIC_ORIGINS=https://your-name:8741</pre>
<p>The public origin must be the https address people type in the browser.</p>
</section>
<section class="card">
<h2>Then</h2>
<p>Restart Score (<code>scripts/score stop</code>, then <code>scripts/score start</code>) and open the https address: <a href="${secureUrl}">${secureUrl}</a>. Pair each browser with the link <code>scripts/score pair</code> prints.</p>
</section>
</main>
</body>
</html>
`
}

function registerGuideRoutes(
  app: FastifyInstance,
  { home, page }: { home: string; page: (host: string | undefined) => string },
): void {
  app.get(GUIDE_PATH, async (request, reply) => {
    return reply
      .header('content-security-policy', GUIDE_CSP)
      .header('x-content-type-options', 'nosniff')
      .header('referrer-policy', 'no-referrer')
      .header('cache-control', 'no-store')
      .type('text/html; charset=utf-8')
      .send(page(request.headers.host))
  })
  // Only the public certificate, from one fixed path; the private key sits next to it and is never read here.
  app.get(CA_PATH, async (_request, reply) => {
    let pem: string
    try {
      pem = readFileSync(join(home, 'tls', 'ca.crt'), 'utf8')
    } catch {
      throw new HttpError(
        404,
        'not_found',
        'There is no certificate authority yet. Run scripts/score tls first.',
      )
    }
    if (!pem.includes('BEGIN CERTIFICATE') || pem.includes('PRIVATE KEY'))
      throw new HttpError(
        404,
        'not_found',
        'There is no certificate authority yet. Run scripts/score tls first.',
      )
    return reply
      .header('content-disposition', 'attachment; filename="score-ca.crt"')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'no-store')
      .type('application/x-x509-ca-cert')
      .send(pem)
  })
}

const fullGuide =
  (config: Config) =>
  (host: string | undefined): string =>
    guidePage(`https://${secureAuthority(host, config.remote?.origins ?? [])}/`)

/** The guide and CA download on the HTTPS app too (same page in both modes). */
export function registerHttpsGuide(app: FastifyInstance, config: Config): void {
  registerGuideRoutes(app, { home: config.home, page: fullGuide(config) })
}

/** A plain-HTTP app: the guide, `426 https_required` under /api, and a redirect to the guide for everything else. */
export function buildGuideApp(
  config: Config,
  logger: FastifyServerOptions['logger'] = false,
): FastifyInstance {
  const app = Fastify({ logger, trustProxy: false, forceCloseConnections: true })
  registerErrorHandlers(app)
  refuseForeignTargets(app)
  registerGuideRoutes(app, { home: config.home, page: fullGuide(config) })
  sendToHttps(app, [GUIDE_PATH, CA_PATH], GUIDE_PATH, `the setup guide at ${GUIDE_PATH}`)
  return app
}

/**
 * Plain HTTP at an address of the network door (decision 280). In the home network: where to go, and the file to install once. At a
 * ts.net name the certificate is known everywhere already, so there is only the way to the https address.
 */
export function buildDoorGuide({
  home,
  origin,
  ownAuthority,
}: {
  home: string
  origin: string
  ownAuthority: boolean
}): FastifyInstance {
  const app = Fastify({ logger: false, trustProxy: false, forceCloseConnections: true })
  registerErrorHandlers(app)
  refuseForeignTargets(app)
  if (ownAuthority) registerGuideRoutes(app, { home, page: () => doorPage(origin) })
  const paths = ownAuthority ? [GUIDE_PATH, CA_PATH] : []
  sendToHttps(app, paths, ownAuthority ? GUIDE_PATH : `${origin}/`, origin)
  return app
}

/** Nothing but `paths` is answered over plain HTTP: `/api` is told so, and every other path goes to `location`. */
function sendToHttps(
  app: FastifyInstance,
  paths: readonly string[],
  location: string,
  words: string,
): void {
  // onRequest runs before body parsing, so no request body or content type can get past it.
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?', 1)[0]!
    if ((request.method === 'GET' || request.method === 'HEAD') && paths.includes(path)) return
    if (path === '/api' || path.startsWith('/api/'))
      return reply
        .code(426)
        .header('cache-control', 'no-store')
        .header('upgrade', 'TLS/1.2')
        .send({
          error: {
            code: 'https_required',
            message: `Score is only served over HTTPS. Open ${words}`,
          },
        })
    return reply.code(308).header('location', location).header('cache-control', 'no-store').send()
  })
}
