import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { redactKeys } from '../../src/redact-keys.ts'
import { allow } from '../../src/runtimes/score/tools/allowed.ts'
import type { BeforeWrites } from '../../src/runtimes/score/tools/before-write.ts'
import { answerWord, encodeRequest } from '../../src/runtimes/score/tools/file-request.ts'
import { FILE_PROGRAM_ARGS, FILE_SCRIPT } from '../../src/runtimes/score/tools/file-script.ts'
import { createFileTools } from '../../src/runtimes/score/tools/file-tools.ts'
import type { Sandbox, SandboxEnd } from '../../src/runtimes/score/tools/sandbox.ts'
import { createSeenFiles } from '../../src/runtimes/score/tools/seen-files.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'

export const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
export const folder = (name = 'files-') => realpathSync(mkdtempSync(join(tmpdir(), name)))
/** Shaped like a key and made up: no provider ever gave it out. */
export const madeUpKey = (body: string) => `ghp_${body.padEnd(36, 'x7Q')}`.slice(0, 40)

export function runProgram(
  stdin: Buffer,
  script = FILE_SCRIPT,
): Promise<{ code: number; out: Buffer; err: Buffer }> {
  return new Promise((resolve, reject) => {
    const args = FILE_PROGRAM_ARGS.map((arg) => (arg === FILE_SCRIPT ? script : arg))
    const child = spawn(process.execPath, args, { env: {}, stdio: 'pipe' })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (part: Buffer) => out.push(part))
    child.stderr.on('data', (part: Buffer) => err.push(part))
    child.on('error', reject)
    child.on('close', (code) =>
      resolve({ code: code ?? -1, out: Buffer.concat(out), err: Buffer.concat(err) }),
    )
    child.stdin.on('error', () => undefined)
    child.stdin.end(stdin)
  })
}

/** A sandbox without walls: the real program, with a temporary folder in the place of `/workspace`. */
export function programSandbox(root: string, script = FILE_SCRIPT): Sandbox {
  return {
    async run({ program, requestId }): Promise<SandboxEnd> {
      if (program.kind !== 'files') throw new Error('Not a file request')
      const stdin = encodeRequest(program.request, answerWord(requestId), root)
      return { kind: 'exited', cut: false, ...(await runProgram(stdin, script)) }
    },
  }
}

let calls = 0
export const permission = (
  call: CheckedCall,
  runId = 'run-1',
  place = '/work/example',
  helperId?: string,
) =>
  allow({
    call,
    place: { sandbox: 'docker', network: false, folder: place },
    digest: 'a'.repeat(64),
    requestId: `${runId}:1:${(calls += 1)}`,
    runId,
    agentId: 'builder',
    helperId,
  })

/** Nobody keeps what was there before. */
export const NO_NOTES: BeforeWrites = {
  needsText: () => false,
  note: () => Promise.resolve({ done: () => Promise.resolve(), nothing: () => Promise.resolve() }),
}

export function filesIn(
  root: string,
  sandbox = programSandbox(root),
  runId = 'run-1',
  notes = NO_NOTES,
) {
  const tools = createFileTools({ sandbox, redactKeys, seen: createSeenFiles(), notes })
  const run = (call: CheckedCall, signal = new AbortController().signal) =>
    tools.run(permission(call, runId, root), signal)
  return {
    run,
    read: (path: string, offset = 1, limit = 2000) =>
      run({ tool: 'read_file', path, offset, limit }),
    search: (pattern: string, path = '') => run({ tool: 'search_files', pattern, path }),
    write: (path: string, text: string) => run({ tool: 'write_file', path, text }),
    edit: (path: string, old: string, text: string) =>
      run({ tool: 'edit_file', path, old, new: text }),
  }
}

/** What the model saw of a file: the answer without its first line. */
export const body = (text: string) => text.slice(text.indexOf('\n') + 1)
