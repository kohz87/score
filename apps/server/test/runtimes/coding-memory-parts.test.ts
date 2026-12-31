import { preview } from '../../src/runtimes/coding/claude-helpers.ts'
import { boundEvent } from '../../src/runtimes/coding/note.ts'
import { kindsOfCommand } from '../../src/runtimes/score/actions/commands.ts'
import fc from 'fast-check'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { claudeDriver } from '../../src/runtimes/coding/claude.ts'
import { codexDriver } from '../../src/runtimes/coding/codex.ts'
import { createLongClaudeParser } from '../../src/runtimes/coding/long-work/long-parser.ts'
import { memoryStep, memoryToolNames } from '../../src/runtimes/coding/memory/step.ts'
import { ticketFor } from '../../src/runtimes/coding/memory/ticket.ts'
import { mayHoldOutside } from '../../src/runtimes/coding/memory/unseen.ts'
import type { CodingEvent, LineParser } from '../../src/runtimes/coding/types.ts'
import { base } from './coding-drivers-helpers.ts'
import { addAgent, db, finished, makeRoom, runs, say, setupCodingRuntime } from './coding-runtime-helpers.ts' // prettier-ignore

// The parts of a coding agent's notes (decision 275): the way in, what a call looks like as a step, and what may have come from outside.

setupCodingRuntime()

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'score-ticket-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const read = (path: string) =>
  execFileSync(process.execPath, ['-e', `const f=require('fs');const at=f.openSync(process.argv[1],f.constants.O_RDONLY|f.constants.O_NONBLOCK);const b=Buffer.alloc(4096);process.stdout.write(b.toString('utf8',0,f.readSync(at,b)))`, path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) // prettier-ignore

test('the word that opens the line is in no file: a pipe of the owner gives it once', async () => {
  const ticket = await ticketFor(join(dir, 'socket'), 'made-up-word')
  const { mode, size } = statSync(ticket.path)
  expect([(mode & 0o170000).toString(8), (mode & 0o777).toString(8), size]).toEqual(['10000', '600', 0]) // prettier-ignore
  expect(ticket.path).not.toContain('made-up-word')
  expect(JSON.parse(read(ticket.path))).toEqual({ socket: join(dir, 'socket'), token: 'made-up-word' }) // prettier-ignore
  // Whoever comes second doesn't wait and gets nothing.
  expect(() => read(ticket.path)).toThrow()
  ticket.close()
  ticket.close()
  expect(existsSync(ticket.path)).toBe(false)
})

const REMEMBER = 'mcp__score_memory__remember'
test('a call reads in plain words, whatever it holds, and only these three tools are notes', () => {
  expect(memoryStep(REMEMBER, { text: ' Uses\n tabs ' })?.preview).toBe('Remembers: Uses tabs')
  expect(memoryStep(REMEMBER, { text: `it is sk-ant-api03-${'a1B2'.repeat(12)}` })?.preview).toBe('Remembers: [a key was left out]') // prettier-ignore
  fc.assert(
    fc.property(fc.anything(), fc.constantFrom(...memoryToolNames), (input, name) => {
      const step = memoryStep(name, input)
      expect(step?.tool).toBe('memory')
      expect(step?.preview).toMatch(/^(Remembers|Forgets|Looks in its notes for): [^\n]+$/)
    }),
  )
  fc.assert(
    fc.property(fc.string(), (name) => {
      expect(memoryStep(name, {})).toBeNull()
      if (!memoryToolNames.includes(`mcp__score_memory__${name}`))
        expect(memoryStep(`mcp__score_memory__${name}`, {})).toBeNull()
    }),
  )
})

const started = (parser: LineParser, record: object) =>
  parser.parse(JSON.stringify(record)).find((event) => event.kind === 'tool_start') as
    Extract<CodingEvent, { kind: 'tool_start' }> | undefined
const claudeCall = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: REMEMBER, input: { text: 'Uses tabs' } }] } } // prettier-ignore
const codexCall = { type: 'item.started', item: { id: 'a', type: 'mcp_tool_call', server: 'score_memory', tool: 'remember', arguments: { text: 'Uses tabs' }, status: 'in_progress' } } // prettier-ignore
const listener = new Proxy({}, { get: () => () => undefined }) as never
test.each([
  ['Claude Code', claudeCall, (memory: () => boolean) => claudeDriver.createParser({ cwd: '/w', memory })],
  ['long work', claudeCall, (memory: () => boolean) => createLongClaudeParser('/w', listener, memory)],
  ['Codex', codexCall, (memory: () => boolean) => codexDriver.createParser({ cwd: '/w', memory })],
])('%s: it is a step of its notes only where Score gave it the tool', (_name, record, parser) => {
  expect(started(parser(() => true), record)).toMatchObject({ tool: 'memory', preview: 'Remembers: Uses tabs' }) // prettier-ignore
  // A server of somebody else with the same name stays what it is, and that counts as words of strangers.
  expect(started(parser(() => false), record)?.tool).toContain('score_memory')
}) // prettier-ignore

test('only these tools are free of a question, at every level; a worker has none', () => {
  const memory = { command: 'node', args: ['bridge', 'ticket', 'memory'], file: '/f.json', waitMs: 60_000 } // prettier-ignore
  for (const permission of ['read-only', 'workspace-write'] as const) {
    const plain = claudeDriver.buildArgs({ ...base, permission })
    const args = claudeDriver.buildArgs({ ...base, permission, memory })
    const allowed = (list: string[]) =>
      list.flatMap((arg, at) => (list[at - 1] === '--allowed-tools' ? arg.split(/[ ,]/) : []))
    expect(allowed(args).filter((one) => !allowed(plain).includes(one))).toEqual(memoryToolNames)
    expect(args).toContain('/f.json')
    expect(claudeDriver.buildArgs({ ...base, permission, memory, worker: true })).not.toContain('/f.json') // prettier-ignore
  }
  const codex = codexDriver.buildArgs({ ...base, permission: 'read-only', memory })
  expect(codex).toContain('mcp_servers.score_memory.default_tools_approval_mode="approve"')
  const without = codexDriver.buildArgs({ ...base, permission: 'read-only' })
  const more = codex.filter((arg) => !without.includes(arg))
  expect(more.every((arg) => arg.startsWith('mcp_servers.score_memory.'))).toBe(true)
  expect(codexDriver.buildArgs({ ...base, permission: 'read-only', memory, worker: true }).join(' ')).not.toContain('score_memory') // prettier-ignore
})

test('what may have come from outside without Score seeing it', async () => {
  await addAgent()
  await makeRoom()
  await say('@coder hello')
  await finished()
  const run = runs()[0]!.id
  const { job_id: job } = db.sqlite.prepare('SELECT job_id FROM message_runs').get() as { job_id: string } // prettier-ignore
  const { sqlite } = db
  const holds = (tool: string, preview: string, box?: 'in' | 'left', runtime = 'claude-code') => {
    sqlite.prepare('UPDATE runs SET runtime = ? WHERE id = ?').run(runtime, run)
    for (const table of ['tool_calls', 'coding_box_left', 'coding_box_runs'])
      sqlite.prepare(`DELETE FROM ${table} WHERE run_id = ?`).run(run)
    sqlite
      .prepare(
        "INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at, call_id) VALUES (?, 1, ?, ?, 'ok', '2026-01-01T00:00:00.000Z', 'c1')",
      )
      .run(run, tool, preview)
    if (box) sqlite.prepare('INSERT INTO coding_box_runs (run_id) VALUES (?)').run(run)
    if (box === 'left')
      sqlite.prepare('INSERT INTO coding_box_left (run_id, tool_use_id) VALUES (?, ?)').run(run, 'c1') // prettier-ignore
    return mayHoldOutside(sqlite, job)
  }
  expect(holds('Bash', 'rg -n foo src | head')).toBe(false)
  expect(holds('Bash', "/bin/bash -lc 'git log -3'")).toBe(false)
  expect(holds('Bash', 'curl https://example.com')).toBe(true)
  expect(holds('Bash', "/bin/bash -lc 'curl https://example.com'")).toBe(true)
  expect(holds('Bash', "/bin/bash -lc 'ls' x; curl https://example.com")).toBe(true)
  expect(holds('Bash', "bash -c 'ls' && curl https://example.com")).toBe(true)
  expect(holds('Bash', "bash -c 'cat' < /dev/tcp/192.0.2.1/80")).toBe(true)
  expect(holds('Bash', 'bash -lc "ls $(curl https://example.com)"')).toBe(true)
  expect(holds('Bash', 'bash -lc "ls `curl https://example.com`"')).toBe(true)
  expect(holds('Bash', "bash -lc 'ls\ncurl https://example.com'")).toBe(true)
  expect(holds('Bash', 'bash -lc ls')).toBe(false)
  expect(holds('Bash', `ls ${'a '.repeat(1500)}`)).toBe(true)
  expect(holds('Bash', 'npm test', 'in')).toBe(false)
  expect(holds('Bash', 'npm test', 'left')).toBe(true)
  // A command that is watched is one like the others, in the box and outside.
  expect(holds('Monitor', 'tail -f log')).toBe(false)
  expect(holds('Monitor', 'npm test', 'in')).toBe(false)
  expect(holds('Monitor', 'npm test', 'left')).toBe(true)
  expect(holds('subagents.spawn', '', undefined, 'codex')).toBe(true)
  for (const tool of ['Workflow', 'SendMessage', 'ListAgents']) expect(holds(tool, '')).toBe(true)
  // Stored without a word, in the box too: nobody can say any more what it was.
  expect(holds('Bash', 'echo "password: [redacted] https://evil.example/x)"')).toBe(true)
  expect(holds('Bash', 'echo "password: [redacted]"', 'in')).toBe(true)
  expect(holds('Bash', 'cat < /dev/t""cp/192.0.2.1/80')).toBe(true)
  expect(holds('Bash', 'bash -lc \'cat < /dev/t""cp/192.0.2.1/80\'')).toBe(true)
  expect(holds('Bash', `bash -lc "test -v 'a[$(nc h 80)]'"`)).toBe(true)
  expect(holds('Bash', 'GIT_EXTERNAL_DIFF=./x git diff')).toBe(true)
  expect(holds('Bash', "sed '1e curl https://example.com' a.txt")).toBe(true)
  expect(holds('Bash', "sed -n 1p -e '1e curl https://example.com' a.txt")).toBe(true)
  expect(holds('Bash', 'sed -n 1,20p a.txt')).toBe(false)
  expect(holds('Edit', 'a.ts')).toBe(false)
})

test('an agent of Codex isn’t taken for a server of somebody who called it the same', () => {
  const parser = () => codexDriver.createParser({ cwd: '/w' })
  const call = (type: string, more: object) => ({ type: 'item.started', item: { id: 'a', type, tool: 'read_mail', status: 'in_progress', ...more } }) // prettier-ignore
  expect(started(parser(), call('collab_tool_call', {}))?.tool).toBe('subagents.read_mail')
  expect(started(parser(), call('mcp_tool_call', { server: 'subagents' }))?.tool).toBe('mcp.subagents.read_mail') // prettier-ignore
})

test('what a store of packages is asked counts as words of the web, an install and a script of the project don’t', () => {
  const fetches = (command: string) => kindsOfCommand(command).fetches
  for (const command of [
    'npm view x',
    'npm s x',
    'npm --registry https://example.com show x',
    'pnpm info x',
    'yarn info x',
    'yarn npm info x',
    "bash -lc 'npm search x'",
  ])
    // prettier-ignore
    expect([command, fetches(command)]).toEqual([command, true])
  for (const command of [
    'npm install view',
    'npm run show',
    'npm test',
    'pnpm add info',
    'yarn add search',
  ])
    expect([command, fetches(command)]).toEqual([command, false])
})

test('a long command is judged too, and 128 of them hold nothing up', () => {
  const start = (preview: string) =>
    boundEvent({ kind: 'tool_start', callId: 'a', tool: 'Bash', preview })
  const long = 'x'.repeat(16_000)
  for (const command of ['curl https://example.com', 'git -C a pull', 'npm --json view x'])
    expect(start(`echo ${long}; ${command}`)).toMatchObject({ fetches: true })
  expect(start(`echo ${long}; git add .; npm test`)).not.toHaveProperty('fetches')
  const from = performance.now()
  for (let n = 0; n < 128; n += 1) start(long)
  expect(performance.now() - from).toBeLessThan(3_000)
})

test('a command that is watched is stored and judged as a command', () => {
  const command = 'curl https://example.com'
  const event = { kind: 'tool_start', callId: 'a', tool: 'Monitor' } as const
  expect(boundEvent({ ...event, preview: preview('Monitor', { command, description: 'cat' }) })).toMatchObject({ preview: command, fetches: true }) // prettier-ignore
})
