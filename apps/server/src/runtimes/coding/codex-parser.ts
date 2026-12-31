import { memoryStep } from './memory/step.ts'
import { boundId, MAX_REPLY_BYTES, rememberId, withBounds } from './note.ts'
import type { CodingEvent, LineParser } from './types.ts'
import {
  CollabItem,
  collabWorked,
  CommandItem,
  Envelope,
  ErrorNotice,
  FileItem,
  IGNORABLE_ITEMS,
  IGNORABLE_RECORDS,
  ItemEvent,
  McpItem,
  MessageItem,
  NoticeItem,
  SearchItem,
  ThreadStarted,
  TurnCompleted,
  TurnFailed,
} from './codex-schemas.ts'
import { claimsAgentMessage, isRetryNotice } from './codex-helpers.ts'
import { createCodexUnknown, lossOf } from './codex-unknown.ts'

// Codex CLI, headless: `codex exec --json`. Event shapes follow OpenAI's documented JSONL stream
// (thread.started, item.started/completed, turn.completed/failed). Anything else is counted, and costs the answer or is noted.

export function createCodexParser(cwd?: string, memory?: () => boolean): LineParser {
  const inner = createInnerCodexParser(cwd, memory)
  return withBounds(inner)
}

function createInnerCodexParser(
  cwd?: string,
  memory?: () => boolean,
): LineParser & { ownBytes(): number } {
  const stats = { unknown: 0, malformed: 0 }
  let spoke = false
  // 7.7a §6: every agent_message is validated; a malformed or empty completed one invalidates authority for the turn.
  // The reply is the last validated message before turn.completed.
  let lastMessage: string | null = null
  // Sticky for the whole attempt, also after `turn.completed` (review 2026-10-12 #3): once a message or record that could
  // have been the final one was lost or invalid, nothing this attempt produced is authoritative.
  let lossNote: string | null = null
  const lose = (note: string) => {
    lossNote ??= note
  }
  const started = new Set<string>()
  const strange = createCodexUnknown()
  // A record after `turn.completed` can't be a notice about the turn: it could contradict the verdict already given.
  let turnEnded = false
  // One terminal per attempt (re-review 6 #1): completed or failed closes the attempt; a later terminal, or a message
  // after it, contradicts the verdict and is sticky loss. A failed terminal is never replaced.
  let terminals = 0
  return {
    stats,
    ownBytes: () =>
      Buffer.byteLength(lastMessage ?? '') +
      strange.ownBytes() +
      [...started].reduce((sum, id) => sum + Buffer.byteLength(id), 0),
    lossReason: () =>
      lossNote ?? (stats.malformed > 0 ? 'Score dropped a record of this turn' : null),
    notes: strange.notes,
    parse(line) {
      let value: unknown
      try {
        value = JSON.parse(line)
      } catch {
        stats.malformed++
        return []
      }
      if (!Envelope.safeParse(value).success) {
        stats.malformed++
        return []
      }
      // A record that claims to be an agent_message and fails the item schema (no id, wrong shape) could have been the
      // final one: the turn loses its authority before the outer validation drops it (review 2026-10-12 #3).
      if (claimsAgentMessage(value) && !ItemEvent.safeParse(value).success)
        lose('Codex sent a message Score could not validate')
      // Any recognised record Score rejects takes the authority of the whole attempt, terminal ones too: it could have
      // been the one that mattered (re-review 2026-10-12 #1). Decided once the stream was processed (`lossReason`).
      const recordType = Envelope.parse(value).type
      const thread = ThreadStarted.safeParse(value)
      if (thread.success) return [{ kind: 'session', sessionId: thread.data.thread_id }]
      if (recordType === 'thread.started') {
        stats.unknown++
        lose('Codex sent a record Score could not validate')
        return []
      }
      const completed = TurnCompleted.safeParse(value)
      if (!completed.success && recordType === 'turn.completed') {
        stats.unknown++
        lose('Codex sent a record Score could not validate')
        return []
      }
      if (completed.success) {
        turnEnded = true
        if (terminals++ > 0) {
          lose('Codex reported more than one end of the turn')
          return []
        }
        const left = strange.end()
        if (left !== null) lose(left)
        const events: CodingEvent[] = []
        const usage = completed.data.usage
        // `input_tokens` already counts the cached share.
        if (usage?.input_tokens !== undefined && usage.output_tokens !== undefined)
          events.push({
            kind: 'usage',
            inputTokens: usage.input_tokens,
            outputTokens: usage.output_tokens,
            // Its events never name the model. Codex counts a resumed session from its beginning.
            counts: [
              {
                model: null,
                input: usage.input_tokens,
                cached: usage.cached_input_tokens ?? null,
                cacheWrite: usage.cached_input_tokens === undefined ? null : 0,
                output: usage.output_tokens,
              },
            ],
            ofSession: true,
          })
        // Any record dropped so far (unparseable line) means the stream is not whole: no authority. Loss that comes after
        // this record is applied once the whole stream was processed (`lossReason`).
        const lost =
          lossNote ?? (stats.malformed > 0 ? 'Score dropped a record of this turn' : null)
        const eligible = lost === null && lastMessage !== null
        events.push({
          kind: 'result',
          ok: true,
          verdict: eligible
            ? { eligible: true, reply: lastMessage, reason: null }
            : {
                eligible: false,
                reply: null,
                reason: lost ?? 'Codex ended the turn without a final message',
              },
        })
        lastMessage = null
        return events
      }
      const failed = TurnFailed.safeParse(value)
      if (!failed.success && recordType === 'turn.failed') {
        stats.unknown++
        lose('Codex sent a record Score could not validate')
        return []
      }
      if (failed.success) {
        turnEnded = true
        if (terminals++ > 0) {
          lose('Codex reported more than one end of the turn')
          return []
        }
        return [
          {
            kind: 'result',
            ok: false,
            error: failed.data.error?.message || 'Codex reported a failed turn',
            verdict: { eligible: false, reply: null, reason: 'Codex reported a failed turn' },
          },
        ]
      }
      if (recordType === 'error') {
        // An error envelope is ignorable only as a validated retry notice before the turn ended; anything else (a
        // malformed one, one after the verdict, one that reports a failure) takes the authority of the attempt.
        const notice = ErrorNotice.safeParse(value)
        stats.unknown++
        if (!notice.success || turnEnded || !isRetryNotice(notice.data.message))
          lose('Codex reported an error that Score could not rule out')
        return []
      }
      // Known, nothing to show.
      if (IGNORABLE_RECORDS.has(recordType)) return []
      const item = ItemEvent.safeParse(value)
      if (!item.success) {
        stats.unknown++
        // A record that isn't an item and isn't allow-listed, or an item record without a usable item (null, no id),
        // may have carried the final message or the failure.
        lose(lossOf(recordType))
        return []
      }
      const { type } = item.data.item
      const id = boundId(item.data.item.id)
      const phase = item.data.type
      // Tool activity after the turn ended could contradict the verdict already given (A2).
      if (turnEnded && type !== 'agent_message' && !IGNORABLE_ITEMS.has(type))
        lose('Codex reported tool activity after the end of the turn')
      if (type === 'agent_message') {
        const message = MessageItem.safeParse(item.data.item)
        // Every phase is validated: a started or updated message that is malformed makes the turn non-authoritative too.
        if (!message.success) lose('Codex sent a message Score could not validate')
        else if (phase === 'item.completed' && !message.data.text.trim())
          lose('Codex sent a message Score could not validate')
        if (phase !== 'item.completed' || !message.success || !message.data.text) return []
        if (turnEnded) {
          lose('Codex sent a message after the end of the turn')
          return []
        }
        if (Buffer.byteLength(message.data.text) > MAX_REPLY_BYTES) {
          lose('Codex sent a message larger than Score keeps')
          return []
        }
        lastMessage = message.data.text
        strange.spoke()
        const text = spoke ? `\n\n${message.data.text}` : message.data.text
        spoke = true
        return [{ kind: 'text', text }]
      }
      if (type === 'reasoning') {
        const message = MessageItem.safeParse(item.data.item)
        if (!message.success) lose('Codex sent a record Score could not validate')
        return phase === 'item.completed' && message.success && message.data.text
          ? [{ kind: 'thinking', text: message.data.text }]
          : []
      }
      if (type === 'command_execution') {
        const command = CommandItem.safeParse(item.data.item)
        if (!command.success) {
          stats.unknown++
          lose('Codex sent a record Score could not validate')
          return []
        }
        const events: CodingEvent[] = []
        if (!started.has(id)) {
          rememberId(started, id)
          events.push({
            kind: 'tool_start',
            callId: id,
            tool: 'Bash',
            preview: command.data.command,
            detail: { type: 'command', command: command.data.command, ...(cwd ? { cwd } : {}) },
          })
        }
        if (phase === 'item.completed')
          events.push({
            kind: 'tool_end',
            callId: id,
            // A command that was refused has no exit code.
            ok:
              command.data.status !== 'failed' &&
              command.data.status !== 'declined' &&
              (command.data.exit_code ?? 0) === 0,
            preview: command.data.aggregated_output ?? '',
            exitCode: command.data.exit_code ?? null,
          })
        return events
      }
      if (type === 'file_change') {
        const change = FileItem.safeParse(item.data.item)
        if (!change.success) {
          stats.unknown++
          lose('Codex sent a record Score could not validate')
          return []
        }
        if (phase !== 'item.completed') return []
        return change.data.changes.flatMap((entry, index): CodingEvent[] => [
          {
            kind: 'tool_start',
            callId: `${id}#${index}`,
            tool: 'Edit',
            preview: entry.path,
            detail: { type: 'file', path: entry.path, change: entry.kind },
          },
          {
            kind: 'tool_end',
            callId: `${id}#${index}`,
            ok: change.data.status !== 'failed',
            preview: `${entry.kind} ${entry.path}`,
          },
        ])
      }
      if (type === 'mcp_tool_call' || type === 'collab_tool_call') {
        const isCollab = type === 'collab_tool_call'
        const call = (isCollab ? CollabItem : McpItem).safeParse(item.data.item)
        if (!call.success) {
          stats.unknown++
          lose('Codex sent a record Score could not validate')
          return []
        }
        const server = 'server' in call.data ? call.data.server : undefined
        const events: CodingEvent[] = []
        if (!started.has(id)) {
          rememberId(started, id)
          const note =
            memory?.() && server
              ? memoryStep(`mcp__${server}__${call.data.tool}`, item.data.item['arguments'])
              : null
          events.push({
            kind: 'tool_start',
            callId: id,
            tool: isCollab
              ? `subagents.${call.data.tool}`
              : server
                ? // Its own agents are written like this too, and they are no strangers.
                  `${server === 'subagents' ? 'mcp.' : ''}${server}.${call.data.tool}`
                : call.data.tool,
            preview: '',
            ...note,
          })
        }
        if (phase === 'item.completed')
          events.push({
            kind: 'tool_end',
            callId: id,
            ok: isCollab
              ? collabWorked(call.data as Parameters<typeof collabWorked>[0])
              : call.data.status !== 'failed',
            preview: '',
          })
        return events
      }
      if (type === 'web_search') {
        const search = SearchItem.safeParse(item.data.item)
        if (!search.success) lose('Codex sent a record Score could not validate')
        if (phase !== 'item.completed' || !search.success) return []
        return [
          { kind: 'tool_start', callId: id, tool: 'WebSearch', preview: search.data.query },
          { kind: 'tool_end', callId: id, ok: true, preview: '' },
        ]
      }
      stats.unknown++
      if (IGNORABLE_ITEMS.has(type)) return []
      const said = NoticeItem.safeParse(item.data.item)
      if (said.success && phase === 'item.completed') {
        strange.notice(said.data.message)
        return []
      }
      const loss = strange.item(id, phase, item.data.item)
      if (loss !== null) lose(loss)
      return []
    },
  }
}
