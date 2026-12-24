import type { AgentSummary } from '@score/contract'
import { agentDisplayName } from '../../bold-agents.ts'
import { ChevronIcon } from '../../BoldIcons.tsx'
import { EffortChoice, type RunEffort, type RunModel } from '../../efforts/EffortControl.tsx'
import { chatEffortOf, useRoomEfforts } from '../../efforts/effort-queries.ts'
import { chatModelOf, useRoomModels } from '../../models/model-queries.ts'

/** The model, and the effort, that this agent has for what is asked on this board. */
export function BoardModelMenu({
  roomId,
  agent,
  runModel,
  runEffort,
}: {
  /** Null: the board has no chat with it yet, so it has its own. */
  roomId: string | null
  agent: AgentSummary
  runModel: RunModel
  runEffort: RunEffort
}) {
  const model = chatModelOf(useRoomModels(roomId).items, agent.id)
  const effort = chatEffortOf(useRoomEfforts(roomId).items, agent.id)
  const words = [model?.label ?? 'Its own model', effort].filter(Boolean).join(' · ')
  return (
    <EffortChoice
      {...{ agent, model, runModel, runEffort, current: effort }}
      className="board-bar-pick"
      label={`${agentDisplayName(agent)} on this board: ${words}. Change`}
      showWhenOwn
      onBoard
    >
      <span className="board-bar-name">{words}</span>
      <ChevronIcon />
    </EffortChoice>
  )
}
