import { z } from 'zod'
import { checkCommand } from '../../../domain/engine/command-check/check.ts'
import { redact } from '../../../redact.ts'
import { NOT_SHOWN_TEXT, shownCompletely } from '../../score/tools/card.ts'
import { decide } from '../../score/tools/gate-rules.ts'
import { UNCHECKED } from './ask-session.ts'
import { keptInCommand } from './protected.ts'
import {
  KEPT,
  no,
  ODD,
  SHOWN_MAX_BYTES,
  type Asking,
  type Given,
  type Judged,
  type Whole,
} from './question-types.ts'
import { filesItRuns } from './scripts.ts'
import { extras, hidesOnlyKeys, shownText } from './shown.ts'

// A command on its card, whichever tool of the program would run it (RT.CC-11).

const WORDS_MAX = 500
const Command = z.looseObject({
  command: z.string().min(1),
  description: z.string().optional(),
  timeout: z.number().positive().optional(),
  run_in_background: z.boolean().optional(),
})
const warned = (reason: string): string[] =>
  /Warnings: (.*)\.$/s.exec(reason)?.[1]?.split('; ') ?? []

/** What the rules of Score's own agents say of a command: what is never run, and what a person is warned of. */
export function ruleOn(command: string, at: Asking) {
  const call = { tool: 'shell' as const, command, timeoutMs: 1 }
  const check = checkCommand(command)
  const shown = shownCompletely(call, redact, check, SHOWN_MAX_BYTES)
  const none: ReadonlySet<string> = new Set()
  const decision = decide(
    call,
    { sandbox: 'local', network: true, folder: at.folder },
    {
      ...{ mode: 'manual', never: at.never, goAhead: none, command: check, grants: none },
      ...{ mcp: null, own: null, shown },
    },
  )
  return { check, shown, decision }
}

const CHANGES = {
  none: '',
  one: '“Always for this job” isn’t offered, because it runs a file that the agent can change. If that file changes before you answer, it isn’t run; other files it uses may change.',
  some: '“Always for this job” isn’t offered, because it may run files that the agent can change, also before you answer.',
}

export function judgeCommand(input: Given, at: Asking, whole: Whole): Judged {
  const { data } = Command.safeParse(input)
  if (!data) return no(ODD)
  const { command, description, timeout } = data
  const rest = extras(input, ['command', 'description', 'timeout', 'run_in_background'])
  if (rest === null) return no(NOT_SHOWN_TEXT.hidden_text)
  if (keptInCommand(command, at.folder, at.kept) !== null) return no(KEPT)
  const { check, shown, decision } = ruleOn(command, at)
  if (decision.do === 'block' || decision.do === 'error') return no(decision.text)
  if (decision.do !== 'ask' || !shown.ok) return no(UNCHECKED)
  const redacted = redact(command)
  if (!hidesOnlyKeys(command, redacted)) return no(NOT_SHOWN_TEXT.hidden_text)
  const words = shownText((description ?? '').trim().replace(/\s+/g, ' '))
  // The agent words the same command another way each time; the words change nothing of what runs.
  const runs = Object.fromEntries(Object.entries(input).filter(([name]) => name !== 'description'))
  const files = filesItRuns(check, at)
  return {
    ...{ ok: true, title: 'Run a command on this computer', text: shown.text },
    hides: redacted !== command,
    words: words?.text.slice(0, WORDS_MAX) || null,
    reason: [
      whole.tool === 'Bash' ? '' : `Its tool ${whole.tool} runs it.`,
      data.run_in_background ? 'It runs in the background.' : '',
      rest ? `It was also given: ${rest}.` : '',
      CHANGES[files.files],
      decision.reason,
      timeout ? `It is stopped after ${timeout / 1000} seconds.` : '',
    ]
      .filter(Boolean)
      .join(' '),
    warnings: warned(decision.reason),
    grant: files.files === 'none' ? 'Exactly this command, in this folder' : null,
    grantKey: whole.key(runs),
    digest: whole.digest(files.files === 'one' ? `${files.path}\n${files.content}` : null),
  }
}
