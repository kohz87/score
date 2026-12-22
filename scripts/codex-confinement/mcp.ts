// A made-up tool server on this computer, standing in for Score's own: one tool that returns one word.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface ToolServer {
  url: string
  /** The methods that were asked, in order. */
  asked: string[]
  close(): void
}

export async function startToolServer(word: string): Promise<ToolServer> {
  const asked: string[] = []
  const answers: Record<string, (params: { protocolVersion?: string }) => unknown> = {
    initialize: (params) => ({
      protocolVersion: params.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'score-check', version: '1' },
    }),
    ping: () => ({}),
    'tools/list': () => ({
      tools: [
        {
          name: 'secret_word',
          description: 'Returns the word of this test.',
          inputSchema: { type: 'object', properties: {} },
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        },
      ],
    }),
    'tools/call': () => ({ content: [{ type: 'text', text: word }] }),
  }
  const server = createServer((request, response) => {
    let body = ''
    request.setEncoding('utf8').on('data', (chunk: string) => (body += chunk))
    request.on('end', () => {
      if (request.method !== 'POST') return void response.writeHead(405).end()
      let call: { id?: unknown; method?: string; params?: object }
      try {
        call = JSON.parse(body) as typeof call
      } catch {
        return void response.writeHead(400).end()
      }
      asked.push(call.method ?? '')
      if (call.id === undefined) return void response.writeHead(202).end()
      const answer = answers[call.method ?? '']
      response.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: call.id,
          ...(answer
            ? { result: answer(call.params ?? {}) }
            : { error: { code: -32601, message: 'not known' } }),
        }),
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    asked,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
