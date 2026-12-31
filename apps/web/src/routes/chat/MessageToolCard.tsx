import type { AgentSummary } from '@score/contract'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentCan } from '../../bold/agent-page/engine-sections.ts'
import { subagentLine } from '../../components/subagent.ts'
import { handOffWords, type NameOf } from './hand-off-words.ts'
import type { ToolPart } from './message-item-types.ts'
import { BoxMark } from './BoxMark.tsx'
import { StepDetail } from './StepDetail.tsx'
import { stepEnd, stepSays } from './step-model.ts'
import { nestedKey } from './StepRun.tsx'
import { useStepOpen } from './use-step-open.ts'

const STATUS_LABEL = {
  running: 'Running',
  ok: 'Done',
  error: 'Failed',
  unknown: 'May have finished',
  refused: 'Not allowed',
} as const
const MARK = { ok: '✓', error: '✕', unknown: '?', refused: '✕' } as const

export function ToolCard({
  part,
  at,
  member = at,
  live,
  nested = [],
  agent,
  nameOf,
}: {
  part: ToolPart
  /** `<message>/<part>`, and more for a sub-agent's call: what is kept open is kept by it. */
  at: string
  /** The step of the run that a sub-agent's call is inside of. */
  member?: string
  live: boolean
  /** The calls a sub-agent made under this Agent call (PLAN 8.7), shown inside the card. */
  nested?: ToolPart[]
  agent?: AgentSummary | undefined
  nameOf: NameOf
}) {
  const { open, props } = useStepOpen(at, member)
  const status = stepEnd(part, live, agent !== undefined && agentCan(agent, 'ownProviders'))
  const sub = part.subagent
  const { verb, target, uncut } = stepSays(part, nameOf)
  const asked = handOffWords(part, nameOf)?.whole
  const taskLine = sub && part.args
  return (
    <details
      className={`chat-card chat-tool chat-tool--${status}${sub ? ' chat-tool--subagent' : ''} chat-step`}
      {...props}
    >
      <summary title={part.tool}>
        <span className="chat-step-mark" aria-hidden>
          {status === 'running' ? <span className="chat-step-spin" /> : MARK[status]}
        </span>
        <span className="chat-step-verb" data-uncut={uncut}>
          {verb}
        </span>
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
            : target}
        </span>
        <span className="chat-tool-status">{STATUS_LABEL[status]}</span>
        {part.inBox && <BoxMark>In the box</BoxMark>}
        <span className="chat-step-chevron" aria-hidden />
      </summary>
      {taskLine && (
        <p className="chat-subagent-task">
          <b>Task</b> {part.args}
        </p>
      )}
      {nested.length > 0 && (
        <div className="chat-subagent-calls" aria-label="Sub-agent tool calls">
          {nested.map((call, index) => (
            <ToolCard
              key={call.callId ?? index}
              part={call}
              at={nestedKey(at, index)}
              member={member}
              live={live}
              nameOf={nameOf}
            />
          ))}
        </div>
      )}
      {(!taskLine || part.result) && (
        <StepDetail part={asked ? { ...part, args: asked } : part} open={open} />
      )}
    </details>
  )
}
