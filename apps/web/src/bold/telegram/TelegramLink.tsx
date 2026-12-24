import type { TelegramCode, TelegramSetting } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { copyText, selectText } from '../../data/clipboard.ts'
import { settingProblem } from '../setting-problem.ts'
import { TelegramAsk } from './TelegramAsk.tsx'
import { confirmPerson, newLinkCode, unlinkPerson, useTelegramActions } from './telegram-queries.ts'

const at = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Whose Telegram account it is: the link with the code, who sent it, and the person's yes. */
export function TelegramLink({ setting }: { setting: TelegramSetting }) {
  const { person, asks, codeUntil, bareStart } = setting
  const client = useQueryClient()
  const { notMe } = useTelegramActions()
  /** Only here: the server keeps no more than its digest. */
  const [code, setCode] = useState<TelegramCode | null>(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function make() {
    setBusy(true)
    setProblem(null)
    try {
      setCode(await newLinkCode(client))
    } catch (error) {
      setProblem(settingProblem(error, 'The bot is gone.').text)
    } finally {
      setBusy(false)
    }
  }
  if (person)
    return (
      <>
        <div className="row wrap">
          <p className="grow">
            Linked with number {person.id}, <b>“{person.name}”</b>. Nobody else can write to your
            agents there.
          </p>
          {!asking && (
            <button type="button" className="btn sm" onClick={() => setAsking(true)}>
              Unlink
            </button>
          )}
        </div>
        {asking && (
          <TelegramAsk
            label="Unlink your Telegram account"
            password={false}
            yes="Unlink"
            send={() => unlinkPerson(client)}
            onDone={() => setAsking(false)}
            onNo={() => setAsking(false)}
          >
            <p>
              Score reads nothing more from {person.name} and sends nothing there. What waits to be
              sent is deleted. The bot stays connected.
            </p>
          </TelegramAsk>
        )}
      </>
    )
  if (asks)
    return (
      <TelegramAsk
        key={asks.id}
        label="Link this Telegram account"
        yes="Yes, that’s me"
        no="Not me"
        send={(password) => confirmPerson(client, asks.id, password)}
        onDone={() => setCode(null)}
        onNo={() => notMe.mutate(undefined, { onSuccess: () => setCode(null) })}
      >
        <p role="status">
          Number <b>{asks.id}</b> sent the code, with the name “{asks.name}”. Is this you?
        </p>
        <p className="small muted">
          Anybody can take any name in Telegram. If you didn’t send the code just now, it isn’t you.
        </p>
      </TelegramAsk>
    )
  const live = code && codeUntil === code.until ? code : null
  return (
    <>
      {live ? (
        <Code code={live} />
      ) : (
        <p>
          Nobody can write to your agents there yet. Link your own Telegram account: you send the
          bot a code, and then say here that it was you.
        </p>
      )}
      {bareStart && (
        <p role="status" data-key-tone="warn">
          Somebody pressed Start without the link. Open the bot with the link from here, or send it
          the whole line with the code.
        </p>
      )}
      {problem && <p role="alert">{problem}</p>}
      <div className="row wrap">
        <button
          type="button"
          className={live ? 'btn sm' : 'btn primary'}
          disabled={busy}
          onClick={() => void make()}
        >
          {live ? 'Make a new code' : 'Link my Telegram'}
        </button>
      </div>
    </>
  )
}

function Code({ code: { url, code, until } }: { code: TelegramCode }) {
  const words = useRef<HTMLElement>(null)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const copy = async () => {
    const done = await copyText(`/start ${code}`)
    if (!done) selectText(words.current)
    setCopied(done ? 'yes' : 'no')
  }
  return (
    <div
      className="bold-telegram-ask"
      data-protected="flex"
      role="group"
      aria-label="Link your Telegram account"
    >
      <p>
        <a className="link" href={url} target="_blank" rel="noopener noreferrer">
          Open the bot in Telegram<span className="bold-sr-only"> (opens a new tab)</span>
          <span aria-hidden="true">&nbsp;↗</span>
        </a>
      </p>
      <p>Press Start there. Or send it this from your phone:</p>
      <div className="row wrap">
        <code ref={words} className="mono bold-telegram-code">
          /start {code}
        </code>
        <button type="button" className="btn sm" onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy'}
        </button>
      </div>
      {copied === 'no' && (
        <p className="small" role="status">
          It is selected. Press Ctrl+C to copy it.
        </p>
      )}
      <p className="small muted" role="status">
        Waiting for you to write there. The code works once, until {at(until)}. Give it to nobody.
      </p>
    </div>
  )
}
