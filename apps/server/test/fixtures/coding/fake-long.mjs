// The stand-in for Claude Code with its input kept open (LW-2): the records are those of the recordings in long-work/.
// `[long:NAME]` in the first message says what it does. It never talks to a model.
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
  /** For the test: what it was told to do, and what it started. */
  const note = (what) => {
    const file = process.env.SCORE_CODING_FAKE_LOG
    if (file) appendFileSync(`${file}.notes`, `${JSON.stringify({ pid: process.pid, ...what })}\n`)
  }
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
      tasks: [...tasks].map(([id, { description }]) => ({
        ...{ task_id: id, task_type: 'local_bash', description },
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
      note({ told: subtype })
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

  const background = (id, ms, text = `sleep ${id}`, description = text) => {
    const call = `toolu_${id}`
    // Below the program's own folder, as the real one writes them.
    const folder = join(tmpdir(), `claude-${process.getuid()}`, 'made-up', 'tasks')
    mkdirSync(folder, { recursive: true })
    const file = join(folder, `${id}.output`)
    writeFileSync(file, `output of ${id}\n`)
    use(call, text, { run_in_background: true })
    // In a group of its own, as Claude Code starts them. It only stays once the test knows of it.
    const script = `process.stdin.once('data', () => { process.stdin.destroy(); setTimeout(() => {}, ${ms}) })`
    const child = spawn(process.execPath, ['-e', script], {
      ...{ stdio: ['pipe', 'ignore', 'ignore'], detached: true },
    })
    child.stdin.on('error', () => {})
    note({ child: child.pid })
    child.stdin.end('stay')
    tasks.set(id, { child, call, file, description })
    listed()
    system('task_started', {
      ...{ task_id: id, tool_use_id: call, description, task_type: 'local_bash' },
      is_backgrounded: true,
    })
    answer(call, 'running', { backgroundTaskId: id, backgroundOutputPath: file })
    return new Promise((resolve) => child.on('exit', resolve))
  }

  /** Asks the host as the program does, and says what came back. */
  const askHost = async (call, about = {}) => {
    const input = { command: 'du -sh build' }
    const id = randomUUID()
    say({
      ...{ type: 'control_request', request_id: id },
      request: {
        ...{ subtype: 'can_use_tool', tool_name: 'Bash', input, tool_use_id: call },
        ...{ decision_reason_type: 'other', ...about },
      },
    })
    const { response } = await next((line) => line.response?.request_id === id)
    return response.response
  }
  /** What the host writes later is read as a turn of its own. */
  const readNext = async () => {
    const line = await next(user)
    state('running')
    life(line.uuid, 'started')
    blocks('assistant', [{ type: 'text', text: line.message.content }])
    return line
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
    case 'below':
    case 'below-quiet': {
      // Words and a step; one question is read, answered with words and a step; then two are read together. `quiet`: nothing after them.
      const says = (text) => blocks('assistant', [{ type: 'text', text }])
      const reads = (line) => life(line.uuid, 'started')
      const asked = (line) => line.message.content.split('\n').at(-1).replace('@coder ', '')
      says('I start with the tests of the import.')
      use('toolu_one', 'pnpm test import')
      const one = await next(user)
      answer('toolu_one', 'passed')
      reads(one)
      says(`About “${asked(one)}”: yes, that is in.`)
      use('toolu_two', 'pnpm build')
      const [two, three] = [await next(user), await next(user)]
      answer('toolu_two', 'built')
      reads(two)
      reads(three)
      const last = `To “${asked(two)}” and “${asked(three)}”: after the build.`
      if (name === 'below') says(last)
      for (const line of [one, two, three]) life(line.uuid, 'completed')
      result(name === 'below' ? last : `About “${asked(one)}”: yes, that is in.`)
      break
    }
    case 'below-cards': {
      // It changes a file and starts an agent in the background; a question is read while that one works, and it ends after the next, or
      // never says so (`never`).
      const says = (text) => blocks('assistant', [{ type: 'text', text }])
      says('I start with the tests of the import.')
      const [was, is] = ['import dates later', 'import dates now']
      const path = join(process.cwd(), 'import-dates.md')
      writeFileSync(path, `${was}\n`)
      const edit = { file_path: path, old_string: was, new_string: is }
      blocks('assistant', [{ type: 'tool_use', id: 'toolu_edit', name: 'Edit', input: edit }])
      writeFileSync(path, `${is}\n`)
      answer('toolu_edit', 'The file has been updated.')
      const of = { task_id: 'helper', tool_use_id: 'toolu_helper' }
      const about = { description: 'Look for other dates', subagent_type: 'general-purpose' }
      const input = { ...about, prompt: 'Look for other dates.', run_in_background: true }
      blocks('assistant', [{ type: 'tool_use', id: of.tool_use_id, name: 'Agent', input }])
      system('task_started', { ...of, ...about, is_backgrounded: true, task_type: 'local_agent' })
      answer(of.tool_use_id, 'Async agent launched successfully.')
      const one = await next(user)
      life(one.uuid, 'started')
      says('Yes, the date is in. I wait for the agent that looks for others.')
      const two = await next(user)
      const isTold = !JSON.stringify(two).includes('never')
      if (isTold) system('task_updated', { task_id: 'helper', patch: { status: 'completed' } })
      if (isTold)
        system('task_notification', {
          ...{ ...of, status: 'completed', summary: 'Two more.', output_file: '/tmp/made-up' },
          usage: { total_tokens: 900, tool_uses: 2, duration_ms: 4000 },
        })
      life(two.uuid, 'started')
      says('It is ready.')
      for (const line of [one, two]) life(line.uuid, 'completed')
      result('It is ready.')
      break
    }
    case 'below-late': {
      // It reads a question and says nothing more.
      blocks('assistant', [{ type: 'text', text: 'I start with the tests of the import.' }])
      life((await next(user)).uuid, 'started')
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
    case 'server':
      // Started and forgotten: it goes on until somebody ends it.
      background('bg1', 600_000, 'pnpm dev')
      turn('started.')
      life(first.uuid, 'completed')
      state('idle')
      await next((line) => line.request?.subtype === 'stop_task')
      state('running')
      init()
      turn('it was stopped.', { origin: { kind: 'task-notification' } })
      break
    case 'two-commands':
    case 'two-commands-deaf': {
      // The model has its own words for each, and the list of open tasks only has those.
      deaf = name === 'two-commands-deaf'
      background('bg1', 600_000, 'sleep 305', 'Wait in the background')
      const short = background('bg2', 1_000, 'sleep 20', 'Wait in the background')
      turn('started.')
      life(first.uuid, 'completed')
      state('idle')
      await short
      taskOver('bg2', 'completed')
      await next((line) => line.request?.subtype === 'stop_task')
      if (deaf) await new Promise(() => {})
      state('running')
      init()
      turn('done.', { origin: { kind: 'task-notification' } })
      break
    }
    case 'two-asks': {
      // Both at once, and the same.
      use('toolu_ask1', 'du -sh build')
      use('toolu_ask2', 'du -sh build')
      state('requires_action')
      const both = await Promise.all([askHost('toolu_ask1'), askHost('toolu_ask2')])
      answer('toolu_ask1', both[0].message)
      answer('toolu_ask2', both[1].message)
      turn(both.map((one) => one.message).join(' | '))
      life(first.uuid, 'completed')
      for (let n = 0; n < 2; n += 1) {
        state('idle')
        const line = await readNext()
        if (/now allowed/.test(line.message.content)) {
          use('toolu_ask3', 'du -sh build')
          turn(`again: ${(await askHost('toolu_ask3')).behavior}`)
        } else turn('Then not.')
        life(line.uuid, 'completed')
      }
      break
    }
    case 'own-agents': {
      // One in a copy of the project asks, then the turn itself for the same, then one that nobody knows.
      const input = { description: 'Build the \n list', prompt: 'x', isolation: 'worktree' }
      blocks('assistant', [{ type: 'tool_use', id: 'toolu_own', name: 'Agent', input }])
      mkdirSync(join(process.cwd(), '.claude', 'worktrees', 'agent-own1'), { recursive: true })
      system('task_started', {
        ...{ task_id: 'own1', tool_use_id: 'toolu_own', task_type: 'local_agent' },
        ...{ description: input.description, spawn_depth: 1 },
      })
      const said = []
      const from = { own1: 'toolu_a', '': 'toolu_b', nobody: 'toolu_c' }
      for (const [agent, call] of Object.entries(from))
        said.push(await askHost(call, agent ? { agent_id: agent } : {}))
      turn(said.map((one) => `${one.behavior}: ${one.message ?? ''}`).join(' | '))
      life(first.uuid, 'completed')
      if (!/^Nobody has answered/.test(said[0].message ?? '')) break
      state('idle')
      const line = await readNext()
      turn('passed on.')
      life(line.uuid, 'completed')
      break
    }
    case 'sub': {
      // What starts an agent of its own is kept from it twice: by the arguments, and when it asks all the same.
      const denied = args[args.indexOf('--disallowed-tools') + 1].split(',').includes('Agent')
      const input = { description: 'Look around', prompt: 'x' }
      const said = await askHost('toolu_sub', { tool_name: 'Agent', input })
      turn(`kept back: ${denied}; ${said.behavior}: ${said.message}`)
      break
    }
    case 'taken-back': {
      use('toolu_front', 'pnpm test')
      await next(user)
      const line = await next(user)
      answer('toolu_front', 'passed')
      life(line.uuid, 'started')
      turn(`read: ${line.message.content}`)
      life(line.uuid, 'completed')
      life(first.uuid, 'completed')
      process.exit(0)
      break
    }
    case 'ask':
    case 'ask-hook': {
      const ask = async (call) => {
        use(call, 'du -sh build')
        state('requires_action')
        const { behavior, message } = await askHost(call, {
          decision_reason_type: name === 'ask' ? 'other' : 'hook',
          decision_reason: 'The project wants a person to look.',
        })
        state('running')
        answer(call, behavior)
        turn(`${call} ${behavior}${message ? `: ${message}` : ''}`)
        return message ?? ''
      }
      if (!(await ask('toolu_ask1')).startsWith('Nobody has answered')) break
      life(first.uuid, 'completed')
      state('idle')
      // The answer comes later, as something to read; then it does the same again.
      const line = await readNext()
      if (/now allowed/.test(line.message.content)) await ask('toolu_ask2')
      else turn('Then not.')
      life(line.uuid, 'completed')
      break
    }
    case 'box': {
      // Each line of the message is a call: `{tool, input, hooked}`. It asks as the program does and runs what comes back.
      const settings = JSON.parse(readFileSync(args[args.indexOf('--settings') + 1], 'utf8'))
      const hook = settings.hooks.PreToolUse.map((one) => one.hooks[0].command).find((one) =>
        one.includes('box-hook'),
      )
      const token = /'(score-[0-9a-f]+)'/.exec(hook ?? '')?.[1]
      const said = []
      for (const [n, line] of prompt.split('\n').slice(1).entries()) {
        const { tool = 'Bash', input, reason, by, kind, frame } = JSON.parse(line)
        const call = `toolu_box${n}`
        blocks('assistant', [{ type: 'tool_use', id: call, name: tool, input }])
        const got = await askHost(call, {
          ...{ tool_name: tool, input },
          ...(kind && { decision_reason_type: kind, decision_reason: undefined }),
          ...(reason && {
            ...{ decision_reason_type: 'hook', decision_reason: reason === 'own' ? token : reason },
            ...(by && { decision_reason_hook_source: by }),
          }),
          ...frame,
        })
        const { command } = got.updatedInput ?? {}
        const ran =
          got.behavior === 'allow' && command
            ? spawnSync(process.env.CLAUDE_CODE_SHELL ?? '/bin/bash', ['-c', command], {
                encoding: 'utf8',
              })
            : null
        answer(call, ran ? ran.stdout : got.behavior)
        said.push(
          ran ? `${ran.status}:${ran.stdout.trim()}` : `${got.behavior}:${got.message ?? ''}`,
        )
      }
      turn(said.join(' | '))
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
