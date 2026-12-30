import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react'
import { SHARED_BROWSER } from '../../routes/watch/watch-queries.ts'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { TakeOverConfirm, type TakeOverWords } from '../take-over/TakeOverConfirm.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { readersSentence } from './shared-browser-model.ts'
import {
  forgetSharedBrowser,
  sharedBrowserQuery,
  turnSharedBrowser,
} from './shared-browser-queries.ts'
import type { SharedBrowserSettings } from '@score/contract'
import './shared-browser-dialog.css'

export type SharedAct = 'on' | 'off' | 'drive' | 'forget'

/** Score's own dialog, over everything a page or a look can draw: here a person types the security password. */
export function Frame({
  labelledBy,
  wide = false,
  setsUp = false,
  onClose,
  children,
}: {
  labelledBy: string
  wide?: boolean
  /** One size in every state (`desktop-setup.css`). */
  setsUp?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (typeof element?.showModal === 'function' && !element.open) element.showModal()
    element?.querySelector('input')?.focus()
    return () => {
      if (typeof element?.close === 'function' && element.open) element.close()
      if (from?.isConnected) from.focus()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="bold-sb-dialog"
      data-protected="block"
      data-wide={wide || undefined}
      data-sets-up={setsUp || undefined}
      aria-labelledby={labelledBy}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key !== 'Escape') return
        event.preventDefault()
        onClose()
      }}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      {children}
    </dialog>
  )
}

/** Turn on, turn off and forget: what it means, the password where it takes one, and the server's own refusal. */
function Ask({
  title,
  secret,
  act,
  acting,
  work,
  onDone,
  onClose,
  children,
}: {
  title: string
  secret: boolean
  act: string
  acting: string
  work: (password: string) => Promise<unknown>
  onDone: () => void
  onClose: () => void
  children: ReactNode
}) {
  const id = useId()
  const form = useSecretForm('This Score has no shared browser.')
  const ready = !form.busy && (!secret || form.password !== '')
  function submit(event: FormEvent) {
    event.preventDefault()
    if (ready) void form.send(() => work(form.password), onDone)
  }
  return (
    <Frame labelledBy={id} onClose={onClose}>
      <form autoComplete="off" onSubmit={submit}>
        <h2 id={id}>{title}</h2>
        {children}
        {secret && <PasswordField {...form.field} />}
        <SettingRefusal problem={form.problem} />
        <div className="bold-sb-dialog-acts">
          <button className="btn primary" disabled={!ready}>
            {form.busy ? acting : act}
          </button>
          <button type="button" className="btn ghost" onClick={onClose}>
            Not now
          </button>
        </div>
      </form>
    </Frame>
  )
}

const DRIVE: TakeOverWords = {
  title: 'Drive the shared browser?',
  points: [
    'Agents wait meanwhile. Your clicks and keys go to the browser, and nobody else sees it.',
    'The next agent will see the page as you leave it. What you type isn’t stored.',
    'Sign in only to accounts your agents need.',
    'It goes back to the agents when you say so, when you leave this page, or after 5 minutes without input.',
  ],
  act: 'I drive',
  acting: 'Opening…',
}

export function SharedBrowserDialog({
  act,
  settings,
  onClose,
  onDriving,
}: {
  act: SharedAct
  settings: SharedBrowserSettings
  onClose: () => void
  onDriving: () => void
}) {
  const client = useQueryClient()
  const keep = (next: SharedBrowserSettings) =>
    client.setQueryData(sharedBrowserQuery.queryKey, next)
  const done = () => {
    void client.invalidateQueries({ queryKey: ['bot-screen', SHARED_BROWSER] })
    onClose()
  }
  const shared = { onDone: done, onClose }
  switch (act) {
    case 'on':
      return (
        <Ask
          {...shared}
          secret
          title="Turn on the shared browser?"
          act="Turn on"
          acting="Turning on…"
          work={async (password) => keep(await turnSharedBrowser(true, password))}
        >
          <p>
            One browser for you and your agents. You sign in to a site once, and agents can work
            there with your account. They ask you before they open each site.
          </p>
          <p className="bold-sb-risk">
            <b>The risk:</b> Chrome runs here without its inner sandbox, so a harmful page that
            breaks out of it could reach every account you are signed in to in this browser.
          </p>
          <p>Sign in only to accounts your agents need.</p>
          {settings.readers.length > 0 && <p>{readersSentence(settings.readers)}</p>}
        </Ask>
      )
    case 'off':
      return (
        <Ask
          {...shared}
          secret={false}
          title="Turn off the shared browser?"
          act="Turn off"
          acting="Turning off…"
          work={async () => keep(await turnSharedBrowser(false))}
        >
          <p>
            It closes now, also for an agent that is using it. Questions that wait for it are
            closed, and agents ask anew for every site when it is on again.
          </p>
          <p>You stay signed in to its sites. “Forget this browser” is what signs you out.</p>
        </Ask>
      )
    case 'forget':
      return (
        <Ask
          {...shared}
          secret
          title="Forget this browser?"
          act="Forget it"
          acting="Forgetting…"
          work={forgetSharedBrowser}
        >
          <p>
            It closes now, and all its sign-ins, cookies and history are deleted. This can’t be
            undone. You start again with an empty browser.
          </p>
        </Ask>
      )
    case 'drive':
      return (
        <Frame labelledBy="bold-to-confirm-h" onClose={onClose}>
          <TakeOverConfirm
            agentId={SHARED_BROWSER}
            agentName="Shared browser"
            words={DRIVE}
            onCancel={onClose}
            onTaken={() => {
              onDriving()
              onClose()
            }}
          />
        </Frame>
      )
  }
}
