// The stand-in for Claude Code with its input kept open (LW-2): the records are those of the recordings in long-work/.
// `[long:NAME]` in the first message says what it does. It never talks to a model.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const SESSION = '00000000-0000-4000-8000-00000000fa4e'

/** @param {string[]} args  @param {(first: string) => void} begun */
export async function playLong(args, begun) {
  const say = (record) =>
    process.stdout.write(
      `${JSON.stringify({ ...record, session_id: SESSION, uuid: randomUUID() })}\n`,
    )
  const system = (subtype, rest = {}) => say({ type: 'system', subtype, ...rest })
  const state = (now) => system('session_state_changed', { state: now })
  const life = (id, now) => say({ type: 'command_lifecycle', command_uuid: id, state: now })
  const blocks = (type, content, rest = {}) =>
    say({ type, message: { role: type, content }, parent_tool_use_id: null, ...rest })
  const use = (id, command, more = {}) =>
    blocks('assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command, ...more } }])
  const answer = (id, content, result = {}) =>
    blocks('user', [{ type: 'tool_result', tool_use_id: id, content }], { tool_use_result: result })
  const result = (text, rest = {}) =>
    say({
      ...{ type: 'result', subtype: 'success', is_error: false, num_turns: 1, result: text },
      ...{ usage: { input_tokens: 10, output_tokens: 2 }, total_cost_usd: 0.01, ...rest },
    })
  const init = () => system('init', { model: 'made-up' })
  const turn = (text, rest) => {
    blocks('assistant', [{ type: 'text', text }])
    result(text, rest)
  }

  /** What the host wrote, handed to whoever waits for it. */
  const waiting = []
  const kept = []
  const next = (fits) =>
    new Promise((resolve) => {
      const at = kept.findIndex(fits)
      if (at !== -1) return resolve(kept.splice(at, 1)[0])
      waiting.push({ fits, resolve })
    })
  const tasks = new Map()
  const told = []
  const listed = () =>
    system('background_tasks_changed', {
      tasks: [...tasks].map(([id, { text }]) => ({
        ...{ task_id: id, task_type: 'local_bash', description: text },
      })),
    })
  const taskOver = (id, status) => {
    const task = tasks.get(id)
    if (!task) return
    tasks.delete(id)
    system('task_updated', { task_id: id, patch: { status } })
    system('task_notification', {
      ...{ task_id: id, tool_use_id: task.call, output_file: task.file },
      ...{ status: status === 'killed' ? 'stopped' : status, summary: 'ended (exit code 0)' },
    })
    listed()
  }
  const lines = createInterface({ input: process.stdin })
  let deaf = false
  lines.on('line', (text) => {
    const line = JSON.parse(text)
    if (line.type === 'control_request' && !deaf) {
      const { subtype, task_id: id } = line.request
      if (subtype === 'stop_task') {
        tasks.get(id)?.child.kill('SIGTERM')
        taskOver(id, 'killed')
      }
      const done = { subtype: 'success', request_id: line.request_id, response: {} }
      say({ type: 'control_response', response: done })
    }
    if (line.type === 'user') life(line.uuid, 'queued')
    const at = waiting.findIndex(({ fits }) => fits(line))
    if (at === -1) kept.push(line)
    else waiting.splice(at, 1)[0].resolve(line)
  })
  const closed = new Promise((resolve) => lines.on('close', resolve))
  const user = (line) => line.type === 'user'
  const interrupted = next((line) => line.request?.subtype === 'interrupt')

  const background = (id, ms, text = `sleep ${id}`) => {
    const call = `toolu_${id}`
    const file = join(tmpdir(), `${id}.output`)
    writeFileSync(file, `output of ${id}\n`)
    use(call, text, { run_in_background: true })
    const child = spawn(process.execPath, ['-e', `setTimeout(() => {}, ${ms})`], {
      stdio: 'ignore',
    })
    tasks.set(id, { child, call, file, text })
    listed()
    system('task_started', {
      ...{ task_id: id, tool_use_id: call, description: text, task_type: 'local_bash' },
      is_backgrounded: true,
    })
    answer(call, 'running', { backgroundTaskId: id, backgroundOutputPath: file })
    return new Promise((resolve) => child.on('exit', resolve))
  }

  const first = await next(user)
  const prompt = first.message.content
  begun(prompt)
  state('running')
  life(first.uuid, 'started')
  init()
  const name = /\[long:([a-z-]+)\]/.exec(prompt)?.[1] ?? 'basic'
  /** Everything of a turn that was asked to stop. */
  const stopped = async () => {
    await interrupted
    result('', { subtype: 'error_during_execution', is_error: true })
    life(first.uuid, 'cancelled')
    state('idle')
  }
  switch (name) {
    case 'message': {
      // A step in front; what is written meanwhile is read after it.
      use('toolu_front', 'pnpm test')
      const line = await next(user)
      answer('toolu_front', 'passed')
      told.push(line.message.content)
      life(line.uuid, 'started')
      blocks('assistant', [{ type: 'text', text: `read: ${line.message.content}` }])
      life(line.uuid, 'completed')
      result(`read: ${line.message.content}`)
      break
    }
    case 'unread':
      // It ends without having read what was written.
      use('toolu_front', 'pnpm test')
      await next(user)
      answer('toolu_front', 'passed')
      turn('only the first')
      life(first.uuid, 'completed')
      process.exit(0)
      break
    case 'background': {
      const ended = background('bg1', 3500)
      turn('started.')
      life(first.uuid, 'completed')
      state('idle')
      await ended
      taskOver('bg1', 'completed')
      state('running')
      init()
      turn('ended.', { origin: { kind: 'task-notification' } })
      break
    }
    case 'stop':
      void background('bg1', 600_000)
      use('toolu_front', 'sleep 600')
      await stopped()
      break
    case 'deaf':
      // Hears nothing, and leaves a program behind.
      deaf = true
      process.on('SIGINT', () => {})
      void background('bg1', 600_000)
      await new Promise(() => {})
      break
    case 'ask':
    case 'ask-hook': {
      const ask = async (call) => {
        const input = { command: 'du -sh build' }
        use(call, input.command)
        state('requires_action')
        const id = randomUUID()
        say({
          ...{ type: 'control_request', request_id: id },
          request: {
            ...{ subtype: 'can_use_tool', tool_name: 'Bash', input, tool_use_id: call },
            decision_reason_type: name === 'ask' ? 'other' : 'hook',
            decision_reason: 'The project wants a person to look.',
          },
        })
        const { response } = await next((line) => line.type === 'control_response')
        state('running')
        const { behavior, message } = response.response
        answer(call, behavior)
        turn(`${call} ${behavior}${message ? `: ${message}` : ''}`)
        return message ?? ''
      }
      if (!(await ask('toolu_ask1')).startsWith('Nobody has answered')) break
      life(first.uuid, 'completed')
      state('idle')
      // The answer comes later, as something to read; then it does the same again.
      const line = await next(user)
      state('running')
      life(line.uuid, 'started')
      blocks('assistant', [{ type: 'text', text: line.message.content }])
      if (/now allowed/.test(line.message.content)) await ask('toolu_ask2')
      else turn('Then not.')
      life(line.uuid, 'completed')
      break
    }
    case 'hang':
      await interrupted
      await new Promise(() => {})
      break
    case 'env': {
      const has = Object.entries(process.env).filter(([key]) => /^(?:BASH_|CLAUDE_)/.test(key))
      turn(JSON.stringify(Object.fromEntries(has)))
      break
    }
    default:
      turn('done.')
  }
  life(first.uuid, 'completed')
  state('idle')
  await closed
  process.exit(0)
}
