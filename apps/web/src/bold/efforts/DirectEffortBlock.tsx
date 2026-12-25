import type { AgentSummary } from '@score/contract'
import { agentDisplayName } from '../bold-agents.ts'
import { useAgentModel } from '../room/agent-model-query.ts'
import { useAgentSubagents } from '../subagents/subagent-queries.ts'
import { sayInChat } from './chat-notes.ts'
import { EffortChoice } from './EffortControl.tsx'
import { hasEffort, isAmberEffort, ownEffortLabel } from './effort-model.ts'
import { chatEffortOf, useAgentEfforts, useRoomEfforts } from './effort-queries.ts'
import { useRunEffort } from './use-run-effort.ts'
import { chosenLabel } from '../models/model-model.ts'
import { chatModelOf, useRoomModels } from '../models/model-queries.ts'
import { useRunModel } from '../models/use-run-model.ts'
import './efforts.css'

/**
 * Chat info › "This chat" for a one-to-one: its model and effort here, with Change model, Change effort and Back to its own
 * (mock-up 25-effort-direct, 27-model-direct), and its subagents.
 */
export function DirectEffortBlock({ agent, roomId }: { agent: AgentSummary; roomId: string }) {
  const current = chatEffortOf(useRoomEfforts(roomId).items, agent.id)
  const runEffort = useRunEffort(roomId, 'direct')
  const runModel = useRunModel(roomId, 'direct')
  const chatModel = chatModelOf(useRoomModels(roomId).items, agent.id)
  // Undefined until the read answers, and when it fails: its own then reads "unknown", never the model's default.
  const efforts = useAgentEfforts(agent.id, chatModel).data
  const own = efforts?.own
  const effortShown = hasEffort(efforts, current)
  const model = useAgentModel(agent.id)
  const name = agentDisplayName(agent)
  const ceiling = useAgentSubagents(agent.id).data
  const subagentsText = !ceiling
    ? '—'
    : ceiling.control === 'none'
      ? 'not supported'
      : !ceiling.enabled
        ? 'off'
        : ceiling.control === 'on_off'
          ? 'on'
          : `up to ${ceiling.maxConcurrent}`
  return (
    <section className="bold-effort-this-chat" aria-label="This chat">
      <div className="bold-effort-this-title">This chat</div>
      <div className="bold-effort-row">
        <span>Model</span>
        <span className="bold-effort-row-value">
          {chatModel ? (
            <span className="bold-effort-level bold-effort--max">{chosenLabel(chatModel)}</span>
          ) : (
            <span>Its own</span>
          )}
          <small>its own: {model ?? '—'}</small>
        </span>
      </div>
      {effortShown && (
        <div className="bold-effort-row">
          <span>Effort</span>
          <span className="bold-effort-row-value">
            {current ? (
              <span
                className={`bold-effort-level${isAmberEffort(current) ? ' bold-effort--max' : ''}`}
              >
                {current}
              </span>
            ) : (
              <span>Its own</span>
            )}
            <small>its own: {ownEffortLabel(own)}</small>
          </span>
        </div>
      )}
      <div className="bold-effort-row">
        <span>Subagents</span>
        <span>{subagentsText}</span>
      </div>
      <div className="bold-effort-actions">
        <EffortChoice
          agent={agent}
          model={chatModel}
          current={current}
          runEffort={runEffort}
          runModel={runModel}
          showWhenOwn
          placement="down"
          className="bold-effort-button"
          label={`Change model${effortShown ? ' or effort' : ''} for ${name} in this chat`}
        >
          Change model
        </EffortChoice>
        {effortShown && (
          <EffortChoice
            agent={agent}
            model={chatModel}
            current={current}
            runEffort={runEffort}
            runModel={runModel}
            showWhenOwn
            placement="down"
            className="bold-effort-button"
            label={`Change effort for ${name} in this chat`}
          >
            Change effort
          </EffortChoice>
        )}
        {(current || chatModel) && (
          <button
            type="button"
            className="bold-effort-back"
            onClick={() => {
              const failed = () => sayInChat(roomId, 'That didn’t work. Try again.')
              if (chatModel) void runModel(agent, 'default').catch(failed)
              if (current) void runEffort(agent, 'default').catch(failed)
            }}
          >
            Back to its own
          </button>
        )}
      </div>
      <p className="bold-effort-this-note">
        Only this chat. {name}’s other chats, and its rooms, keep its own model and effort. Back to
        its own clears both; each tag clears one.
      </p>
    </section>
  )
}
