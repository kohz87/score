import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { liveActivityDraft } from '../../domain/message-runs-cards.ts'
import { endOpenTools } from '../../domain/open-tools.ts'
import { keepResult, resultPreview } from '../../domain/step-results.ts'
import { framesForTool, recordFrame } from '../../domain/watch-frames.ts'
import { onDesktop, retainFrameImage } from '../../domain/watch-store.ts'
import { OUTPUT_BYTES, tailBytes } from '../../domain/watch-output.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { jsonWithoutKeys } from '../../redact-keys.ts'
import { stepWords as desktopWords } from '../../desks/desktop/actions.ts'
import { redact, redactBounded } from '../../redact.ts'
import { setRun } from './run-row.ts'
import { siteWords } from './tools/card.ts'
import type { CheckedCall, ToolResult } from './tools/types.ts'

// What people see of a tool: the activity of the reply, the log and Watch, as for the coding programs. These are the chat's
// texts, so the chat's stricter redaction holds here, not the transcript's.

export interface ToolView {
  runId: string
  agentId: string
  /** The model call that asked for it, and its place in that reply, from 1. */
  step: number
  call: number
}

const PREVIEW_BYTES = 500
/** Room for the 16 calls of a step between two pieces of thinking, which are shown in the same order. */
const STEP_WIDTH = 100
export const thinkingSeq = (step: number): number => step * STEP_WIDTH
const seqOf = ({ step, call }: Pick<ToolView, 'step' | 'call'>): number => thinkingSeq(step) + call
const callIdOf = ({ step, call }: Pick<ToolView, 'step' | 'call'>): string => `c${step}_${call}`
/** Where the step of a call stands in its run, and the name people's messages know it by. */
export const stepOf = (at: Pick<ToolView, 'step' | 'call'>): { seq: number; callId: string } => ({
  seq: seqOf(at),
  callId: callIdOf(at),
})

/** The names people know from the other agents, so that a reply can say "Ran 2 commands". */
function shownName(call: CheckedCall): string {
  if (call.tool === 'shell') return 'terminal'
  if (call.tool === 'mcp') return redact(`${call.serverId}: ${call.name}`).slice(0, 200)
  return call.tool === 'own' ? call.name : call.tool
}

function previewOf(call: CheckedCall): string {
  switch (call.tool) {
    case 'shell':
      return call.command
    case 'web_fetch':
      return call.url
    // All that goes out.
    case 'web_search':
      return call.service ? call.query : `${call.query} — ${call.need}`
    case 'read_file':
    case 'write_file':
    case 'edit_file':
      return call.path
    case 'search_files':
      return `${call.pattern} in ${call.path}`
    case 'own': {
      // Who it is for stands first: a long question is cut, and the chat says whom it went to.
      const { to, ...rest } = call.args
      return jsonWithoutKeys(to === undefined ? rest : { to, ...rest })
    }
    case 'mcp':
      return jsonWithoutKeys(call.args)
    // What is typed isn't repeated: it may be meant for that page only.
    case 'browser':
      return call.action.do === 'open'
        ? call.action.url
        : `${call.action.do} on ${siteWords(call.site)}`
    case 'desktop':
      return desktopStep(call)
  }
}

const desktopStep = ({ action }: Extract<CheckedCall, { tool: 'desktop' }>): string =>
  action.do === 'close' ? 'Turns the desktop off' : desktopWords(action)

/** The replay is best effort: a frame that can't be made must not stop the tool. */
function frames(
  sqlite: DatabaseSync,
  view: ToolView,
  call: CheckedCall,
  at: string,
  result: ToolResult | null,
): DomainEventDraft[] {
  const ok = result?.state === 'ok'
  const said = result === null ? '' : tailBytes(redact(result.text), OUTPUT_BYTES - 40).text
  const asked = askedFor(call)
  // Without a page there is nothing to show: it was refused, or a person took over meanwhile.
  if ((asked === null && call.tool !== 'desktop') || (call.tool === 'browser' && !result?.page))
    return []
  if (call.tool === 'desktop' && !ok) return []
  const page = result?.page && {
    url: redact(result.page.address),
    title: redact(result.page.title),
  }
  const mediaId = result?.picture?.mediaId ?? null
  try {
    if (call.tool === 'desktop') return [desktopFrame(sqlite, view, call, at, mediaId)]
    if (asked === null) return []
    return framesForTool({
      hook: result === null ? 'pre' : 'post',
      ...asked,
      result: call.tool === 'shell' && result !== null ? { output: said } : (page ?? {}),
      screenshotMediaId: mediaId,
      status: result === null ? 'running' : ok ? 'ok' : 'error',
      watch: null,
      lastBrowser: null,
    }).map((frame) => {
      const { agentId, runId } = view
      const key = { agentId, at, sessionId: runId, toolCallId: callIdOf(view) }
      retainFrameImage(sqlite, frame, key, mediaId)
      const callKey = `${runId}:${callIdOf(view)}${frame.suffix}`
      const { surface } = frame
      const inBrowser = call.tool === 'browser' ? call : null
      const payload =
        inBrowser?.desk === 'shared' ? { ...frame.payload, shared: true as const } : frame.payload
      const caption = (inBrowser && page && stepWords(inBrowser, page.url)) ?? frame.caption
      const isFetched = call.tool === 'web_fetch'
      const row = { agentId, runId, at, callKey, surface, payload, caption, isFetched }
      return { type: 'watch.frame', data: recordFrame(sqlite, row) }
    })
  } catch (error) {
    console.error('A watch frame of a Score agent was skipped', error)
    return []
  }
}

function desktopFrame(
  sqlite: DatabaseSync,
  view: ToolView,
  call: Extract<CheckedCall, { tool: 'desktop' }>,
  at: string,
  mediaId: string | null,
): DomainEventDraft {
  const { agentId, runId } = view
  const draft = { ...onDesktop(mediaId), caption: desktopStep(call), suffix: '' }
  const key = { agentId, at, sessionId: runId, toolCallId: callIdOf(view) }
  retainFrameImage(sqlite, draft, key, mediaId)
  const callKey = `${runId}:${callIdOf(view)}`
  return {
    type: 'watch.frame',
    data: recordFrame(sqlite, { agentId, runId, at, callKey, ...draft }),
  }
}

/** The call in the words of the frame builders; null for a tool that has no picture. */
function askedFor(call: CheckedCall): { tool: string; args: Record<string, unknown> } | null {
  switch (call.tool) {
    case 'shell':
      return { tool: 'terminal', args: { command: redact(call.command), workdir: '' } }
    case 'write_file':
      return { tool: 'write_file', args: { path: call.path, content: redact(call.text) } }
    case 'edit_file': {
      const [old_string, new_string] = [redact(call.old), redact(call.new)]
      return { tool: 'patch', args: { mode: 'replace', path: call.path, old_string, new_string } }
    }
    case 'web_fetch':
      return { tool: 'browser_navigate', args: { url: call.url } }
    case 'read_file':
    case 'search_files':
    case 'web_search':
    case 'mcp':
    case 'own':
    case 'desktop':
      return null
    case 'browser':
      return call.action.do === 'close' ? null : { tool: FRAME_OF[call.action.do], args: {} }
  }
}
/** What Hermes calls the same step, for its words and its picture. */
const FRAME_OF = {
  ...{ open: 'browser_navigate', read: 'browser_snapshot', look: 'browser_vision' },
  ...{ click: 'browser_click', type: 'browser_type', key: 'browser_press' },
  ...{ scroll: 'browser_scroll', back: 'browser_back' },
} as const

/** A step in its browser as a person says it. `target` is on one line and in quotes already; what was typed isn't told. */
function stepWords(
  { action }: Extract<CheckedCall, { tool: 'browser' }>,
  address: string,
): string | null {
  switch (action.do) {
    case 'open':
      return `Opened ${address.replace(/^https:\/\//, '').replace(/\/$/, '')}`
    case 'read':
      return 'Read the page'
    case 'look':
      return 'Took a picture of the page'
    case 'click':
      return `Clicked the ${action.target}`
    case 'type':
      return `Typed into the ${action.target}`
    case 'key':
      return `Pressed the key ${action.key}`
    case 'back':
    case 'scroll':
    case 'close':
      return null
  }
}

/** A tool starts. Inside the caller's write to an open run. */
export function showStart(
  sqlite: DatabaseSync,
  view: ToolView,
  call: CheckedCall,
  now: string,
): DomainEventDraft[] {
  const { runId, agentId } = view
  const [tool, seq, callId] = [shownName(call), seqOf(view), callIdOf(view)]
  // Redacted before anything is cut.
  const preview = redactBounded(previewOf(call), PREVIEW_BYTES)
  sqlite
    .prepare(
      `INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at, call_id)
       VALUES (?, ?, ?, ?, 'running', ?, ?) ON CONFLICT DO NOTHING`,
    )
    .run(runId, seq, tool, preview, now, callId)
  const used = z.array(z.object({ tool: z.string() })).parse(
    sqlite
      // Each name once, in the order they were first used.
      .prepare('SELECT tool FROM tool_calls WHERE run_id = ? GROUP BY tool ORDER BY MIN(seq)')
      .all(runId),
  )
  setRun(sqlite, runId, now, { tools_used: JSON.stringify(used.map((row) => row.tool)) })
  return [
    {
      type: 'log.line',
      data: {
        id: `score:${runId}:${seq}`,
        at: now,
        agentId,
        kind: 'tool',
        text: `${tool}: ${preview}`,
        callId,
      },
    },
    ...liveActivityDraft(sqlite, runId),
    ...frames(sqlite, view, call, now, null),
  ]
}

/** It ended. One that never started has nothing to show. */
export function showEnd(
  sqlite: DatabaseSync,
  view: ToolView,
  call: CheckedCall,
  result: ToolResult,
  now: string,
): DomainEventDraft[] {
  const { runId } = view
  const { changes } = sqlite
    .prepare(
      `UPDATE tool_calls SET status = ?, ended_at = ?, result_preview = ?, sources = ?,
         duration_ms = MAX(0, CAST(ROUND((julianday(?) - julianday(started_at)) * 86400000) AS INTEGER))
       WHERE run_id = ? AND seq = ? AND status = 'running'`,
    )
    .run(
      result.state === 'ok' ? 'ok' : 'error',
      now,
      resultPreview(result.text),
      result.sources?.length ? JSON.stringify(result.sources) : null,
      now,
      runId,
      seqOf(view),
    )
  if (!changes) return []
  keepResult(sqlite, runId, seqOf(view), result.text)
  // First, because the step in the chat shows the picture that this keeps.
  const recorded = frames(sqlite, view, call, now, result)
  return [...liveActivityDraft(sqlite, runId), ...recorded]
}

/** Tools that were started and never said how they ended: nobody can know. The gate's row and the one people see. */
export function endUnknown(sqlite: DatabaseSync, runId: string, words: string, now: string): void {
  sqlite
    .prepare(
      "UPDATE score_tool_runs SET state = 'unknown', ended_at = ? WHERE run_id = ? AND state = 'started'",
    )
    .run(now, runId)
  endOpenTools(sqlite, runId, words, now)
}
