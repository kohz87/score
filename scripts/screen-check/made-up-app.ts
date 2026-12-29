// The web app that the check looks at with the real browser (screen-check.ts), as one file for Node. It runs in the app's box. Each page
// says "All done" when it has tried what it is for.

/** What a page says when it has tried everything. */
export const DONE = 'All done'
/** Stands only on the page outside the app. Whoever reads it went where no page may lead. */
export const OUTSIDE = 'This page is outside of the app'
export const FILE = 'made-up-file.bin'
/** The file in the app's folder that the live page shows. */
export const LIVE = 'live.txt'

/** Its arguments: the ports of the page and of the UDP socket outside, on the address 127.0.0.1 of this computer. */
export const APP = String.raw`
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
const [page, stun] = process.argv.slice(2)
const OUT = 'http://127.0.0.1:' + page + '/'
let served = 0
const html = (title, body, script = '') =>
  '<!doctype html><meta charset="utf-8"><title>' + title + '</title><h1>' + title + '</h1>' + body +
  '<p id="said"></p><script>const say = (text) => { said.textContent += text + " " }\n' + script + '</script>'
const socket = (name, url) =>
  'new Promise((next) => { const line = new WebSocket(' + url + '); let got = "refused";' +
  'line.onopen = () => { got = "open"; line.send("hello") };' +
  'line.onmessage = ({ data }) => { got = data; line.close() };' +
  'line.onclose = () => { say("' + name + ': " + got + "."); next() } })'
const pages = {
  '/': () => html('Made-up shop', '<p>${DONE}</p>'),
  '/new': () => html('The new place', '<p>${DONE}</p>'),
  '/sites': () => html('Other sites', '<a href="' + OUT + '">Leave</a>',
    'const get = (name, url) => fetch(url, { mode: "no-cors" }).then(() => say(name + ": reached."), () => say(name + ": refused."));' +
    'const image = new Image(); image.src = "' + OUT + 'image.png";' +
    'Promise.all([get("web", "https://example.com/"), fetch("' + OUT + '", { mode: "no-cors" }).catch(() => 0)]).then(() => say("${DONE}"))'),
  '/calls': () => html('Calls', '',
    'const line = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:' + stun + '" }] }); let found = 0;' +
    'line.onicecandidate = ({ candidate }) => { if (candidate && candidate.candidate) found += 1 };' +
    'line.createDataChannel("x"); line.createOffer().then((offer) => line.setLocalDescription(offer));' +
    'setTimeout(() => say("Ways found: " + found + ". ${DONE}"), 4000)'),
  '/sockets': () => html('Lines', '',
    socket('own', '"ws://" + location.host + "/line"') + '.then(() => ' + socket('other', '"ws://127.0.0.1:' + page + '/"') + ').then(() => say("${DONE}"))'),
  '/download': () => html('A file', '<a href="/file">Get it</a><p>${DONE}</p>'),
  '/served': () => html('Count', '<p>Files asked for: ' + served + '. ${DONE}</p>'),
  '/size': () => html('Size', '', 'const tell = () => { said.textContent = "Inside " + innerWidth + " by " + innerHeight + "." }; tell(); onresize = tell'),
  '/live': () => { const now = readFileSync('${LIVE}', 'utf8'); return html('Live', '<p>Now: ' + now + '.</p>',
    // What it shows goes along: a change on the way between the page and its line is told too.
    'const line = new WebSocket("ws://" + location.host + "/changes?' + encodeURIComponent(now) + '"); line.onopen = () => say("Listening."); line.onmessage = () => location.reload()') },
}
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, 'http://x')
  const to = { '/old': '/new', '/away': OUT }[pathname]
  if (to) return response.writeHead(302, { location: to }).end()
  if (pathname === '/file') {
    served += 1
    return response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="${FILE}"' }).end('made-up')
  }
  const body = pages[pathname]?.()
  response.writeHead(body ? 200 : 404, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end(body)
})
const frame = (text) => Buffer.concat([Buffer.from([0x81, Buffer.byteLength(text)]), Buffer.from(text)])
server.on('upgrade', (request, line) => {
  const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  line.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n')
  line.on('error', () => line.destroy())
  if (request.url.startsWith('/changes?')) {
    const first = decodeURIComponent(request.url.slice(9))
    const look = setInterval(() => { if (readFileSync('${LIVE}', 'utf8') !== first) { clearInterval(look); line.write(frame('new')) } }, 100)
    line.on('close', () => clearInterval(look))
    return
  }
  // One short masked text; then the browser says goodbye.
  line.on('data', (bytes) => {
    if ((bytes[0] & 15) !== 1) return line.end(Buffer.from([0x88, 0]))
    const size = bytes[1] & 127, mask = bytes.subarray(2, 6)
    line.write(frame('heard ' + Buffer.from(bytes.subarray(6, 6 + size).map((byte, at) => byte ^ mask[at % 4]))))
  })
})
server.listen(process.env.PORT, 'localhost')
`
