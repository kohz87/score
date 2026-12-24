import type { TelegramSetting } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { KeyForm } from '../providers/KeyForm.tsx'
import { settingProblem } from '../setting-problem.ts'
import { TelegramAsk } from './TelegramAsk.tsx'
import { TelegramChoices } from './TelegramChoices.tsx'
import { TelegramLink } from './TelegramLink.tsx'
import {
  disconnectBot,
  putBotToken,
  telegramQuery,
  useTelegramActions,
} from './telegram-queries.ts'
import './telegram.css'

const TROUBLE: Record<NonNullable<TelegramSetting['trouble']>, string> = {
  webhook:
    'Another program gets this bot’s messages: it has set a webhook. Score reads nothing and leaves the webhook alone. Use another bot, or remove the webhook in that program.',
  refused:
    'Telegram refuses what Score asks, so Score has stopped. Either the token isn’t valid any more, or another program reads this bot’s messages too.',
  blocked:
    'You blocked the bot in Telegram, so Score sends nothing there. Unblock it, then try again.',
  unreached: 'Telegram can’t be reached now. Score goes on trying.',
}

/** Settings › Connections, "Telegram" (RT.U5-2): a bot of the person's own, who may write to it, and what goes through it. */
export function TelegramCard() {
  const setting = useQuery(telegramQuery)
  return (
    <section className="card bold-prices bold-telegram" aria-labelledby="bold-telegram-title">
      <div className="row wrap">
        <h3 id="bold-telegram-title">Telegram</h3>
        <span className="small muted">Write with your agents from your phone</span>
      </div>
      {setting.isPending && <p role="status">Loading Telegram…</p>}
      {setting.isError && !setting.data && (
        <p role="alert">Couldn’t load the setting for Telegram.</p>
      )}
      {setting.data && <Bot setting={setting.data} />}
      <p className="small muted">
        Telegram can read what goes through a bot. It isn’t end-to-end encrypted.
      </p>
    </section>
  )
}

function Bot({ setting }: { setting: TelegramSetting }) {
  const { bot, last4, keyLost, trouble, person, strangers, queued } = setting
  const client = useQueryClient()
  const { again } = useTelegramActions()
  const [open, setOpen] = useState<'token' | 'off' | null>(null)
  const close = () => setOpen(null)
  return (
    <>
      <div className="row wrap">
        {bot ? (
          <p className="grow">
            <b>{bot.name}</b> <span className="muted">@{bot.username}</span>
            {last4 && <span className="muted"> · Token …{last4}</span>}
          </p>
        ) : (
          <p className="grow">
            It needs a bot of your own. In Telegram write /newbot to @BotFather, choose a name, and
            copy the token it gives you.
          </p>
        )}
        {open === null && (
          <button type="button" className="btn sm" onClick={() => setOpen('token')}>
            {bot ? 'Change token' : 'Add token'}
          </button>
        )}
        {open === null && bot && (
          <button type="button" className="btn sm ghost" onClick={() => setOpen('off')}>
            Disconnect
          </button>
        )}
      </div>
      {open === 'token' && (
        <KeyForm
          target={{
            ...{ label: 'Telegram', noun: 'token', stored: false },
            save: (body) => putBotToken(client, body),
            remove: (password) => disconnectBot(client, password),
          }}
          onClose={close}
          onDone={close}
        />
      )}
      {open === 'off' && (
        <TelegramAsk
          label="Disconnect Telegram"
          yes="Disconnect"
          send={(password) => disconnectBot(client, password)}
          onDone={close}
          onNo={close}
        >
          <p>
            Score forgets the token and the link, and deletes what waits to be sent. What you wrote
            stays in your chats. The bot itself stays in Telegram: @BotFather can delete it.
          </p>
        </TelegramAsk>
      )}
      {bot && keyLost && <p role="alert">Its token can’t be read any more. Add it again.</p>}
      {trouble && (
        <div className="row wrap">
          <p className="grow" role="alert" data-key-tone="warn">
            {TROUBLE[trouble]}
            {queued > 0 && ` ${queued === 1 ? '1 message waits.' : `${queued} messages wait.`}`}
          </p>
          {trouble !== 'unreached' && (
            <button
              type="button"
              className="btn sm"
              disabled={again.isPending}
              onClick={() => again.mutate()}
            >
              Try again
            </button>
          )}
        </div>
      )}
      {again.isError && <p role="alert">{settingProblem(again.error, 'The bot is gone.').text}</p>}
      {bot && <TelegramLink setting={setting} />}
      {person && <TelegramChoices setting={setting} />}
      {strangers > 0 && (
        <p className="small muted">
          {strangers === 1 ? '1 message' : `${strangers} messages`} from others or from groups: not
          read and not answered.
        </p>
      )}
    </>
  )
}
