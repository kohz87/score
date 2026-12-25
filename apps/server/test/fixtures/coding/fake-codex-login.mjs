// The made-up `codex login` of the fake CLI (RT.CX-1), for the tests and for the owner's look at it in fake mode. The
// words, colours and streams are those of Codex 0.170.0 (read in OpenAI's public source); the code is plainly not a real one.
//
// SCORE_CODING_FAKE_LOGIN        ok (default) | refused | silent | other-host | stubborn | orphan | broken
// SCORE_CODING_FAKE_LOGIN_MS     how long the "person" takes to type the code (default 12 s)
// SCORE_CODING_FAKE_LOGIN_STATUS in | out | odd: a fixed answer to `login status`
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const blue = (text) => `\x1b[94m${text}\x1b[0m`
const gray = (text) => `\x1b[90m${text}\x1b[0m`
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const prompt = (address) =>
  `\nWelcome to Codex [v${gray('0.170.0')}]\n${gray("OpenAI's command-line coding agent")}\n` +
  '\nFollow these steps to sign in with ChatGPT using device code authorization:\n' +
  `\n1. Open this link in your browser and sign in to your account\n   ${blue(address)}\n` +
  `\n2. Enter this one-time code ${gray('(expires in 15 minutes)')}\n   ${blue('TEST-00000')}\n` +
  `\n${gray('Continue only if you started this login in Codex. If a website or another person gave you this code, cancel.')}\n\n`

export async function fakeCodexLogin(args) {
  const { env } = process
  const fail = (text) => {
    process.stderr.write(`${text}\n`)
    process.exit(1)
  }
  // Each server has its own: the folder its Codex was given, or one named by the server's process.
  const mark = env.CODEX_HOME
    ? join(env.CODEX_HOME, 'score-fake-signed-in')
    : join(tmpdir(), `score-fake-codex-${process.ppid}`)
  if (args[0] === 'status') {
    const fixed = env.SCORE_CODING_FAKE_LOGIN_STATUS
    if (fixed === 'odd') fail('Something new: secret-looking-words')
    if (fixed ? fixed === 'out' : !existsSync(mark)) fail('Not logged in')
    process.stderr.write(
      fixed === 'key' ? 'Logged in using an API key - sk-*****abc\n' : 'Logged in using ChatGPT\n',
    )
    process.exit(0)
  }
  if (args[0] !== '--device-auth') fail('unexpected argument')
  if (env.SCORE_CODING_FAKE_LOGIN_LOG)
    appendFileSync(env.SCORE_CODING_FAKE_LOGIN_LOG, `${process.pid}\n`)
  const scenario = env.SCORE_CODING_FAKE_LOGIN ?? 'ok'
  // As the real one: whoever was signed in is signed out first.
  rmSync(mark, { force: true })
  if (scenario === 'refused')
    fail(
      'Error logging in: device code login is not enabled for this Codex server. Use the browser login or verify the server URL.',
    )
  if (scenario === 'broken') fail('Error logging in: secret-looking-words')
  if (scenario === 'stubborn') for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => {})
  if (scenario === 'orphan') {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
      stdio: 'ignore',
    })
    if (env.SCORE_CODING_FAKE_LOGIN_LOG)
      appendFileSync(env.SCORE_CODING_FAKE_LOGIN_LOG, `${child.pid}\n`)
  }
  if (scenario === 'silent') await wait(600_000)
  await wait(400)
  const host = scenario === 'other-host' ? 'auth.openai.com.example.com' : 'auth.openai.com'
  process.stdout.write(prompt(`https://${host}/codex/device`))
  await wait(Number(env.SCORE_CODING_FAKE_LOGIN_MS ?? 12_000))
  mkdirSync(dirname(mark), { recursive: true })
  writeFileSync(mark, '')
  process.stderr.write('Successfully logged in\n')
  process.exit(0)
}
