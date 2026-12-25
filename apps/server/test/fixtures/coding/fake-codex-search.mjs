// Codex as a web search (RT.R3-30), made up: no page is asked. The events are those of a real search with 0.170.0, shortened,
// about example pages. How it ends is chosen by `[search:NAME]` in the words or by SCORE_CODING_FAKE_SEARCH.
import { spawn } from 'node:child_process'
import { appendFileSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)

/** The names 0.170.0 has, in columns. SCORE_CODING_FAKE_FEATURES: other names, or `fail`. */
export function fakeFeatures() {
  const names =
    process.env.SCORE_CODING_FAKE_FEATURES ??
    'apps plugins remote_plugin browser_use browser_use_external computer_use in_app_browser hooks image_generation ' +
      'skill_search goals multi_agent_v2 shell_tool sleep_tool tool_suggest unified_exec'
  if (names === 'fail') process.exit(2)
  for (const name of names.split(' ')) console.log(`${name.padEnd(28)}stable             true`)
  process.exit(0)
}

export const isSearch = (args) => args[0] === 'exec' && args.includes('web_search="live"')

export async function fakeSearch(args, prompt) {
  const { env } = process
  if (env.SCORE_CODING_FAKE_LOG)
    appendFileSync(
      env.SCORE_CODING_FAKE_LOG,
      `${JSON.stringify({
        ...{ search: true, args, cwd: process.cwd(), files: readdirSync(process.cwd()), prompt },
        ...{ env: Object.keys(env).sort(), pid: process.pid },
      })}\n`,
    )
  const how = /\[search:([a-z-]+)\]/.exec(prompt)?.[1] ?? env.SCORE_CODING_FAKE_SEARCH ?? 'answer'
  const lines = readFileSync(join(here, 'codex-search.jsonl'), 'utf8').split('\n').filter(Boolean)
  const whole = `${lines.join('\n')}\n`
  if (how === 'stubborn') for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => {})
  await wait(Number(env.SCORE_CODING_FAKE_SEARCH_MS ?? 0))
  process.stdout.write(`${lines.slice(0, 5).join('\n')}\n`)
  const failed = (message) => {
    say({ type: 'error', message })
    say({ type: 'turn.failed', error: { message } })
  }
  switch (how) {
    case 'quota':
      failed('You’ve hit your usage limit (secret-looking-words). Try again at 5 PM.')
      await wait(50)
      process.exit(1)
      break
    case 'stderr-quota':
      process.stderr.write('ERROR: You’ve hit your usage limit (secret-looking-words).\n')
      await wait(50)
      process.exit(1)
      break
    case 'broken':
      failed('secret-looking-words')
      await wait(50)
      process.exit(1)
      break
    case 'shell':
      // It would go on for a minute after that.
      say({
        type: 'item.started',
        item: { id: 'item_9', type: 'command_execution', command: 'ls ~', status: 'in_progress' },
      })
      await wait(60_000)
      break
    case 'hang':
    case 'stubborn':
      await wait(60_000)
      break
    case 'cut':
      process.stdout.write(whole.slice(whole.indexOf(lines[5]), -40))
      break
    case 'exit':
      process.stdout.write(`${lines.slice(5).join('\n')}\n`)
      await wait(50)
      process.exit(3)
      break
    case 'orphan':
      spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }).unref()
      process.stdout.write(`${lines.slice(5).join('\n')}\n`)
      break
    default:
      process.stdout.write(`${lines.slice(5).join('\n')}\n`)
  }
}
