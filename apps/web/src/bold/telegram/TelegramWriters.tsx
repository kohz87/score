import type { TelegramSetting } from '@score/contract'
import { useId } from 'react'
import { settingProblem } from '../setting-problem.ts'
import { useTelegramActions } from './telegram-queries.ts'

/** Whether agents may write to the person because they asked for it, and which ones (decision 231). */
export function TelegramWriters({
  setting: { agentsWrite, writers },
}: {
  setting: TelegramSetting
}) {
  const { choose } = useTelegramActions()
  const id = useId()
  return (
    <div className="bold-telegram-writers" data-protected="flex">
      <label className="check">
        <input
          type="checkbox"
          role="switch"
          checked={agentsWrite}
          disabled={choose.isPending}
          aria-describedby={id}
          onChange={({ target: { checked } }) => choose.mutate({ agentsWrite: checked })}
        />
        <b>Agents may write to me</b>
      </label>
      <p id={id} className="small muted">
        {agentsWrite
          ? 'Your main agent may, and others only when you ask for it, as in “tell me on Telegram when it is done”. At most 10 messages an hour and 30 a day, and each also stands in its chat.'
          : 'Off: no agent can write to you there. Answers to what you wrote there still come.'}
      </p>
      {agentsWrite && writers.length > 0 && (
        <fieldset disabled={choose.isPending}>
          <legend className="small muted">These agents</legend>
          {writers.map(({ agentId, name, may }) => (
            <label key={agentId} className="check">
              <input
                type="checkbox"
                checked={may}
                onChange={({ target: { checked } }) =>
                  choose.mutate({ writer: { agentId, may: checked } })
                }
              />
              {name}
            </label>
          ))}
        </fieldset>
      )}
      {choose.isError && (
        <p role="alert">{settingProblem(choose.error, 'This agent is gone.').text}</p>
      )}
    </div>
  )
}
