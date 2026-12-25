import { TelegramSendSchema, type TelegramSend, type TelegramSetting } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { settingProblem } from '../setting-problem.ts'
import { TelegramAsk } from './TelegramAsk.tsx'
import { TelegramWriters } from './TelegramWriters.tsx'
import { putApprovals, useTelegramActions } from './telegram-queries.ts'

const SENDS: Record<TelegramSend, string> = {
  answers: 'Answers to what I wrote there',
  waiting: 'Also when something waits for me',
  done: 'Also when a task is done',
}
const NONE = ''

/** Where messages go, what comes back, and whether approvals can be answered there. */
export function TelegramChoices({ setting }: { setting: TelegramSetting }) {
  const { choose } = useTelegramActions()
  const { roomId, goesTo, chats, send } = setting
  const known = chats.some((chat) => chat.roomId === roomId)
  const group = (label: string, agent: boolean) => {
    const those = chats.filter((chat) => chat.agent === agent)
    return (
      those.length > 0 && (
        <optgroup label={label}>
          {those.map((chat) => (
            <option key={chat.roomId} value={chat.roomId}>
              {chat.name}
            </option>
          ))}
        </optgroup>
      )
    )
  }
  return (
    <>
      <div className="bold-endpoint-fields">
        <label>
          <span className="lab">My messages go to</span>
          <select
            className="field"
            value={known ? roomId! : NONE}
            disabled={choose.isPending}
            onChange={({ target: { value } }) => choose.mutate({ roomId: value })}
          >
            {!known && (
              <option value={NONE} disabled={goesTo === null}>
                {goesTo === null ? 'Choose a chat' : 'My main agent'}
              </option>
            )}
            {group('Agents', true)}
            {group('Rooms', false)}
          </select>
        </label>
        <label>
          <span className="lab">Score sends me</span>
          <select
            className="field"
            value={send}
            disabled={choose.isPending}
            onChange={({ target: { value } }) =>
              choose.mutate({ send: TelegramSendSchema.parse(value) })
            }
          >
            {TelegramSendSchema.options.map((one) => (
              <option key={one} value={one}>
                {SENDS[one]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="small muted">
        In Telegram, /to changes the chat, /stop stops the work there and /status says what waits. A
        reply to a message goes to the chat that one came from.
      </p>
      {choose.isError && (
        <p role="alert">{settingProblem(choose.error, 'This chat is gone.').text}</p>
      )}
      <TelegramWriters setting={setting} />
      <ApprovalsSwitch on={setting.approvals} />
    </>
  )
}

function ApprovalsSwitch({ on }: { on: boolean }) {
  const client = useQueryClient()
  const id = useId()
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  async function flip(next: boolean) {
    setProblem(null)
    if (next) return setAsking(true)
    setAsking(false)
    try {
      await putApprovals(client, { on: false })
    } catch (error) {
      setProblem(settingProblem(error, 'The bot is gone.').text)
    }
  }
  return (
    <div className="bold-telegram-approvals" data-protected="flex">
      <label className="check">
        <input
          type="checkbox"
          role="switch"
          checked={on}
          aria-describedby={id}
          onChange={(event) => void flip(event.target.checked)}
        />
        <b>Answer approvals from Telegram</b>
      </label>
      <p id={id} className="small muted">
        {on
          ? 'A question of an agent comes there whole, with Approve and Don’t. What needs your password, doesn’t fit into one message or can’t be judged for sure is answered in Score.'
          : 'Off: Telegram only says that something waits, and nothing of what it is about.'}
      </p>
      {asking && !on && (
        <TelegramAsk
          label="Answer approvals from Telegram"
          yes="Turn on"
          send={(password) => putApprovals(client, { on: true, password })}
          onDone={() => setAsking(false)}
          onNo={() => setAsking(false)}
        >
          <p>
            Whoever has your unlocked phone can then allow what your agents ask for. Commands, file
            names and addresses in these questions go through Telegram.
          </p>
        </TelegramAsk>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  )
}
