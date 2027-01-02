import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { sendContained } from './page-view.ts'

/**
 * Where an SVG of an agent is drawn (decision 284). A few lines can ask for more shapes than a computer can paint, and no count
 * foresees everything (packages/contract/src/svg-weight.ts): in Score's own page one would stop all of Score. So it is painted
 * here, in a page without an origin, which browsers run in a program of its own. It is only ever a picture: no script of it runs
 * and nothing is fetched.
 */
const SCRIPT = `'use strict'
addEventListener('message', function taken({ source, data, ports: [port] }) {
  if (source !== parent || !port || typeof data !== 'string') return
  removeEventListener('message', taken)
  const picture = new Image()
  const isThere = (said) => {
    port.postMessage(said)
    port.onmessage = () => port.postMessage(null)
  }
  picture.onerror = () => isThere('broken')
  picture.onload = () => {
    // Painted once where nobody sees it: what hangs, hangs before Score hears that it is there.
    const { naturalWidth: width, naturalHeight: height } = picture
    const scale = Math.min(1, 1200 / Math.max(width, height, 1))
    const paper = new OffscreenCanvas(Math.max(1, width * scale), Math.max(1, height * scale)).getContext('2d')
    paper.drawImage(picture, 0, 0, paper.canvas.width, paper.canvas.height)
    paper.getImageData(0, 0, 1, 1)
    document.body.append(picture)
    isThere({ width, height })
  }
  picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data)
})`
const STYLE =
  ':root{color-scheme:light dark}html,body{height:100%;margin:0;overflow:hidden}' +
  'img{display:block;width:100%;height:100%;object-fit:contain}'
const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

const PAGE = `<!doctype html><meta charset="utf-8"><title>Drawing</title><style>${STYLE}</style><body><script>${SCRIPT}</script>`
const POLICY = [
  'sandbox allow-scripts',
  "default-src 'none'",
  `script-src ${hash(SCRIPT)}`,
  `style-src ${hash(STYLE)}`,
  'img-src data:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ')

export function registerDrawingFrame(app: FastifyInstance): void {
  app.get('/api/drawing-frame', async (_request, reply) => sendContained(reply, PAGE, POLICY))
}
