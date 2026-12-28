import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { migrate } from '../../src/db/index.ts'
import { outputOf } from '../../src/runtimes/coding/long-work/output-file.ts'
import { WorkState } from '../../src/runtimes/coding/long-work/work-state.ts'
import { readOutput, WorkKeeper } from '../../src/runtimes/coding/long-work/work-store.ts'
import { migrationDir, open } from '../db-helpers.ts'
import { FIXTURES } from './coding-fixtures.ts'

// What a person sees of a command or an own agent: its name and the end of what it wrote. Decision 246.

const SECRET = `sk-ant-api03-${'a1B2'.repeat(20)}`
const AT = '2026-01-01T00:00:00.000Z'
let dir: string
let tasks: string
beforeEach(() => {
  // Not below TMPDIR: when that lies in the program's own folder, nothing here would be elsewhere.
  dir = mkdtempSync('/tmp/score-out-')
  vi.stubEnv('TMPDIR', dir)
  tasks = join(dir, `claude-${process.getuid!()}`, 'project', 'session', 'tasks')
  mkdirSync(tasks, { recursive: true })
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})
const wrote = (text: string, id = 'task-1') => {
  writeFileSync(join(tasks, `${id}.output`), text)
  return outputOf(join(tasks, `${id}.output`), id)
}

test('the end of what a command wrote: short, and without keys', () => {
  expect(outputOf(join(tasks, 'task-1.output'), 'task-1')).toBeNull()
  expect(wrote('line\n')).toEqual({ text: 'line\n', cut: false })
  const long = wrote(`${'x\n'.repeat(60_000)}API_KEY=${SECRET}\nlast\n`)!
  expect(long.cut).toBe(true)
  expect(Buffer.byteLength(long.text)).toBeLessThanOrEqual(8 * 1024)
  expect(long.text).toMatch(/last\n$/)
  expect(long.text).not.toContain('a1B2')
})

test('a progress bar shows how it stands, and one long line its end', () => {
  const bar = Array.from({ length: 9_000 }, (_, n) => `\rprogress ${n}`).join('')
  expect(wrote(bar)).toEqual({ text: 'progress 8999', cut: true })
  expect(wrote(`${bar}\r\nall done\r\n`)).toEqual({ text: 'progress 8999\nall done\n', cut: true })
  expect(wrote('5 %\r10 %\r')).toEqual({ text: '10 %', cut: false })
  for (const end of ['', '\n', '\r\n']) {
    const { text, cut } = wrote(`${'x'.repeat(70_000)} THE END${end}`)!
    expect(cut).toBe(true)
    expect(text.trimEnd()).toMatch(/^x+ THE END$/)
  }
})

test('whatever ends its lines have, the end of an output is shown, and never a key', () => {
  const word = fc.constantFrom('ok ', 'x'.repeat(9_000), `API_KEY=${SECRET} `, 'done ')
  const piece = fc.tuple(word, fc.constantFrom('\n', '\r', '\r\n', ''))
  fc.assert(
    fc.property(fc.array(piece, { minLength: 1, maxLength: 40 }), (pieces) => {
      const said = wrote(`${pieces.flat().join('')} end`)!
      expect(said.text).toMatch(/end$/)
      expect(said.text).not.toContain('a1B2')
    }),
    { numRuns: 60 },
  )
})

test('only its own ordinary file, really in the program’s own folder', () => {
  const file = join(tasks, 'task-1.output')
  writeFileSync(file, 'line\n')
  expect(outputOf(file, 'task-2')).toBeNull()
  symlinkSync(file, join(tasks, 'task-3.output'))
  expect(outputOf(join(tasks, 'task-3.output'), 'task-3')).toBeNull()
  mkdirSync(join(tasks, 'task-4.output'))
  expect(outputOf(join(tasks, 'task-4.output'), 'task-4')).toBeNull()
  // Another file under a second name.
  const other = join(dir, 'other')
  writeFileSync(other, 'not for you')
  linkSync(other, join(tasks, 'task-5.output'))
  expect(outputOf(join(tasks, 'task-5.output'), 'task-5')).toBeNull()
  // Elsewhere, and elsewhere by a link in the middle of the way.
  const away = join(dir, 'away', 'tasks')
  mkdirSync(away, { recursive: true })
  writeFileSync(join(away, 'task-6.output'), 'not for you')
  expect(outputOf(join(away, 'task-6.output'), 'task-6')).toBeNull()
  const way = join(tasks, '..', '..', 'linked')
  symlinkSync(join(dir, 'away'), way)
  expect(outputOf(join(way, 'tasks', 'task-6.output'), 'task-6')).toBeNull()
})

const started = (id: string, description: string, agent = false) => ({
  ...{ type: 'system', subtype: 'task_started', task_id: id, description },
  ...(agent ? { task_type: 'local_agent' } : { task_type: 'local_bash', is_backgrounded: true }),
})

test('names are cleaned like output, and before they are cut', () => {
  const hidden = `${SECRET.slice(0, 20)}\x1b[31m${SECRET.slice(20)}`
  const work = new WorkState('run')
  work.record(started('a', `run ${hidden}`), AT)
  work.record(started('b', 'rm \u{202e}txt.exe\u{2069} \x07\x1b[2Jend'), AT)
  work.record(started('c', `${'\x1b[31m'.repeat(200)}${'w '.repeat(200)}${hidden}`), AT)
  work.record(started('d', `look at ${hidden}`, true), AT)
  const doing = (name: string, input: object) => {
    const content = [{ type: 'tool_use', id: 'u', name, input }]
    work.record({ type: 'assistant', parent_tool_use_id: null, message: { content } }, AT)
    return work.value(AT).now
  }
  const now = [doing('Bash', { command: `echo ${hidden}` }), doing('Odd', { words: hidden })]
  const { commands, agents } = work.value(AT)
  const said = [...now, ...commands.map((one) => one.text), ...agents.map((one) => one.name)]
  expect(said).toHaveLength(6)
  for (const sign of ['a1B2', '\x1b', '\x07', '[31m', '\u{202e}', '\u{2069}'])
    expect(said.join('\n')).not.toContain(sign)
  expect(said.slice(2, 4)).toEqual(['run [redacted]', 'rm txt.exe end'])
  expect(said[4]).toMatch(/^(?:w ){200}/)
})

test('what an own agent did is kept when it ends, and is there after a restart', async () => {
  const db = open()
  migrate(db, migrationDir)
  const sqlite: DatabaseSync = db.sqlite
  sqlite.exec('PRAGMA foreign_keys = OFF')
  const keeper = new WorkKeeper('run', {
    submit: (apply) => Promise.resolve(apply(sqlite, '2026-01-01T00:00:00.000Z')),
  })
  keeper.record(started('a', 'Read the docs', true))
  keeper.record({
    ...{ type: 'system', subtype: 'task_progress', task_id: 'a', description: 'Reading one.md' },
    usage: { total_tokens: 1, tool_uses: 1 },
  })
  expect(readOutput(sqlite, 'run', 'a')).toBeNull()
  keeper.record({
    ...{ type: 'system', subtype: 'task_notification', task_id: 'a', status: 'completed' },
    summary: 'It says hello.',
  })
  await vi.waitFor(() =>
    expect(readOutput(sqlite, 'run', 'a')?.text).toBe('Reading one.md\nIt says hello.'),
  )
  keeper.end()
})

test('in the recordings of the real program the list has the model’s words, and Score the command', () => {
  let differ = 0
  for (const name of readdirSync(`${FIXTURES}long-work/`)) {
    const work = new WorkState('run')
    const commands = new Map<string, string>()
    const wanted = new Map<string, string>()
    for (const text of readFileSync(`${FIXTURES}long-work/${name}`, 'utf8').trim().split('\n')) {
      const record = JSON.parse(text) as Record<string, unknown>
      work.record(record, AT)
      const content = (record['message'] as { content?: unknown } | undefined)?.content
      if (Array.isArray(content))
        for (const block of content as { id?: string; input?: { command?: string } }[])
          if (block.id && block.input?.command) commands.set(block.id, block.input.command)
      if (record['subtype'] !== 'task_started' || record['task_type'] !== 'local_bash') continue
      const command = commands.get(String(record['tool_use_id']))
      if (record['is_backgrounded'] !== true || command === undefined) continue
      wanted.set(String(record['task_id']), command)
      if (command !== record['description']) differ += 1
    }
    const shown = new Map(work.value(AT).commands.map(({ id, text }) => [id, text]))
    for (const [id, command] of wanted) expect(shown.get(id), name).toBe(command)
  }
  expect(differ).toBeGreaterThan(0)
})
