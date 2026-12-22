import type { Message } from '@score/contract'
import { Link } from 'react-router'
import { scoreFailure } from './score-failures.ts'

/** Beside Retry on a failed reply: the page where its cause can be put right. */
export function ReplyRemedy({ message }: { message: Message }) {
  const remedy = scoreFailure(message)?.remedy
  if (!remedy || message.author.kind !== 'agent') return null
  if (remedy === 'connections')
    return (
      <Link className="bold-act" to="/b/settings/connections">
        Open Settings, Connections
      </Link>
    )
  if (remedy === 'agent')
    return (
      <Link
        className="bold-act"
        to={`/b/agents/${encodeURIComponent(message.author.agentId)}#agent-model`}
      >
        Open the agent’s page
      </Link>
    )
  // RT.R3-9: the button that lets this chat's job go on although a cost isn't known goes here. It needs a route that takes
  // the job of this message (`message.jobId`), and says so when the job has no limit any more. Nothing is drawn until then.
  return null
}
