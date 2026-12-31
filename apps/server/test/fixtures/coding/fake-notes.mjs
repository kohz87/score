// What the stand-ins do with the notes of their agent, and what else they did before: a turn that a test writes down as steps, in
// the file of SCORE_CODING_FAKE_NOTES. The steps come out as each program tells them; the tool server is the real thing.
import { readFileSync } from 'node:fs'
import { openScreen } from './fake-screen.mjs'

const say = (record) => process.stdout.write(`${JSON.stringify(record)}\n`)

/**
 * A step is `{run: command}`, `{tool: name, input}` (any other tool), `{remember | forget | recall: arguments}`, `{all: [steps]}` at once,
 * or `{wait: ms}`. With `quiet` the program doesn't tell of the call; with `under` it is one of its sub-agent's.
 */
export async function playNotes(runtime, args) {
  const steps = JSON.parse(readFileSync(process.env.SCORE_CODING_FAKE_NOTES, 'utf8'))
  const claude = runtime === 'claude-code'
  const notes = await openScreen(args, 'score_memory')
  let count = 0
  const session = claude
    ? 'f0000000-0000-4000-8000-00000000fa4e'
    : '0199aaaa-0000-7000-8000-00000000fa4e'
  say(claude ? { type: 'system', subtype: 'init', session_id: session, model: 'made-up' } : { type: 'thread.started', thread_id: session }) // prettier-ignore
  const block = (type, content, under) =>
    say({ type, message: { role: type, content: [content] }, parent_tool_use_id: under ?? null })
  /** Tells of a call and returns how to tell of its end. */
  const call = (name, input, under) => {
    const id = `call_${(count += 1)}`
    if (claude) {
      block('assistant', { type: 'tool_use', id, name, input }, under)
      return (text, failed) => block('user', { type: 'tool_result', tool_use_id: id, content: text, is_error: failed === true }, under) // prettier-ignore
    }
    const [, server, tool] = /^mcp__(\w+?)__(\w+)$/.exec(name) ?? []
    const item = server
      ? { id, type: 'mcp_tool_call', server, tool, arguments: input }
      : { id, type: 'command_execution', command: input.command, aggregated_output: '' }
    say({ type: 'item.started', item: { ...item, status: 'in_progress' } })
    return (_text, failed) => say({ type: 'item.completed', item: { ...item, ...(server ? {} : { exit_code: 0 }), status: failed ? 'failed' : 'completed' } }) // prettier-ignore
  }
  const said = []
  const act = async (step) => {
    if (step.all) return Promise.all(step.all.map(act))
    if (step.wait) return new Promise((resolve) => setTimeout(resolve, step.wait))
    if (step.run) return call('Bash', { command: step.run })('done')
    if (step.tool) return call(step.tool, step.input ?? {}, step.under)('done')
    const [name] = ['remember', 'forget', 'recall'].filter((one) => step[one])
    const over = step.quiet
      ? () => undefined
      : call(`mcp__score_memory__${name}`, step[name], step.under)
    if (!notes) return said.push('no tool')
    const { result, error } = await notes.use(name, step[name])
    const text = error?.message ?? result.content[0].text
    over(text, Boolean(error || result.isError))
    said.push(text)
  }
  for (const step of steps) await act(step)
  await notes?.close()
  const reply = said.join('\n') || 'Done.'
  if (claude) {
    block('assistant', { type: 'text', text: reply })
    say({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: session, total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 2 } }) // prettier-ignore
  } else {
    say({ type: 'item.completed', item: { id: 'said', type: 'agent_message', text: reply } })
    say({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 2 } }) // prettier-ignore
  }
}
