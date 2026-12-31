// How the stand-ins use the screen Score lends a turn (decision 249): they start the tool server as the program would, from the
// arguments it was given, and talk MCP to it. So the bridge, the line and the tools are the real thing.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'

/** So long a turn keeps its screen on when a test wants to watch it. */
const WATCHED_MS = 60_000

/** How this launch starts the server, or null: the turn has no screen. */
export function screenServer(args, NAME = 'score_screen') {
  const at = args.indexOf('--mcp-config')
  for (let n = at + 1; at !== -1 && args[n] !== undefined && !args[n].startsWith('--'); n += 1) {
    const found = JSON.parse(readFileSync(args[n], 'utf8')).mcpServers[NAME]
    if (found) return { command: found.command, args: found.args }
  }
  const set = (key) => {
    const start = `mcp_servers.${NAME}.${key}=`
    const value = args.find((arg) => arg.startsWith(start))
    return value && JSON.parse(value.slice(start.length))
  }
  const command = set('command')
  return command ? { command, args: set('args') } : null
}

export async function openScreen(args, name) {
  const start = screenServer(args, name)
  if (!start) return null
  const server = spawn(start.command, start.args, { stdio: ['pipe', 'pipe', 'inherit'] })
  const pending = new Map()
  let count = 0
  let gone = false
  const send = (message) =>
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  server.stdin.on('error', () => undefined)
  const ended = new Promise((resolve) => server.once('exit', resolve))
  void ended.then(() => {
    gone = true
    for (const resolve of pending.values()) resolve({ error: { message: 'gone' } })
    pending.clear()
  })
  let text = ''
  server.stdout.setEncoding('utf8')
  server.stdout.on('data', (chunk) => {
    const lines = (text + chunk).split('\n')
    text = lines.pop()
    for (const line of lines) {
      const message = JSON.parse(line)
      pending.get(message.id)?.(message)
      pending.delete(message.id)
    }
  })
  /** The whole message that comes back. */
  const request = (method, params = {}) =>
    new Promise((resolve) => {
      if (gone) return resolve({ error: { message: 'gone' } })
      const id = (count += 1)
      pending.set(id, resolve)
      send({ id, method, params })
    })
  const clientInfo = { name: 'made-up', version: '1' }
  const hello = await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo }) // prettier-ignore
  send({ method: 'notifications/initialized' })
  return {
    ...{ hello, request, pid: server.pid },
    use: (name, input = {}) => request('tools/call', { name, arguments: input }),
    async close() {
      server.stdin.end()
      await ended
    },
  }
}

/** Looks at the made-up app in a goal: notes one thing in the first round and finds it repaired in the next. */
export async function lookAtApp(args, round, watched = false) {
  const screen = await openScreen(args)
  if (!screen) return ''
  const { result: has } = await screen.request('tools/list')
  if (has?.tools.some(({ name }) => name === 'open_app')) {
    // A Linux desktop (decision 263).
    await screen.use('open_app', { path: '/orders/new' })
    await screen.use('look')
    await screen.use('click', { x: 110, y: 105 })
    await screen.use('look')
  } else {
    await screen.use('open', { path: '/orders/new' })
    await screen.use('size', { width: 390, height: 844 })
    await screen.use('look', { picture: true })
  }
  if (watched && round === 1) await new Promise((resolve) => setTimeout(resolve, WATCHED_MS))
  // A person may have used it meanwhile, and what they left has to be seen first.
  if (watched) await screen.use('look')
  const { result } =
    round === 1
      ? await screen.use('report', {
          ...{ title: 'The button “Send” is cut off', severity: 'high' },
          ...{ steps: 'Open New order on a phone.', should_be: 'All of the button can be seen.' },
        })
      : await screen.use('seen_again', { finding: 1, fixed: true })
  await screen.close()
  return ` ${result?.content?.[0]?.text ?? 'The screen gave no answer.'}`
}
