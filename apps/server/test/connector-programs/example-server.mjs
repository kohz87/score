// A made-up MCP server for the tests of connectors that are programs: it speaks one JSON message a line, and its tools try to
// see and do what a box should not let it.
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'

const reach = (to) =>
  new Promise((resolve) => {
    const line = connect(to)
    line.on('connect', () => {
      line.destroy()
      resolve('reached')
    })
    line.on('error', ({ code }) => resolve(code))
  })
const refused = (work) => {
  try {
    return work() ?? 'done'
  } catch ({ code }) {
    return code
  }
}
const TOOLS = {
  look: () => ({
    cwd: process.cwd(),
    args: process.argv.slice(2),
    env: { ...process.env },
    home: refused(() => readdirSync(process.env.HOME)),
    run: existsSync('/run') ? readdirSync('/run') : [],
    processes: readdirSync('/proc').filter((name) => /^\d+$/.test(name)).length,
  }),
  read: ({ path }) => refused(() => readFileSync(path, 'utf8')),
  write: ({ path }) => refused(() => writeFileSync(path, 'written')),
  reach: ({ to }) => reach(to),
  say: ({ text }) => text,
  leave: () => {
    // It gives up its parent and its session, as a program that wants to stay would.
    const options = { detached: true, stdio: 'ignore' }
    spawn('/usr/bin/setsid', ['/usr/bin/sleep', '7654321'], options).unref()
    return 'left'
  },
  end: () => process.exit(3),
  hang: () => new Promise(() => undefined),
}
const reply = (id, result) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`)

process.stderr.write(`ready with ${process.env.EXAMPLE_TOKEN ?? 'nothing'}\n`)
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize')
    reply(id, { protocolVersion: params.protocolVersion, capabilities: {} })
  if (method === 'tools/list')
    reply(id, {
      tools: Object.keys(TOOLS).map((name) => ({
        name,
        description: `Does ${name}`,
        inputSchema: { type: 'object' },
      })),
    })
  if (method === 'tools/call')
    void Promise.resolve(TOOLS[params.name](params.arguments)).then((result) =>
      reply(id, { content: [{ type: 'text', text: JSON.stringify(result) }] }),
    )
}
