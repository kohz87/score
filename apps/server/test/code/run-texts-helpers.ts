import fs from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import type { ScoreDb } from '../../src/db/index.ts'
import { createRunTexts } from '../../src/code/run-texts.ts'
import type { FileAnswer } from '../../src/runtimes/score/tools/file-request-types.ts'
import { answerWord } from '../../src/runtimes/score/tools/file-request.ts'
import type { Sandbox, SandboxEnd } from '../../src/runtimes/score/tools/sandbox.ts'
import { filesIn, sha } from '../score/files-helpers.ts'
import type { changesPlace } from './changes-helpers.ts'

// An agent's file tools over a real folder, and a Score that can be killed before or after anything it does.

export type Bytes = Buffer | null
export const bytesOf = (file: string): Bytes => (fs.existsSync(file) ? fs.readFileSync(file) : null)

/** Of a write request, what the program does and says: `lost` says nothing, whether it was done or not. */
export type Way = 'told' | 'lost-done' | 'lost-not'

/** As the program of `file-script.ts`, without starting one: thousands of them would take minutes. */
export function quickSandbox(root: string, way: () => Way): Sandbox {
  return {
    run({ program, requestId }): Promise<SandboxEnd> {
      if (program.kind !== 'files' || program.request.op === 'search') throw new Error('Not here')
      const { request } = program
      const file = path.join(root, request.path)
      const now = bytesOf(file)
      const hash = now && sha(now)
      let content: Buffer = Buffer.alloc(0)
      let answer: Record<string, unknown> | FileAnswer
      if (request.op !== 'write') {
        if (now === null) answer = { ok: false, code: 'not_found' }
        else {
          content = now
          const mode = fs.statSync(file).mode & 0o777
          const lines = { firstLine: 1, lastLine: 1, bytes: now.length, length: now.length }
          answer = { ok: true, op: 'read', ...lines, hash, mode }
        }
      } else if (hash !== request.expect) answer = { ok: false, code: 'changed' }
      else {
        const how = way()
        if (how !== 'lost-not') fs.writeFileSync(file, request.text)
        const none = { out: Buffer.alloc(0), err: Buffer.alloc(0), cut: true } as const
        if (how !== 'told') return Promise.resolve({ kind: 'timeout', ...none })
        const bytes = Buffer.byteLength(request.text)
        answer = { ok: true, op: 'write', bytes, hash: sha(request.text) }
      }
      const head = Buffer.from(`${answerWord(requestId)} ${JSON.stringify(answer)}\n`)
      const out = Buffer.concat([head, content])
      return Promise.resolve({ kind: 'exited', code: 0, cut: false, err: Buffer.alloc(0), out })
    },
  }
}

export class Killed extends Error {}
/** Dies at the `at`th thing it does to the disk, before or after it. From then on it does nothing any more. */
export function mortal(at: number, after: boolean) {
  let n = 0
  const life = { over: false }
  const step = <T>(work: () => T): T => {
    if (life.over) throw new Killed()
    n += 1
    if (n !== at) return work()
    life.over = true
    if (after) work()
    throw new Killed()
  }
  return { life, step }
}

/** The tools of a run of `builder`, in a Score that dies as `step` says. */
export function toolsOf(
  p: ReturnType<typeof changesPlace>,
  runId: string,
  way: () => Way = () => 'told',
  step: <T>(work: () => T) => T = (work) => work(),
) {
  const { db, own, home, clock, errors } = p.at
  const dying = new Proxy(db, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name)
      if (typeof value !== 'function') return value
      const call = (...args: unknown[]) => Reflect.apply(value, target, args) as unknown
      return name === 'tx' || name === 'durableTx'
        ? (...args: unknown[]) => step(() => call(...args))
        : call
    },
  }) as ScoreDb
  const notes = createRunTexts({
    ...{ db: dying, home: path.join(home, '.score'), clock: () => clock.now },
    onError: (error) => void (error instanceof Killed || errors.push(error)),
  })
  const real = quickSandbox(own, way)
  const sandbox: Sandbox = { run: async (request) => step(() => real.run(request)) }
  return filesIn(own, sandbox, runId, notes)
}

/** Every copy that lies on the disk, unpacked. */
export function copiesIn(home: string): Buffer[] {
  const base = path.join(home, '.score/code/before')
  if (!fs.existsSync(base)) return []
  return fs
    .readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => inflateRawSync(fs.readFileSync(path.join(entry.parentPath, entry.name))))
}
