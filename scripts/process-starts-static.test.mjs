// RT.E1: every file under apps/server/src that can start a process is listed here with its reason, as is every mention
// of an engine's program name and every read of `.executable`; no file starts an engine by naming it.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, test } from 'vitest'

const SRC = 'apps/server/src'

const STARTS = {
  'code/git/box-program.ts': 'inside the box: Git in a folder of Code',
  'code/remote/remote-git.ts': 'git on Score’s clean copies, for push and pull (U4-5d)',
  'domain/about.ts': 'git and version facts for the About page',
  'hermes/live/cli.ts': 'the hermes CLI',
  'hermes/live/docker-check.ts': 'asks docker whether it runs',
  'hermes/live/fingerprint.ts': 'reads the Hermes checkout with git',
  'hermes/live/source-facts.ts': 'reads facts from the Hermes source',
  'http/terminal.ts': 'node-pty: the shell or live session the person opens',
  'connector-programs/box/program.mjs': 'inside the box: the program of a connector',
  'desks/box/desk.mjs': 'inside the box: the screen and the browser',
  'work-apps/box/app.mjs': 'inside the box: the app that agents work on',
  'work-apps/box/database.mjs': 'inside the same box: the PostgreSQL beside that app',
  'runtimes/score/sandbox/start-process.ts': 'docker, and the held helper that starts bwrap',
  'knowledge/git.ts': 'git in the knowledge vault',
  'knowledge/rename-noreplace.ts': 'the helper that renames without replacing',
  'runtimes/check/spawn-check.ts': 'the result check the person wrote',
  'runtimes/coding/agent-box/box-run.ts':
    'bwrap around a command of Claude Code, or the one command that has a pass',
  'runtimes/coding/agent-box/git-settings.ts': 'git, asked what a project’s settings lead to',
  'runtimes/coding/agent-box/keys-probe.ts': 'bwrap, to test that the keyring is shut in a box',
  'runtimes/coding/agent-box/packages-way.mjs':
    'inside the box: the command, beside the way to the registry',
  'runtimes/coding/cli.ts': 'the locator: version and help probes',
  'runtimes/coding/long-work/rules-try.ts': 'a folder’s own checks, asked about made-up commands',
  'runtimes/coding/memory/ticket.ts': 'mkfifo, for the pipe with the word for one launch’s notes',
  'runtimes/coding/pdeathsig-exec.py': 'ties a child to Score and execs the command it is given',
  'runtimes/coding/pdeathsig-exec.ts': 'finds python for the helper above',
  'runtimes/coding/pidfd-signal.ts': 'signals a process by pidfd',
  'runtimes/coding/process-spawn.ts': 'a coding turn, with the program the locator gave',
  'runtimes/coding/supervisor-run.mjs': 'a supervised turn, with the program in its launch spec',
  'runtimes/coding/supervisor-watchdog.mjs': 'systemctl, to watch and stop a unit',
  'runtimes/coding/unit-systemd-types.ts': 'systemctl and systemd-run',
  'runtimes/confine/probe.ts': 'bwrap, to test that the sandbox hides what it must',
  'tls-names.ts': 'asks for this computer’s network names',
  'workspace/git.ts': 'git in an agent’s workspace',
}

const STARTER =
  /(?:from\s+|import\(\s*|require\(\s*)['"](?:node:)?(?:child_process|cluster)['"]|['"]node-pty['"]\)|\bos\.(?:exec|spawn|posix_spawn|system|popen)\w*\(|^\s*(?:import|from)\s+subprocess\b/m

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return files(path)
    return /\.(?:[cm]?[jt]s|tsx|py)$/.test(entry.name) && !entry.name.endsWith('.d.mts')
      ? [path]
      : []
  })
}

const sources = files(SRC).map((path) => ({
  rel: relative(SRC, path).split(sep).join('/'),
  // Whole-line comments never trip the check.
  text: readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*|#)/.test(line))
    .join('\n'),
}))

test('every file that can start a process is listed with its reason', () => {
  const found = sources.filter((file) => STARTER.test(file.text)).map((file) => file.rel)
  expect(found.sort()).toEqual(Object.keys(STARTS).sort())
})

test('the pattern catches each way of starting a process', () => {
  for (const line of [
    "import { spawn } from 'node:child_process'",
    'import { execFile } from "child_process"',
    "await import('node:child_process')",
    "const pty = require('node-pty')",
    'os.execv(command[0], command)',
    'import subprocess',
  ])
    expect(STARTER.test(line), line).toBe(true)
})

// Every mention of an engine's program name, and every read of `.executable`, in all of the server, counted per file:
// one more anywhere (a new spawn in a file already listed, too) fails until it is added here with its reason. `codex` is
// also the runtime's id, which is why ordinary comparisons are listed.
const NAME = /['"`/](?:claude|codex)(?:\.exe)?['"`]/g
const NAMED = {
  'domain/orchestration/executor-preflight.ts': [1, 'the codex runtime id, in a type'],
  'domain/orchestration/executor-workflow-preflight.ts': [1, 'the codex runtime id, in a type'],
  'domain/orchestration/views.ts': [1, 'the codex runtime id, in types and a comparison'],
  'domain/orchestration/supported-agents.ts': [1, 'the codex runtime id: who may take steps'],
  'domain/workflows/views-summary.ts': [1, 'the codex runtime id, in types and a comparison'],
  'engines/coding-engine.ts': [1, 'the codex engine’s name'],
  'engines/engine-of.ts': [
    1,
    'the codex runtime id: whose tokens a web search through it counts as',
  ],
  'engines/price-names.ts': [1, 'the codex runtime id: whose price list its models are in'],
  'engines/registry.ts': [1, 'the codex engine’s name'],
  'runtimes/coding/claude-driver.ts': [1, 'the Claude Code driver declares its program'],
  'runtimes/coding/codex-driver.ts': [2, 'the Codex driver: its id and its program'],
  'runtimes/coding/native-exec.ts': [5, 'finds the native Codex binary behind its launcher'],
  'runtimes/coding/service-views.ts': [2, 'the codex runtime id'],
}
const EXECUTABLE = /\.executable\b/g
const EXECUTABLES = {
  'code/run-changes.ts': [1, 'Git’s “may be run” mode of a file'],
  'runtimes/coding/cli.ts': [4, 'the locator: the launch, and its “not installed” messages'],
  'runtimes/coding/pdeathsig-exec.py': [1, 'Python’s own sys.executable'],
  'start-server-code.ts': [1, 'the same file mode, handed to the undo'],
}

const counts = (pattern) =>
  Object.fromEntries(
    sources
      .map((file) => [file.rel, file.text.match(pattern)?.length ?? 0])
      .filter(([, count]) => count > 0),
  )
const listed = (allowed) =>
  Object.fromEntries(
    Object.entries(allowed)
      .map(([file, [count]]) => [file, count])
      .filter(([, count]) => count > 0),
  )

test('engine program names and `.executable` appear only where listed', () => {
  expect(counts(NAME)).toEqual(listed(NAMED))
  expect(counts(EXECUTABLE)).toEqual(listed(EXECUTABLES))
})

// What would start a CLI without the locator.
const BY_NAME =
  /\b(?:execFile|execFileSync|exec|execSync|spawn|spawnSync|fork)\(\s*['"`](?:[^'"`\s]*\/)?(?:claude|codex)(?=['"`\s])/

test('no file starts an engine by naming its program', () => {
  expect(sources.filter((file) => BY_NAME.test(file.text)).map((file) => file.rel)).toEqual([])
  for (const line of [
    "spawn('claude', args)",
    'execFile("/usr/bin/codex", [])',
    "exec('codex login')",
  ])
    expect(BY_NAME.test(line), line).toBe(true)
})

test('the live session asks the locator whether the engine is offered before it looks for the program', () => {
  const text = (rel) => sources.find((file) => file.rel === rel).text
  const views = text('runtimes/coding/service-views.ts')
  const gate = views.indexOf('!this.deps.locator.offers(driver)) return null')
  expect(gate).toBeGreaterThan(-1)
  expect(gate).toBeLessThan(views.indexOf('this.deps.locator.interactive(driver)'))
  // Only the locator looks on the PATH for it, and there the refusal is the first line (RT.CC-5).
  expect(views).not.toMatch(/resolveOnPath|driver\.executable/)
  expect(text('runtimes/coding/cli.ts')).toMatch(
    /\binteractive\(driver: CodingDriver\)[^{]*\{[^}]*\} \| null \{\s*if \(this\.options\.disabled \|\| !this\.offers\(driver\)\) return null/,
  )
})

const mentions = (pattern) => sources.filter((file) => pattern.test(file.text)).map((f) => f.rel)

// RT.CC-6: which programs this server starts is said by the contract's list alone.
test('no stored switch is read, and the running server makes its locator from its mode alone', () => {
  expect(mentions(/coding\.switch\b/)).toEqual([])
  expect(mentions(/\bnew CliLocator\(/)).toEqual(['runtimes/coding/cli.ts'])
  expect(mentions(/\blocatorForMode\(/).sort()).toEqual([
    'runtimes/coding/cli.ts',
    'start-server.ts',
  ])
  const start = sources.find((file) => file.rel === 'start-server.ts').text
  expect(start).toContain('locatorForMode(config.mode, process.env),')
})

test('an app that asks a model, and a request from outside, have no way to a coding program', () => {
  // The agents' table alone starts nothing: a removed agent loses its access.
  const reach = /runtimes\/coding\/(?!store\.ts)|engineFor\(|\.startRun\(/
  expect(mentions(reach).filter((file) => /^(?:apps|mcp)\//.test(file))).toEqual([])
})

test('Score has no words that sign a person in to Claude Code, or that hold its token', () => {
  // Hermes signs in its own providers, with its own program.
  const words = /['"`]setup-token['"`]|['"`]auth['"`],\s*['"`]log(?:in|out)['"`]/
  expect(mentions(words).filter((file) => !file.startsWith('hermes/'))).toEqual([])
  expect(mentions(/CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_AUTH_TOKEN/)).toEqual([])
})

// RT.CC-2: a coding program is a worker with its own tools, never the model behind something of Score's.
test('a turn of a coding program is started for a chat or a job’s step, and by nothing else', () => {
  expect(
    mentions(/engineFor\(|\.startRun\(/).filter((file) => !file.startsWith('hermes/')),
  ).toEqual(
    [
      'domain/orchestration/executor-dispatch.ts', // a step of a job
      'domain/orchestration/executor-preflight.ts', // asks whether the lead can lead; starts nothing
      'domain/routing-dispatch.ts', // a turn in a chat
      'engines/coding-engine.ts', // hands it to the coding runtime
      'engines/hermes-engine.ts', // hands it to Hermes
      'engines/registry.ts', // looks up the engine of an agent
    ].sort(),
  )
})

test('Score’s own runtime, its model providers, checks and knowledge know nothing of the coding programs', () => {
  const own =
    /^(?:runtimes\/(?:score|check|confine)|model-providers|knowledge|memory|apps|mcp|code|boards)\//
  const reach = /from ['"][^'"]*runtimes\/coding\/(?!store\.ts)|['"`]claude-code['"`]/
  expect(mentions(reach).filter((file) => own.test(file))).toEqual([])
  // The pattern sees what it is for.
  expect(mentions(reach)).toContain('engines/coding-engine.ts')
  for (const folder of [
    'runtimes/score/',
    'runtimes/check/',
    'knowledge/',
    'apps/',
    'mcp/',
    'code/',
  ])
    expect(
      sources.some(({ rel }) => rel.startsWith(folder)),
      folder,
    ).toBe(true)
})
