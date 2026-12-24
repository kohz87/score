// How the stand-in for Claude Code asks (RT.CC-11): it starts the MCP server of its `--mcp-config` itself and talks to it as
// 2.1.355 did in the lead's test, so everything from the bridge to the card is the real thing.
//   {"_ask":{"tool_name":"Bash","input":{…},"tool_use_id":"toolu_x"},"parent":"toolu_agent"?}   shows the step and asks
//   {"_ask":[{…},{…}]}   several at once
//   {"_answer":"toolu_x","allowed":[…lines],"refused":[…lines]}   waits for that answer and goes on as it says
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'

const value = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const tool = (id, name, input, parent) => ({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  ...(parent ? { parent_tool_use_id: parent } : {}),
})
const result = (id, content, isError, parent) => ({
  type: 'user',
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }],
  },
  ...(parent ? { parent_tool_use_id: parent } : {}),
})

export function openAsks(args) {
  const asksHost = value(args, '--permission-prompts') === 'host'
  const name = value(args, '--permission-prompt-tool')?.split('__')
  const config = value(args, '--mcp-config')
  const pending = new Map()
  const answers = new Map()
  let server = null
  let ready = null
  let count = 0

  const send = (message) =>
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  const call = (method, params, id = (count += 1)) =>
    new Promise((resolve) => {
      pending.set(id, resolve)
      send({ id, method, params })
    })

  async function start() {
    const { command, args: rest } = JSON.parse(readFileSync(config, 'utf8')).mcpServers[name[1]]
    server = spawn(command, rest, { stdio: ['pipe', 'pipe', 'inherit'] })
    server.stdin.on('error', () => undefined)
    let text = ''
    server.stdout.setEncoding('utf8')
    server.stdout.on('data', (chunk) => {
      const lines = (text + chunk).split('\n')
      text = lines.pop()
      for (const line of lines) {
        const message = JSON.parse(line)
        pending.get(message.id)?.(message.result ?? { error: message.error })
        pending.delete(message.id)
      }
    })
    server.on('exit', () => {
      for (const resolve of pending.values()) resolve({ error: 'gone' })
      pending.clear()
    })
    await call('server/discover', {}, 'discover-1')
    await call('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'claude-code', version: 'fixture' },
    })
    send({ method: 'notifications/initialized' })
    const { tools } = await call('tools/list', {})
    if (tools?.[0]?.name !== name[2]) throw new Error('The server has no such tool')
  }

  async function ask(question) {
    if (!asksHost) return { behavior: 'deny', message: NOBODY }
    ready ??= start()
    await ready
    const said = await call('tools/call', {
      name: name[2],
      arguments: question,
      _meta: { 'claudecode/toolUseId': question.tool_use_id, progressToken: count },
    })
    try {
      return JSON.parse(said.content[0].text)
    } catch {
      return { behavior: 'deny', message: 'The permission tool gave no answer' }
    }
  }

  return {
    async step(directive) {
      if (directive._ask) {
        const questions = JSON.parse(
          JSON.stringify([directive._ask].flat()).replaceAll('{{FAKE_KEY}}', KEY),
        )
        for (const one of questions)
          answers.set(one.tool_use_id, { answer: ask(one), parent: directive.parent })
        return questions.map((one) =>
          tool(one.tool_use_id, one.tool_name, one.input, directive.parent),
        )
      }
      const { answer, parent } = answers.get(directive._answer)
      const { behavior, message } = await answer
      const allowed = behavior === 'allow'
      return [
        result(
          directive._answer,
          allowed ? (directive.output ?? 'done') : message,
          !allowed,
          parent,
        ),
        ...((allowed ? directive.allowed : directive.refused) ?? []),
      ]
    },
    /** The real program ends its servers before it ends itself. */
    async close() {
      if (!server) return
      const gone = new Promise((resolve) => server.once('exit', resolve))
      server.stdin.end()
      await gone
    },
  }
}

/** Looks like a key and is none, put together here so that no search for keys finds one. */
const KEY = ['sk', 'ant', 'api03', 'made0up1'.repeat(5)].join('-')
const NOBODY =
  'Permission for this tool use was denied. This session has no way to ask: nobody can answer a permission prompt here.'
