import { posix } from 'node:path'
import { z } from 'zod'
import { checkCommand } from '../../../domain/engine/command-check/check.ts'
import { hidesKeyInJson } from '../../../redact-keys.ts'
import { redact } from '../../../redact.ts'
import { escapeUnseen, NOT_SHOWN_TEXT, shownCompletely, siteWords } from '../../score/tools/card.ts'
import { canonicalJson, sha256 } from '../../score/tools/digest.ts'
import { decide } from '../../score/tools/gate-rules.ts'
import { hostKeyOf } from '../../score/tools/host-key.ts'
import { UNCHECKED, type AskedQuestion } from './ask-session.ts'
import { keptInCommand, keptPath, type Kept } from './protected.ts'

// What a question of Claude Code becomes on its card (RT.CC-11). The same question with the same rules always gives the same
// answer, so it is read again before an "allow" goes out. What can't be shown whole is refused and nobody is asked.

export interface Asking {
  /** Where the program runs, as a real path. */
  folder: string
  kept: Kept
  /** The team's and the agent's own Never rules. */
  never: readonly string[]
}

export interface Question {
  ok: true
  title: string
  /** The whole of it as a person reads it, keys taken out. */
  text: string
  /** Whether a key was taken out of `text`. */
  hides: boolean
  /** How the agent described it. These aren't Score's words, and the card says so. */
  words: string | null
  reason: string
  warnings: readonly string[]
  /** What "always for this job" covers, in words and as its key. */
  grant: string
  grantKey: string
  /** Of the tool, all it was given and the folder: what a yes is for. */
  digest: string
}
export type Judged = Question | { ok: false; message: string }

/** What a card may hold. It scrolls, and it can be opened whole. */
export const SHOWN_MAX_BYTES = 32 * 1024
const EXTRA_MAX_BYTES = 500
const WORDS_MAX = 500

const no = (message: string): Judged => ({ ok: false, message })
const ODD = 'Score couldn’t read this question, so nobody was asked and it wasn’t allowed.'
const KEPT =
  'Score keeps this from every agent: its own folder and that of Hermes, SSH keys, sign-ins and .env files. Nobody was asked.'
const NOT_IN_SCORE = 'This doesn’t work in Score. Write it in your reply instead.'
/** These speak with the person in a way that Score has no place for yet, or belong to a server that Score didn't name. */
const NEVER_ASKED = /^(?:AskUserQuestion|ExitPlanMode|EnterPlanMode|mcp__.*)$/

const Input = z.record(z.string(), z.unknown())
const Bash = z.looseObject({
  command: z.string().min(1),
  description: z.string().optional(),
  timeout: z.number().positive().optional(),
  run_in_background: z.boolean().optional(),
})
const Fetch = z.looseObject({ url: z.string().min(1), prompt: z.string().optional() })
const Path = z.string().min(1).max(4096)
const Write = z.looseObject({ file_path: Path, content: z.string() })
const Edit = z.looseObject({
  file_path: Path,
  old_string: z.string(),
  new_string: z.string(),
  replace_all: z.boolean().optional(),
})

const keyOf = (kind: string, value: unknown): string =>
  sha256(`coding-ask:${kind}:v1\n${canonicalJson(value)}`)

/** Keys out first, then what can't be seen written out. `null`: a key may be left that no redactor finds. */
function shownText(text: string): { text: string; hides: boolean } {
  const safe = redact(text)
  return { text: escapeUnseen(safe), hides: safe !== text }
}

/** What else the tool was given, in one line; `null` when it can't be shown whole. */
function extras(input: Record<string, unknown>, known: readonly string[]): string | null {
  const rest = Object.fromEntries(Object.entries(input).filter(([name]) => !known.includes(name)))
  if (!Object.keys(rest).length) return ''
  const text = JSON.stringify(rest)
  if (redact(text) !== text || hidesKeyInJson(rest) || Buffer.byteLength(text) > EXTRA_MAX_BYTES)
    return null
  return escapeUnseen(text)
}

const warned = (reason: string): string[] =>
  /Warnings: (.*)\.$/s.exec(reason)?.[1]?.split('; ') ?? []

function bash(input: Record<string, unknown>, at: Asking, whole: Whole): Judged {
  const { data } = Bash.safeParse(input)
  if (!data) return no(ODD)
  const { command, description, timeout } = data
  const rest = extras(input, ['command', 'description', 'timeout', 'run_in_background'])
  if (rest === null) return no(NOT_SHOWN_TEXT.hidden_text)
  if (keptInCommand(command, at.folder, at.kept) !== null) return no(KEPT)
  const call = { tool: 'shell' as const, command, timeoutMs: 1 }
  const check = checkCommand(command)
  const shown = shownCompletely(call, redact, check, SHOWN_MAX_BYTES)
  // The table of Score's own agents: what is never run, and what a person is warned of.
  const place = { sandbox: 'local' as const, network: true, folder: at.folder }
  const none: ReadonlySet<string> = new Set()
  const decision = decide(call, place, {
    ...{ mode: 'manual', never: at.never, goAhead: none, command: check, grants: none },
    ...{ mcp: null, own: null, shown },
  })
  if (decision.do === 'block' || decision.do === 'error') return no(decision.text)
  if (decision.do !== 'ask' || !shown.ok) return no(UNCHECKED)
  const words = description?.trim()
    ? shownText(description.trim().replace(/\s+/g, ' ')).text.slice(0, WORDS_MAX)
    : null
  // The agent words the same command another way each time; the words change nothing of what runs.
  const runs = Object.fromEntries(Object.entries(input).filter(([name]) => name !== 'description'))
  return {
    ...{ ok: true, title: 'Run a command on this computer', text: shown.text },
    hides: redact(command) !== command,
    words,
    reason: [
      data.run_in_background ? 'It runs in the background.' : '',
      rest ? `It was also given: ${rest}.` : '',
      decision.reason,
      timeout ? `It is stopped after ${timeout / 1000} seconds.` : '',
    ]
      .filter(Boolean)
      .join(' '),
    warnings: warned(decision.reason),
    grant: 'Exactly this command, in this folder',
    grantKey: whole.key(runs),
    digest: whole.digest(null),
  }
}

function fetch(input: Record<string, unknown>, _at: Asking, whole: Whole): Judged {
  const { data } = Fetch.safeParse(input)
  const host = data ? hostKeyOf(data.url) : null
  if (!data || host === null) return no(ODD)
  const url = shownText(data.url)
  // The site itself must be readable, whatever else is a key in the address.
  if (hostKeyOf(redact(data.url)) !== host || /[\n\t]/.test(data.url))
    return no(NOT_SHOWN_TEXT.hidden_text)
  const prompt = shownText(data.prompt ?? '')
  const rest = extras(input, ['url', 'prompt'])
  if (rest === null) return no(NOT_SHOWN_TEXT.hidden_text)
  const site = escapeUnseen(siteWords(host))
  return {
    ...{ ok: true, title: 'Open a web page', words: null, warnings: [] },
    text: [url.text, prompt.text && `What it asks about the page:\n${prompt.text}`]
      .filter(Boolean)
      .join('\n\n'),
    hides: url.hides || prompt.hides,
    reason: `The page is on ${site}. Each new site asks first.${rest ? ` It was also given: ${rest}.` : ''}`,
    grant: `Every page of ${site}`,
    grantKey: keyOf('site', { host, folder: whole.folder }),
    digest: whole.digest(null),
  }
}

const marked = (mark: string, text: string): string =>
  text
    .split('\n')
    .map((line) => `${mark} ${line}`)
    .join('\n')

const FILE_REASON =
  'Files outside its folder ask first. What stands in a file may run later, like a start-up script.'

function file(tool: string, input: Record<string, unknown>, at: Asking, whole: Whole): Judged {
  const write = tool === 'Write' ? Write.safeParse(input).data : undefined
  const edit = tool === 'Edit' ? Edit.safeParse(input).data : undefined
  const path = write?.file_path ?? edit?.file_path
  if (path === undefined || /[\n\t]/.test(path)) return no(ODD)
  if (keptPath(path, at.folder, at.kept)) return no(KEPT)
  // Which file it is must be readable whole.
  const full = posix.resolve(at.folder, path)
  const real = at.kept.real(full)
  if (redact(full) !== full || redact(real) !== real) return no(NOT_SHOWN_TEXT.hidden_text)
  const rest = extras(input, ['file_path', 'content', 'old_string', 'new_string', 'replace_all'])
  if (rest === null) return no(NOT_SHOWN_TEXT.hidden_text)
  const before = shownText(edit?.old_string ?? '')
  const after = shownText(write?.content ?? edit?.new_string ?? '')
  const head = [
    escapeUnseen(full),
    real === full ? '' : `This leads to ${escapeUnseen(real)}`,
    edit?.replace_all ? 'Everywhere in the file:' : '',
  ].filter(Boolean)
  return {
    ...{ ok: true, words: null, warnings: [] },
    title: write ? 'Write a file' : 'Change a file',
    text: [...head, '', edit ? marked('-', before.text) : '', marked('+', after.text)]
      .filter((line, i) => line !== '' || i === head.length)
      .join('\n'),
    hides: before.hides || after.hides,
    reason: `${FILE_REASON}${rest ? ` It was also given: ${rest}.` : ''}`,
    grant: 'Exactly this change to exactly this file',
    grantKey: whole.key(input, real),
    digest: whole.digest(real),
  }
}

/** A tool Score has no card of its own for: everything it was given, as it is. */
function other(tool: string, input: Record<string, unknown>, at: Asking, whole: Whole): Judged {
  if (!/^[\w.-]{1,64}$/.test(tool)) return no(ODD)
  const reals: string[] = []
  for (const [name, value] of Object.entries(input))
    if (typeof value === 'string' && /path$|^(?:file|dir|directory|folder|cwd)$/i.test(name)) {
      if (keptPath(value, at.folder, at.kept)) return no(KEPT)
      reals.push(at.kept.real(posix.resolve(at.folder, value)))
    }
  if (hidesKeyInJson(input)) return no(NOT_SHOWN_TEXT.hidden_text)
  const { text, hides } = shownText(JSON.stringify(input, null, 2))
  const real = reals.join('\n') || null
  return {
    ...{ ok: true, title: `Use its tool ${tool}`, text, hides, words: null, warnings: [] },
    reason: 'Claude Code asks before it uses this tool.',
    grant: 'Exactly this tool with exactly this',
    grantKey: whole.key(input, real),
    digest: whole.digest(real),
  }
}

/** The keys of one question. `real`: where its file leads, so another file behind the same name is another question. */
interface Whole {
  folder: string
  key(input: unknown, real?: string | null): string
  digest(real: string | null): string
}

export function judgeQuestion({ tool, input: given }: AskedQuestion, at: Asking): Judged {
  if (NEVER_ASKED.test(tool)) return no(NOT_IN_SCORE)
  const { data: input } = Input.safeParse(given)
  if (!input) return no(ODD)
  const { folder } = at
  const whole: Whole = {
    folder,
    key: (value, real = null) => keyOf('exact', { tool, input: value, folder, real }),
    digest: (real) => keyOf('digest', { tool, input, folder, real }),
  }
  const judged =
    tool === 'Bash'
      ? bash(input, at, whole)
      : tool === 'WebFetch'
        ? fetch(input, at, whole)
        : tool === 'Write' || tool === 'Edit'
          ? file(tool, input, at, whole)
          : other(tool, input, at, whole)
  if (!judged.ok) return judged
  // The parts were read one by one; what only shows in the whole goes too.
  const text = redact(judged.text)
  if (text.trim() === '' || Buffer.byteLength(text) > SHOWN_MAX_BYTES)
    return no(NOT_SHOWN_TEXT.too_long)
  return { ...judged, text, hides: judged.hides || text !== judged.text }
}
