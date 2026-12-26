import { expect, test, vi } from 'vitest'
import { bearer, withServer } from './mcp-servers-helpers.ts'

// What a server that is greeted gets, byte for byte. Taken before the headers of 2026-07-28 came: nothing of those may be here.

test('a greeted server gets exactly the requests it got before, for its tools and for a call', async () => {
  const w = await withServer(bearer)
  await w.test()
  await w.run(w.asked('search', { q: 'Grüne\n=?base64?x?=' }))
  await vi.waitFor(() => expect(w.server.methods().filter((one) => one === 'DELETE')).toHaveLength(2)) // prettier-ignore
  // The end of one talk isn't waited for, so it can come after the start of the next.
  const sent = w.server.asked.map(({ raw }) => raw.replaceAll('\r\n', '\n'))
  const ends = sent.filter((raw) => raw.startsWith('DELETE'))
  expect(new Set(ends).size).toBe(1)
  expect([...sent.filter((raw) => !raw.startsWith('DELETE')), ends[0]].join('\n----\n'))
    .toMatchInlineSnapshot(`
      "POST /mcp HTTP/1.1
      host: tools.example
      user-agent: Score
      accept: application/json, text/event-stream
      content-type: application/json
      authorization: Bearer made-up secret of a server 1
      accept-encoding: identity
      content-length: 175
      Connection: close

      {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{"elicitation":{"form":{}}},"clientInfo":{"name":"Score","version":"1"}}}
      ----
      POST /mcp HTTP/1.1
      host: tools.example
      user-agent: Score
      accept: application/json, text/event-stream
      content-type: application/json
      mcp-session-id: made-up-session
      mcp-protocol-version: 2025-11-25
      authorization: Bearer made-up secret of a server 1
      accept-encoding: identity
      content-length: 54
      Connection: close

      {"jsonrpc":"2.0","method":"notifications/initialized"}
      ----
      POST /mcp HTTP/1.1
      host: tools.example
      user-agent: Score
      accept: application/json, text/event-stream
      content-type: application/json
      mcp-session-id: made-up-session
      mcp-protocol-version: 2025-11-25
      authorization: Bearer made-up secret of a server 1
      accept-encoding: identity
      content-length: 58
      Connection: close

      {"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
      ----
      POST /mcp HTTP/1.1
      host: tools.example
      user-agent: Score
      accept: application/json, text/event-stream
      content-type: application/json
      authorization: Bearer made-up secret of a server 1
      accept-encoding: identity
      content-length: 175
      Connection: close

      {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{"elicitation":{"form":{}}},"clientInfo":{"name":"Score","version":"1"}}}
      ----
      POST /mcp HTTP/1.1
      host: tools.example
      user-agent: Score
      accept: application/json, text/event-stream
      content-type: application/json
      mcp-session-id: made-up-session
      mcp-protocol-version: 2025-11-25
      authorization: Bearer made-up secret of a server 1
      accept-encoding: identity
      content-length: 54
      Connection: close

      {"jsonrpc":"2.0","method":"notifications/initialized"}
      ----
      POST /mcp HTTP/1.1
      host: tools.example
      user-agent: Score
      accept: application/json, text/event-stream
      content-type: application/json
      mcp-session-id: made-up-session
      mcp-protocol-version: 2025-11-25
      authorization: Bearer made-up secret of a server 1
      accept-encoding: identity
      content-length: 114
      Connection: close

      {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search","arguments":{"q":"GrÃ¼ne\\n=?base64?x?="}}}
      ----
      DELETE /mcp HTTP/1.1
      host: tools.example
      user-agent: Score
      mcp-session-id: made-up-session
      mcp-protocol-version: 2025-11-25
      authorization: Bearer made-up secret of a server 1
      accept-encoding: identity
      Connection: close

      "
    `)
})
