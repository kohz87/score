import { z } from 'zod'
import { antigravityCounts } from './antigravity-usage.ts'
import { redactNote, rememberId, withBounds } from './note.ts'
import type {
  CodingDriver,
  CodingEvent,
  DriverRunOptions,
  LineParser,
  ToolDetail,
  UsageReading,
} from './types.ts'

// Antigravity CLI (`agy`, PLAN 7.6), headless: `agy -p <prompt> --output-format stream-json`. Event shapes are the ones
// recorded from agy 1.3.3 (apps/server/test/fixtures/coding/antigravity-*.jsonl): `init`, `step_update`, `result`.
// They are read strictly (RT.CC-2): an event or state that isn't known here is named in the turn's note, and a turn that had
// one is never a success. A kind of step that isn't known is shown as a step (RT.CC-8): whether the turn succeeded, and its
// answer, stand in `result` alone.

const Envelope = z.object({ event: z.string() }).loose()
const Init = z.object({
  event: z.literal('init'),
  conversation_id: z.string().min(1),
})
const Usage = z
  .object({
    input_tokens: z.number().finite().nonnegative().optional(),
    output_tokens: z.number().finite().nonnegative().optional(),
    cache_read_tokens: z.unknown().optional(),
    total_tokens: z.unknown().optional(),
  })
  .loose()
const Step = z.object({
  event: z.literal('step_update'),
  step_update: z
    .object({
      conversation_id: z.string().optional(),
      step_index: z.int().nonnegative(),
      state: z.string(),
      step_type: z.string(),
      text_delta: z.string().optional(),
      tool_name: z.string().optional(),
      tool_info: z
        .object({
          name: z.string().optional(),
          parameters: z.record(z.string(), z.unknown()).optional(),
        })
        .loose()
        .optional(),
    })
    .loose(),
})
const Result = z.object({
  event: z.literal('result'),
  result: z
    .object({
      conversation_id: z.string().optional(),
      status: z.string(),
      response: z.string().optional(),
      usage: Usage.optional(),
      denied_actions: z
        .array(z.object({ action: z.string().optional(), display_name: z.string().optional() }))
        .optional(),
    })
    .loose(),
})

const FILE_EDIT_TOOLS = new Set([
  'write_file', // 1.6.1
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'sed_file',
  'notebook_edit',
])
const BROWSER_TOOL =
  /^(?:browser_|open_browser_url$|read_browser_page$|read_url_content$|search_web$|capture_browser_|click_browser_|execute_browser_|list_browser_)/

/** The first string parameter whose name matches (the captures only show `CommandLine`; other names are matched by shape). */
function param(params: Record<string, unknown> | undefined, name: RegExp): string | null {
  if (!params) return null
  for (const [key, value] of Object.entries(params))
    if (name.test(key) && typeof value === 'string' && value.trim()) return value
  return null
}

function toolDetail(
  tool: string,
  params: Record<string, unknown> | undefined,
  cwd: string | undefined,
): { preview: string; detail?: ToolDetail } {
  if (tool === 'run_command') {
    const command = param(params, /^(?:CommandLine|command)$/i)
    if (!command) return { preview: '' }
    const where = param(params, /^(?:Cwd|WorkingDirectory|workdir|cwd)$/i) ?? cwd
    return {
      preview: command,
      detail: { type: 'command', command, ...(where ? { cwd: where } : {}) },
    }
  }
  if (FILE_EDIT_TOOLS.has(tool)) {
    const path =
      param(params, /^(?:TargetFile|AbsolutePath)$/i) ?? param(params, /(?:path|file|target|uri)/i)
    // File content never goes into a frame: only that the file changed (the argument names are not recorded).
    return path
      ? { preview: path, detail: { type: 'file', path, change: 'update' } }
      : { preview: '' }
  }
  if (BROWSER_TOOL.test(tool)) {
    const url = param(params, /url/i)
    return { preview: url ?? '', detail: { type: 'browser', url } }
  }
  return {
    preview:
      param(params, /^(?:AbsolutePath|TargetFile)$/i) ??
      param(params, /(?:path|file|query|pattern|url|dir)/i) ??
      '',
  }
}

export function createAntigravityParser(cwd?: string): LineParser {
  return withBounds(createInnerAntigravityParser(cwd))
}

const ENDED = new Set(['DONE', 'ERROR', 'FAILED', 'CANCELLED', 'CANCELED'])

/** A name the program sent, safe to show: a short plain word, or nothing of it. */
const shown = (name: string): string =>
  /^[A-Za-z][\w.-]{0,39}$/.test(name) ? `“${redactNote(name, 60)}”` : 'with a name Score can’t show'

/** What a step of another kind is called in the chat; what it says isn't the agent's answer and is left out. */
const otherStep = (type: string): string =>
  /^sub_?agents?$/i.test(type) ? 'Sub-agent' : `Step ${shown(type)}`

function createInnerAntigravityParser(cwd?: string): LineParser {
  const stats = { unknown: 0, malformed: 0 }
  const started = new Set<number>()
  let spoke = false
  /** A sub-agent works in a conversation of its own. */
  let subagents = false
  let conversation: string | null = null
  let ended = false
  let lossNote: string | null = null
  const lose = (why = 'Antigravity sent a record Score could not validate'): CodingEvent[] => {
    stats.unknown++
    lossNote ??= why
    return []
  }
  const unknown = (what: 'event' | 'state', name: string) =>
    lose(`Antigravity sent something Score doesn’t know (${what} ${shown(name)})`)
  /** Work and a success belong to the conversation the turn began with. */
  const stray = (id: string | undefined): string | null =>
    conversation === null
      ? 'Antigravity began without naming its conversation'
      : id !== undefined && id !== conversation
        ? 'Antigravity sent a record of another conversation'
        : null
  return {
    stats,
    lossReason: () =>
      lossNote ?? (stats.malformed > 0 ? 'Score dropped a record of this turn' : null),
    parse(line) {
      let value: unknown
      try {
        value = JSON.parse(line)
      } catch {
        stats.malformed++
        return []
      }
      const envelope = Envelope.safeParse(value)
      if (!envelope.success) {
        stats.malformed++
        return []
      }
      const kind = envelope.data.event
      if (!['init', 'step_update', 'result'].includes(kind)) return unknown('event', kind)
      if (ended) return lose('Antigravity went on after its result')
      if (kind === 'init') {
        const init = Init.safeParse(value)
        if (!init.success) return lose()
        if (conversation !== null) return lose('Antigravity began twice in one turn')
        conversation = init.data.conversation_id
        return [{ kind: 'session', sessionId: init.data.conversation_id }]
      }
      if (kind === 'step_update') {
        const parsed = Step.safeParse(value)
        if (!parsed.success) return lose()
        const step = parsed.data.step_update
        const strayed = stray(step.conversation_id)
        // What a sub-agent does there is neither this agent's step nor its answer.
        if (strayed && conversation !== null && subagents) return []
        if (strayed) return lose(strayed)
        if (step.state !== 'ACTIVE' && !ENDED.has(step.state)) return unknown('state', step.state)
        if (step.step_type === 'user_input') return []
        if (step.step_type === 'agent_response') {
          // Both the ACTIVE and the closing DONE step carry deltas; the closing one is the trailing newline.
          if (!step.text_delta) return []
          spoke = true
          return [{ kind: 'text', text: step.text_delta }]
        }
        // Sent on every later turn of a conversation (1.6.3): what the program tells its model.
        if (step.step_type === 'system_message') return []
        const own = step.step_type === 'tool'
        const tool = own ? (step.tool_name ?? step.tool_info?.name) : otherStep(step.step_type)
        if (!tool) return lose()
        if (tool === 'Sub-agent') subagents = true
        const callId = `step-${step.step_index}`
        const events: CodingEvent[] = []
        if (!started.has(step.step_index)) {
          rememberId(started, step.step_index)
          events.push({
            kind: 'tool_start',
            callId,
            tool,
            ...(own ? toolDetail(tool, step.tool_info?.parameters, cwd) : { preview: '' }),
          })
        }
        if (ENDED.has(step.state))
          events.push({ kind: 'tool_end', callId, ok: step.state === 'DONE', preview: '' })
        return events
      }
      const parsed = Result.safeParse(value)
      if (!parsed.success) return lose()
      ended = true
      // A failure needs no conversation: one it couldn't find has none.
      const strayed =
        parsed.data.result.status === 'SUCCESS' && stray(parsed.data.result.conversation_id)
      if (strayed) lose(strayed)
      const { status, response, usage, denied_actions: denied = [] } = parsed.data.result
      const events: CodingEvent[] = []
      if (usage?.input_tokens !== undefined && usage.output_tokens !== undefined)
        // `output_tokens` already counts the thinking tokens (total = input + output in the captures).
        events.push({
          kind: 'usage',
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          ...antigravityCounts(usage),
        })
      // What the level refused, as cards: "Antigravity refused: RunCommand".
      denied.forEach((action, index) => {
        const name = redactNote(action.display_name ?? action.action ?? 'an action', 120)
        events.push(
          {
            kind: 'tool_start',
            callId: `denied-${index}`,
            tool: 'Antigravity refused',
            preview: name,
          },
          { kind: 'tool_end', callId: `denied-${index}`, ok: false, preview: `Refused: ${name}` },
        )
      })
      const ok = status === 'SUCCESS'
      // The names come from the CLI: redacted before they reach a card, a verdict reason or a stored note.
      const refused = denied.map((action) =>
        redactNote(action.display_name ?? action.action ?? 'an action', 120),
      )
      const note = refused.length
        ? `Antigravity refused: ${refused.join(', ')}. This agent's permission level does not allow it.`
        : undefined
      // Streamed text is the reply; only a turn that said nothing falls back to the final response or the refusal note.
      const text = spoke ? undefined : response?.trim() ? response : note
      // 7.7a §6: SUCCESS and a non-empty response; the response wins over streamed commentary.
      const eligible = ok && Boolean(response?.trim())
      const verdict = eligible
        ? { eligible: true, reply: response!, reason: null }
        : {
            eligible: false,
            reply: null,
            reason: ok
              ? (note ?? 'Antigravity reported success without a response')
              : `Antigravity ended with status ${status}`,
          }
      events.push(
        ok
          ? { kind: 'result', ok: true, ...(text ? { text } : {}), verdict }
          : {
              kind: 'result',
              ok: false,
              error: response?.trim() || `Antigravity ended with status ${status}`,
              verdict,
            },
      )
      return events
    },
  }
}

const UsageAnswer = z.object({
  status: z.literal('SUCCESS'),
  response: z.string(),
  command: z.object({ name: z.literal('usage') }),
})

/**
 * `agy -p /usage --output-format json` (1.3.3): `{ status, response, command: { name: 'usage' }, usage: zeros }` where
 * `response` is lines `<group>\t<limit name>\t<NN%>\t<ISO reset time>` (one per group and limit: "Five Hour Limit
 * Remaining", "Weekly Limit Remaining"). `text` is the response as printed. Anything else reads as nothing: a version that
 * took "/usage" for a question would answer it, and that answer is no reading.
 */
export function parseAntigravityUsage(output: string): UsageReading {
  let json: unknown
  try {
    json = JSON.parse(output)
  } catch {
    return { groups: [], text: '' }
  }
  const answer = UsageAnswer.safeParse(json)
  if (!answer.success) return { groups: [], text: '' }
  const text = answer.data.response.trim().slice(0, 8000)
  const byGroup = new Map<string, UsageReading['groups'][number]>()
  for (const line of text.split('\n')) {
    const [name, limit, percent, reset] = line.split('\t').map((cell) => cell.trim())
    const match = /^(\d{1,3}(?:\.\d+)?)\s*%$/.exec(percent ?? '')
    if (!name || !limit || !match) continue
    const value = Math.min(100, Number(match[1]))
    const group = byGroup.get(name) ?? {
      name,
      fiveHourRemainingPercent: null,
      fiveHourResets: null,
      weeklyRemainingPercent: null,
      weeklyResets: null,
    }
    if (/five\s*hour/i.test(limit)) {
      group.fiveHourRemainingPercent = value
      group.fiveHourResets = reset || null
    } else if (/week/i.test(limit)) {
      group.weeklyRemainingPercent = value
      group.weeklyResets = reset || null
    } else continue
    byGroup.set(name, group)
  }
  return { groups: [...byGroup.values()], text }
}

export const ANSWER_HERE =
  'Give your whole answer in this reply itself. Don’t write a plan document or any other file for it.'

/** A refused command ends the turn without an answer, also when files were changed before it (1.6.3). */
export const NO_COMMANDS =
  'You can’t run commands here: one that you try is refused and ends your turn. Read, search and edit with your file tools only, and say in your answer what the person should run themselves.'

// 1.3.6 and 1.4.0: real read-only turns on gemini-4-argon-medium on 2026-10-16 (owner-approved), record shapes
// unchanged (1.4.0 also with two file-tool calls); 1.4.0's /usage adds a weekly-only "Gemini 4 Argon" group.
// 1.6.3: both levels inside Score's lock, resuming, two at once and turned off (docs/runbooks/RT.CC-real-check.md).
const TESTED = ['1.3.3', '1.3.6', '1.4.0', '1.6.3']

export const antigravityDriver: CodingDriver = {
  runtime: 'antigravity',
  resumeRefusal: /^conversation \S+ not found\b/i,
  label: 'Antigravity',
  executable: 'agy',
  testedVersions: TESTED,
  supported: true,
  quota: 'Uses your Google Antigravity plan quota (5-hour and weekly limits).',
  promptVia: 'argv',
  // Its plan mode writes a plan document into its own folder and answers with the address of that, even to "Say OK." (1.6.1).
  keepsOwnPlans: true,
  levelNote: (permission) => (permission === 'read-only' ? ANSWER_HERE : NO_COMMANDS),
  // What a level allows is held by Score's lock, not by the program (RT.CC-4), and full access would be outside of it.
  // SCORE_CODING_VERIFIED_ANTIGRAVITY can take a level away.
  onlyLocked: true,
  verifiedPermissions: ['read-only', 'workspace-write'],
  warning:
    'Score locks Antigravity into its folder. It can still use the network and its own Google sign-in: browse the web, generate images and run sub-agents.',
  // At every level: what it reads goes to Google, and it can use the person's sign-in there.
  requiresReadAck: () => true,
  acknowledge:
    'An Antigravity agent can use the network and its own Google sign-in, and what it reads in its folder goes to Google. Confirm that to add it.',
  // A version newer than the tested ones is checked from `agy --help`, never with a prompt: every flag `buildArgs` uses.
  helpCheck: {
    versions: TESTED,
    help: {
      args: ['--help'],
      flags: [
        { flag: '-p', phrases: ['--print'] },
        { flag: '--output-format', phrases: ['stream-json'] },
        { flag: '--mode', phrases: ['plan', 'accept-edits'] },
        { flag: '--sandbox', phrases: [] },
        { flag: '--conversation', phrases: [] },
        { flag: '--model', phrases: [] },
      ],
    },
  },
  usage: { args: ['-p', '/usage', '--output-format', 'json'], parse: parseAntigravityUsage },
  parseVersion(output) {
    return output.length > 400 ? null : (/\b(\d+\.\d+\.\d+)\b/.exec(output)?.[1] ?? null)
  },
  buildArgs(options: DriverRunOptions) {
    // The prompt is an argument here (agy has no stdin mode). A message starting with "/" would run an agy command
    // (`/usage`, `/plan`…) and one starting with "-" could read as a flag: neither is ever sent bare.
    const prompt = /^[/-]/.test(options.prompt) ? `Message: ${options.prompt}` : options.prompt
    if (Buffer.byteLength(prompt) > 100_000)
      throw new Error('The message is too long for Antigravity (its prompt goes in a command line)')
    if (options.permission === 'full')
      throw new Error('Score doesn’t run Antigravity with full access')
    const mode = options.permission === 'read-only' ? 'plan' : 'accept-edits'
    const args = ['-p', prompt, '--output-format', 'stream-json', '--mode', mode, '--sandbox']
    if (options.sessionId) args.push('--conversation', options.sessionId)
    if (options.model) args.push('--model', options.model)
    return args
  },
  createParser: (options) => createAntigravityParser(options.cwd),
}
