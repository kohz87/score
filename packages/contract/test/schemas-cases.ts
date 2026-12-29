import { approvalListCases } from './schemas-cases-approval-lists.ts'
import { agentCases } from './schemas-cases-agents.ts'
import { nowTaskCases } from './schemas-cases-now-tasks.ts'
import { watchStreamCases } from './schemas-cases-watch-stream.ts'
import { securitySettingsCases } from './schemas-cases-security-settings.ts'
import { workspaceCases } from './schemas-cases-workspaces.ts'
import { knowledgeCases } from './schemas-cases-knowledge.ts'
import { orchestrationCases } from './schemas-cases-orchestration.ts'
import { modelConfigCases } from './schemas-cases-model-config.ts'
import { maintenanceCases } from './schemas-cases-maintenance.ts'
import { codingCases } from './schemas-cases-coding.ts'
import { longWorkCases, longWorkSettingsCases } from './schemas-cases-long-work.ts'
import { workStatusCases } from './schemas-cases-work-status.ts'
import { themeCases } from './schemas-cases-themes.ts'
import { exchangeCases } from './schemas-cases-exchanges.ts'
import { subagentCases } from './schemas-cases-subagents.ts'
import { chatModelCases } from './schemas-cases-chat-models.ts'
import { goalCases } from './schemas-cases-goals.ts'
import { homeCases } from './schemas-cases-home.ts'
import { repeatingCases } from './schemas-cases-repeating.ts'
import { scoreAgentCases } from './schemas-cases-score-agents.ts'
import { scoreToolCases } from './schemas-cases-score-tools.ts'
import { agentTabCases } from './schemas-cases-agent-tabs.ts'
import { appCases } from './schemas-cases-apps.ts'
import { codeCases } from './schemas-cases-code.ts'
import { boardCases } from './schemas-cases-boards.ts'
import { phoneCases } from './schemas-cases-phone.ts'
import { phoneNoteCases } from './schemas-cases-phone-notes.ts'
import { telegramCases } from './schemas-cases-telegram.ts'
import { lookingCases } from './schemas-cases-looking.ts'
import { hermesCopyCases } from './schemas-cases-hermes-copy.ts'

export const cases = [
  ...agentCases,
  ...subagentCases,
  ...chatModelCases,
  ...goalCases,
  ...homeCases,
  ...repeatingCases,
  ...nowTaskCases,
  ...watchStreamCases,
  ...securitySettingsCases,
  ...workspaceCases,
  ...knowledgeCases,
  ...orchestrationCases,
  ...modelConfigCases,
  ...maintenanceCases,
  ...codingCases,
  ...longWorkCases,
  ...workStatusCases,
  ...longWorkSettingsCases,
  ...themeCases,
  ...exchangeCases,
  ...scoreAgentCases,
  ...scoreToolCases,
  ...agentTabCases,
  ...phoneCases,
  ...phoneNoteCases,
  ...telegramCases,
  ...approvalListCases,
  ...lookingCases,
  ...hermesCopyCases,
  ...boardCases,
  ...appCases,
  ...codeCases,
] as const
