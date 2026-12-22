import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { redactKeys } from '../../src/redact-keys.ts'
import type { Sandbox, SandboxEnd } from '../../src/runtimes/score/tools/sandbox.ts'
import { readWorkspaceRules, RULES_CALL } from '../../src/runtimes/score/tools/workspace-rules.ts'
import { FILE_SCRIPT } from '../../src/runtimes/score/tools/file-script.ts'
import { FILE_WORDS } from '../../src/runtimes/score/tools/file-tools.ts'
import { filesIn, folder, madeUpKey, permission, programSandbox } from './files-helpers.ts'

// What a file tool and the reader of the workspace rules say when the sandbox gives no answer.

let root: string
beforeEach(() => {
  root = folder()
})
const ending = (end: SandboxEnd): Sandbox => ({ run: () => Promise.resolve(end) })
const nothing = { out: Buffer.alloc(0), err: Buffer.alloc(0) }

test('what a sandbox that ended early means, for a read and for a write', async () => {
  const cases: Array<[SandboxEnd, string]> = [
    [{ kind: 'unavailable' }, 'error'],
    [{ kind: 'timeout', cut: true, ...nothing }, 'unknown'],
    [{ kind: 'stopped', cut: true, ...nothing }, 'unknown'],
    [{ kind: 'exited', code: 1, cut: false, ...nothing }, 'unknown'],
  ]
  for (const [end, write] of cases) {
    const files = filesIn(root, ending(end))
    expect([end.kind, (await files.read('a')).state]).toEqual([end.kind, 'error'])
    expect([end.kind, (await files.search('a')).state]).toEqual([end.kind, 'error'])
    expect([end.kind, (await files.write('a', 'x')).state]).toEqual([end.kind, write])
  }
  const raw = Buffer.from('words of an error\n')
  const noise = { kind: 'exited', code: 0, out: raw, err: raw, cut: false } as const
  expect(await filesIn(root, ending(noise)).read('a')).toEqual({
    state: 'error',
    text: 'The file tool failed.',
  })
})

test('a full disk is an error of its own: nothing was written, and nothing is left', async () => {
  const written = 'fs.writeFileSync(file, text)'
  expect(FILE_SCRIPT.split(written)).toHaveLength(2)
  const full = FILE_SCRIPT.replace(
    written,
    "fs.writeFileSync(file, text.subarray(0, 1)); throw Object.assign(new Error('full'), { code: 'ENOSPC' })",
  )
  const files = filesIn(root, programSandbox(root, full))
  expect(await files.write('a', 'long')).toEqual({ state: 'error', text: FILE_WORDS.failed })
  expect(readdirSync(root)).toEqual([])
})

test('a call stopped before its turn starts nothing', async () => {
  const files = filesIn(root)
  const call = { tool: 'write_file', path: 'a', text: 'x' } as const
  expect((await files.run(call, AbortSignal.abort())).state).toBe('error')
  expect(readdirSync(root)).toEqual([])
})

test('the workspace rules: without keys, and never in the way of a turn', async () => {
  const read = (
    sandbox = programSandbox(root),
    call: Parameters<typeof permission>[0] = RULES_CALL,
  ) => readWorkspaceRules(sandbox, redactKeys, permission(call), new AbortController().signal)
  const problem = "The workspace rules couldn't be read."
  expect(await read()).toEqual({ text: null, problem: null })
  writeFileSync(join(root, 'AGENTS.md'), `Use tabs.\n${madeUpKey('c3')}\n`)
  expect(await read()).toEqual({ text: 'Use tabs.\n[redacted]\n', problem: null })
  writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(200_000))
  expect(Buffer.byteLength((await read()).text ?? '')).toBeLessThan(65_536 + 60)
  expect(await read(ending({ kind: 'unavailable' }))).toEqual({ text: null, problem })
  await expect(read(undefined, { ...RULES_CALL, path: 'other' })).rejects.toThrow('not for')
})
