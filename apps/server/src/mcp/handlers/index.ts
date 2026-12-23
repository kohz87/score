import { APP_TOOLS } from './apps.ts'
import { BOARD_TOOLS } from './boards.ts'
import { KNOWLEDGE_TOOLS } from './knowledge.ts'
import { ORCHESTRATION_TOOLS, type OrchestrationTool } from './orchestration.ts'
import { ROOM_TOOLS } from './rooms.ts'
import { TASK_END_TOOLS } from '../../domain/score-tasks/tools.ts'
import { TASK_MAKE_TOOLS, TASK_TOOLS } from './tasks.ts'
import type { HandlerDeps, OwnTool } from './types.ts'

/** Score's own tools that these parts can serve, in the order a client sees them. */
export const ownTools = (deps: HandlerDeps): readonly OwnTool[] => [
  ...ROOM_TOOLS,
  ...TASK_TOOLS,
  ...TASK_MAKE_TOOLS,
  ...TASK_END_TOOLS,
  ...(deps.orchestrator ? ORCHESTRATION_TOOLS : []),
  ...(deps.knowledge ? KNOWLEDGE_TOOLS : []),
  ...(deps.boards ? BOARD_TOOLS : []),
  ...(deps.apps ? APP_TOOLS : []),
]

export const isOrchestrationTool = (tool: OwnTool): tool is OrchestrationTool =>
  (ORCHESTRATION_TOOLS as readonly OwnTool[]).includes(tool)
