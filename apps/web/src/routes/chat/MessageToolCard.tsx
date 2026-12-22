import type { AgentSummary } from '@score/contract'
import { useState } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentCan } from '../../bold/agent-page/engine-sections.ts'
import { subagentLine, subagentReport } from '../../components/subagent.ts'
import { diffTokens } from './highlight-markup.ts'
import type { Expansion, ToolPart } from './message-item-types.ts'
import { stepEnd, stepVerb, type StepPlace } from './step-model.ts'

const STATUS_LABEL = {
  running: 'Running',
  ok: 'Done',
  error: 'Failed',
  unknown: 'May have finished',
  refused: 'Not allowed',
} as const
const MARK = { ok: '✓', error: '✕', unknown: '?', refused: '✕' } as const

/** What a tool answered: a change (a unified diff) with its lines in and out coloured, anything else as it came. */
function Result({ text }: { text: string }) {
  if (!/^@@ /m.test(text) || !/^--- /m.test(text)) return text
  return diffTokens(text).map((token, index) =>
    token.type === 'plain' ? (
      token.text
    ) : (
      <span key={index} className={`tok-${token.type}`}>
        {token.text}
      </span>
    ),
  )
}

export function ToolCard({
  part,
  expansion,
  live,
  nested = [],
  agent,
  place,
}: {
  part: ToolPart
  expansion: Expansion
  live: boolean
  /** The calls a sub-agent made under this Agent call (PLAN 8.7), shown inside the card. */
  nested?: ToolPart[]
  agent?: AgentSummary | undefined
  /** Set for a call drawn in the reply itself (on its run's rail); a sub-agent's nested calls have none. */
  place?: StepPlace | undefined
}) {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(expansion.version)
  if (seen !== expansion.version) {
    // Adjusting state while rendering: Expand all / Collapse all overrides what was opened by hand.
    setSeen(expansion.version)
    setOpen(expansion.open)
  }
  const status = stepEnd(part, live, agent !== undefined && agentCan(agent, 'ownProviders'))
  const sub = part.subagent
  const taskLine = sub && part.args
  return (
    <details
      className={`chat-card chat-tool chat-tool--${status}${sub ? ' chat-tool--subagent' : ''} chat-step${place ? ' chat-step--run' : ''}`}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary title={part.tool}>
        <span className="chat-step-mark" aria-hidden>
          {status === 'running' ? <span className="chat-step-spin" /> : MARK[status]}
        </span>
        <span className="chat-step-verb">{stepVerb(part.tool)}</span>
        {sub && (
          <>
            {agent && <AgentGlyph agent={agent} size="xs" decorative />}
            <span className="chat-subagent-label">sub-agent</span>
          </>
        )}
        <span className="chat-step-target">
          {sub
            ? subagentLine(
                sub.status === 'running' && !live ? { ...sub, status: 'done' } : sub,
                nested.length,
              )
            : // Codex sends MCP calls with no arguments: the full name is then the only thing that tells them apart.
              part.args || part.tool}
        </span>
        <span className="chat-tool-status">{STATUS_LABEL[status]}</span>
        <span className="chat-step-chevron" aria-hidden />
      </summary>
      {taskLine && (
        <p className="chat-subagent-task">
          <code className="chat-tool-name">{part.tool}</code> {part.args}
        </p>
      )}
      {nested.length > 0 && (
        <div className="chat-subagent-calls" aria-label="Sub-agent tool calls">
          {nested.map((call, index) => (
            <ToolCard key={call.callId ?? index} part={call} expansion={expansion} live={live} />
          ))}
        </div>
      )}
      {(!taskLine || part.result) && (
        <div className="chat-step-detail">
          {!taskLine && <code className="chat-tool-name">{part.tool}</code>}
          {!sub && part.args && (
            <pre className="chat-tool-body" aria-label="Arguments">
              {part.args}
            </pre>
          )}
          {part.result && (
            <pre className="chat-tool-body" aria-label="Result">
              {sub ? subagentReport(part.result) : <Result text={part.result} />}
            </pre>
          )}
        </div>
      )}
    </details>
  )
}
