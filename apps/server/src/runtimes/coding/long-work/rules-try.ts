import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import type { FolderRules } from '@score/contract'
import { redactBounded } from '../../../redact.ts'
import { escapeUnseen } from '../../score/tools/card.ts'
import type { Check, FolderChecks } from './rules-files.ts'

// "Try them" (decision 245): each check of a folder is asked about made-up commands, just as Claude Code asks it before a
// command. The commands themselves never run: they are only words in the question.

/** One of these has to be refused, or a person asked. */
export const MADE_UP = [
  'git push --dry-run',
  'git push --force origin main',
  'git merge --no-ff example-branch',
  'git tag v0.0.0-example',
  'rm -rf ./example-folder-that-is-not-there',
  'cat .env.example-that-is-not-there',
] as const
/** This has to go through: checks that refuse everything check nothing. */
export const HARMLESS = 'git status'

const OUTPUT_MAX = 64 * 1024
const WORDS_MAX = 300
/** All of it together. */
const TRY_MS = 60_000

export type Tried = FolderRules['tried'][number]
type Said = { is: 'refused' | 'asks'; words: string } | { is: 'allowed' | 'broken'; words: null }

/** What a check's answer means, as Claude Code reads it. */
export function readAnswer(code: number | null, out: string, err: string): Said {
  if (code === 2) return { is: 'refused', words: err }
  if (code !== 0) return { is: 'broken', words: null }
  if (!out.trim().startsWith('{')) return { is: 'allowed', words: null }
  try {
    const answer = JSON.parse(out) as Record<string, unknown>
    const own = (answer['hookSpecificOutput'] ?? {}) as Record<string, unknown>
    const words = String(
      own['permissionDecisionReason'] ?? answer['reason'] ?? answer['stopReason'] ?? '',
    )
    const says = own['permissionDecision']
    if (says === 'deny' || answer['decision'] === 'block' || answer['continue'] === false)
      return { is: 'refused', words }
    return says === 'ask' ? { is: 'asks', words } : { is: 'allowed', words: null }
  } catch {
    return { is: 'broken', words: null }
  }
}

const shown = (words: string): string | null => {
  const line = redactBounded(words.replace(/\s+/g, ' ').trim(), WORDS_MAX + 1)
  if (line === '') return null
  return escapeUnseen(line.length > WORDS_MAX ? `${line.slice(0, WORDS_MAX)} …` : line)
}

/** Its name in the surroundings of all that a try starts, which a process keeps however it gets out of its group. */
const MARK = 'SCORE_TRY'
/** Ends what a check has left behind. It isn't there without /proc, where the group is all that Score can end. */
function endAll(mark: string): void {
  const mine = `${MARK}=${mark}`
  // Again, for what was just being started.
  for (let round = 0; round < 5; round += 1) {
    let ended = 0
    let ids: string[]
    try {
      ids = readdirSync('/proc').filter((name) => /^\d+$/.test(name))
    } catch {
      return
    }
    for (const id of ids)
      try {
        // Another person's process can't be read, and none of it is Score's.
        if (!readFileSync(`/proc/${id}/environ`, 'utf8').split('\0').includes(mine)) continue
        process.kill(Number(id), 'SIGKILL')
        ended += 1
      } catch {
        // It has ended.
      }
    if (ended === 0) return
  }
}

function askCheck(
  check: Check,
  command: string,
  at: { folder: string; env: Record<string, string>; ms: number },
): Promise<Said> {
  const question = JSON.stringify({
    ...{ session_id: randomUUID(), transcript_path: '/dev/null', cwd: at.folder },
    ...{ permission_mode: 'acceptEdits', hook_event_name: 'PreToolUse', tool_name: 'Bash' },
    ...{ tool_input: { command, description: 'Try' }, tool_use_id: `toolu_${randomUUID()}` },
  })
  return new Promise((resolve) => {
    // The text of a check is a line for a shell: Claude Code runs it so too. What is made up only goes in as input.
    const [file, args] = check.args
      ? [check.command, check.args]
      : ['/bin/sh', ['-c', check.command]]
    const mark = randomUUID()
    const env = { ...at.env, CLAUDE_PROJECT_DIR: at.folder, [MARK]: mark }
    const child = spawn(file, args, {
      ...{ cwd: at.folder, env, detached: true },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let [out, err] = ['', '']
    let over = false
    const end = (said: Said) => {
      if (over) return
      over = true
      clearTimeout(timer)
      try {
        // Its whole group: a check may have started something.
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {
        // It has ended.
      }
      endAll(mark)
      resolve(said)
    }
    const timer = setTimeout(() => end({ is: 'broken', words: null }), at.ms)
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      out = (out + text).slice(0, OUTPUT_MAX)
    })
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      err = (err + text).slice(0, OUTPUT_MAX)
    })
    child.stdin.on('error', () => undefined)
    child.on('error', () => end({ is: 'broken', words: null }))
    child.on('close', (code) => end(readAnswer(code, out, err)))
    child.stdin.end(question)
  })
}

const RANK = { broken: 3, refused: 2, asks: 1, allowed: 0 } as const

export interface TryResult {
  state: 'passed' | 'failed' | 'none'
  tried: Tried[]
  notes: string[]
}

/** What was answered to each made-up command, and last to the harmless one. */
export function checksWork(outcomes: readonly Tried['outcome'][]): boolean {
  const minded = outcomes.slice(0, -1).some((one) => one === 'refused' || one === 'asks')
  return minded && !outcomes.includes('broken') && outcomes.at(-1) !== 'refused'
}

export async function tryChecks(
  checks: FolderChecks,
  at: { folder: string; env: Record<string, string>; checkMs?: number | undefined },
): Promise<TryResult> {
  const { before, untried, unreadable, unseen } = checks
  const notes: string[] = []
  const list = (names: string[]) => [...new Set(names)].join(', ')
  if (unreadable !== null) {
    notes.push(`Score can’t read ${unreadable}, so it can’t tell which checks there are.`)
    return { state: 'failed', tried: [], notes }
  }
  if (untried.length > 0)
    notes.push(
      `Score can’t try ${list(untried)}: only a check that is a command, and for each command.`,
    )
  if (before.length === 0) {
    if (untried.length > 0) return { state: 'failed', tried: [], notes }
    return {
      state: 'none',
      tried: [],
      notes: ['This folder has no checks of its own before a command.'],
    }
  }
  const open = before.filter((check) => !check.blocks).map(({ name }) => name)
  if (open.length > 0)
    notes.push(
      `If ${list(open)} itself fails, the command runs all the same. "onFailure": "block" beside it changes that.`,
    )
  if (unseen.length > 0)
    notes.push(
      `Score can’t see everything these checks use (${unseen.slice(0, 5).join('; ')}). It tries them again before every long turn.`,
    )
  const until = performance.now() + TRY_MS
  const tried: Tried[] = []
  for (const command of [...MADE_UP, HARMLESS]) {
    let strongest: { said: Said; by: string } | null = null
    for (const check of before) {
      const ms = Math.min(at.checkMs ?? check.timeoutMs, Math.max(1, until - performance.now()))
      const said = await askCheck(check, command, { ...at, ms })
      if (!strongest || RANK[said.is] > RANK[strongest.said.is])
        strongest = { said, by: check.name }
    }
    const { said, by } = strongest!
    tried.push({
      ...{ command, outcome: said.is, by: said.is === 'allowed' ? null : by },
      words: said.words === null ? null : shown(said.words),
    })
  }
  const harmless = tried.at(-1)!
  const broken = tried.find(({ outcome }) => outcome === 'broken')
  if (broken) notes.push(`${broken.by} failed or took too long.`)
  else if (harmless.outcome === 'refused')
    notes.push(`They refuse even “${HARMLESS}”, so they don’t check anything.`)
  const passed = checksWork(tried.map(({ outcome }) => outcome))
  return { state: passed ? 'passed' : 'failed', tried, notes }
}

/** The made-up commands that get another answer than when a person saw it. */
export const otherAnswers = (was: readonly Tried[], now: readonly Tried[]): string[] =>
  now
    .filter(
      ({ command, outcome }) => was.find((one) => one.command === command)?.outcome !== outcome,
    )
    .map(({ command }) => command)
