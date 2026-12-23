import type { SandboxEnd, SandboxRequest } from '../../../../runtimes/score/tools/sandbox.ts'
import type { Clock } from '../../../../runtimes/score/types.ts'
import type { PersonBox } from '../../../../start-server-score-tools.ts'
import { historyOf, readTree, type MadeRepo } from './repo.ts'

// The terminal of fake mode: answers for a few lines, from the files of the made-up folder. No process, no Docker.

const NOTHING = Buffer.alloc(0)
const PAUSE_MS = 400
interface Said {
  code: number
  /** Printed one after another, with a pause between. */
  parts: string[]
}
const said = (text: string, code = 0): Said => ({ code, parts: text === '' ? [] : [text] })
const HELP =
  'This sample knows: ls, cat, git status, git log, git branch, pnpm test, echo, sleep.\n'

function gitLine(repo: MadeRepo, what: string): Said {
  if (what === 'log')
    return said(historyOf(repo.head).map(({ id, message }) => `${id.slice(0, 7)} ${message.split('\n')[0]!}\n`).join('')) // prettier-ignore
  if (what === 'branch')
    return said([...repo.branches.keys()].sort().map((name) => `${name === repo.branch ? '*' : ' '} ${name}\n`).join('')) // prettier-ignore
  if (what !== 'status')
    return said('The sample has no Git of its own here. Use the Git panel.\n', 1)
  const changes = repo.changes()
  const listed = (title: string, some: typeof changes) =>
    some.length === 0
      ? ''
      : `\n${title}:\n${some.map(({ kind, path }) => `  ${kind}: ${path}\n`).join('')}`
  const staged = listed(
    'Changes to be committed',
    changes.filter((one) => one.staged),
  )
  const rest = listed(
    'Changes not staged for commit',
    changes.filter((one) => one.unstaged),
  )
  return said(
    `On branch ${repo.branch}\n${staged + rest || 'nothing to commit, working tree clean\n'}`,
  )
}

function answer(repo: MadeRepo | null, line: string): Said {
  const [name = '', ...words] = line.trim().split(/\s+/)
  if (name === 'echo') return said(`${words.join(' ')}\n`)
  if (name === 'help') return said(HELP)
  if (name === 'git' && repo) return gitLine(repo, words[0] ?? '')
  if (name === 'pnpm' && words[0] === 'test')
    return { code: 0, parts: ['> score@2.4.0 test\n', ' ✓ apps/server/src/rooms/feed.test.ts (1 test) 12ms\n', ' ✓ 412 tests passed (6.2s)\n'] } // prettier-ignore
  const files = repo && readTree(repo.root)
  if (name === 'ls' && files) {
    const inside = words[0]?.replace(/^\.?\/?|\/$/g, '') ?? ''
    const start = inside === '' ? '' : `${inside}/`
    const names = [...files.keys()].flatMap((file) =>
      file.startsWith(start) ? [file.slice(start.length).split('/')[0]!] : [],
    )
    if (names.length === 0) return said(`ls: ${inside}: No such file or directory\n`, 2)
    return said(`${[...new Set(names)].sort().join('\n')}\n`)
  }
  if (name === 'cat' && files) {
    const text = files.get(words[0] ?? '')
    return text === undefined
      ? said(`cat: ${words[0] ?? ''}: No such file or directory\n`, 1)
      : said(text)
  }
  return said(`sh: 1: ${name}: not found (this sandbox is made up)\n${HELP}`, 127)
}

export function createMadeBox(clock: Clock, repoAt: (root: string) => MadeRepo | null): PersonBox {
  const live = new Map<string, { stop: AbortController; over: Promise<unknown> }>()

  async function work(request: SandboxRequest, signal: AbortSignal): Promise<SandboxEnd> {
    const { program, place, timeoutMs, onPiece } = request
    const cut = { out: NOTHING, err: NOTHING, cut: true } as const
    if (program.kind !== 'shell') return { kind: 'unavailable' }
    try {
      const sleep = /^sleep (\d{1,6})$/.exec(program.command.trim())
      const ms = Number(sleep?.[1] ?? 0) * 1000
      if (sleep) await clock.sleep(Math.min(ms, timeoutMs), signal)
      if (ms > timeoutMs) return { kind: 'timeout', ...cut }
      const { code, parts } = sleep ? said('') : answer(repoAt(place.folder), program.command)
      for (const [n, part] of parts.entries()) {
        if (n > 0) await clock.sleep(PAUSE_MS, signal)
        onPiece?.(part)
      }
      const out = onPiece ? NOTHING : Buffer.from(parts.join(''))
      return { kind: 'exited', code, out, err: NOTHING, cut: false }
    } catch (error) {
      if (signal.aborted) return { kind: 'stopped', ...cut }
      throw error
    }
  }

  return {
    docker: () => Promise.resolve({ ready: true, reason: null }),
    sandbox: {
      async run(request) {
        const id = request.for.codeCommandId
        if (id === undefined) return { kind: 'unavailable' }
        const stop = new AbortController()
        const over = work(request, AbortSignal.any([request.signal, stop.signal]))
        live.set(id, { stop, over })
        return over.finally(() => live.delete(id))
      },
    },
    async stopCommand(id) {
      const found = live.get(id)
      found?.stop.abort()
      await found?.over
      return 'stopped'
    },
  }
}
