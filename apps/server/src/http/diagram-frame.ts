import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { sendContained } from './page-view.ts'

/**
 * Where a Mermaid diagram becomes a picture (decision 284). An agent wrote its text, and the program that reads it is large and not
 * ours: so it runs in a worker, in a page without an origin that reaches nothing. Score's page gives it the program and the texts
 * through a channel, and takes back only the text of an SVG, which it shows as a picture (apps/web/src/routes/chat/diagrams.ts).
 */

/** How long one diagram may take; then its worker ends, whatever it does. */
const MOST_MS = 10_000
/** `limits` and `securityLevel` are Score's alone: Mermaid takes neither from the text of a diagram. */
export const DIAGRAM_WORKER = `;onmessage = async ({ data: { n, text, dark } }) => {
  try {
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', linkSchemes: [],
      limits: { maxSourceLength: 20000, maxEdges: 500, maxNodes: 1000, maxDepth: 20, maxOutputLength: 2000000, maxLayoutWork: 1500000 },
      // The colours themselves: a saved file is read by more than browsers.
      output: { cssVariables: false },
    })
    const { svg, width, height } = await mermaid.render('diagram', text)
    postMessage({ n, svg, width, height })
  } catch (error) {
    postMessage({ n, why: error?.code === 'LIMIT' ? 'large' : 'mistake' })
  }
}`
const SCRIPT = `'use strict'
addEventListener('message', function taken({ source, data, ports: [port] }) {
  // Any other page of the chat can send words here too, and is heard by nobody.
  if (source !== parent || !port) return
  removeEventListener('message', taken)
  const address = URL.createObjectURL(new Blob([data, ${JSON.stringify(DIAGRAM_WORKER)}], { type: 'text/javascript' }))
  let worker = null
  port.onmessage = ({ data: asked }) => {
    const end = (answer) => {
      clearTimeout(timer)
      port.postMessage({ ...answer, n: asked.n })
    }
    const over = (why) => {
      worker.terminate()
      worker = null
      end({ why })
    }
    const timer = setTimeout(over, ${MOST_MS}, 'slow')
    worker ??= new Worker(address)
    worker.onmessage = ({ data }) => data.n === asked.n && end(data)
    worker.onerror = () => over('broken')
    worker.postMessage(asked)
  }
})`

const PAGE = `<!doctype html><meta charset="utf-8"><title>Diagrams</title><script>${SCRIPT}</script>`
const POLICY = [
  'sandbox allow-scripts',
  "default-src 'none'",
  // The worker is made of the text that Score's page gave; nothing can be fetched here.
  `script-src 'sha256-${createHash('sha256').update(SCRIPT).digest('base64')}' blob:`,
  'worker-src blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ')

export function registerDiagramFrame(app: FastifyInstance): void {
  app.get('/api/diagram-frame', async (_request, reply) => sendContained(reply, PAGE, POLICY))
}
